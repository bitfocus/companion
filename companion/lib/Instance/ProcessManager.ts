import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import fs from 'fs-extra'
import { nanoid } from 'nanoid'
import PQueue from 'p-queue'
import { RespawnMonitor } from 'thread-tools'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { SomeEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import { ModuleInstanceType, type InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import type { ExpressionableOptionsObject } from '@companion-app/shared/Model/Options.js'
import {
	isModuleApiVersionCompatible,
	isSurfaceApiVersionCompatible,
} from '@companion-app/shared/ModuleApiVersionCheck.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { SurfaceModuleManifest } from '@companion-surface/host'
import type { ControlEntityInstance } from '../Controls/Entities/EntityInstance.js'
import LogController, { type Logger } from '../Log/Controller.js'
import { resolveThreadEntrypoint } from '../Resources/Util.js'
import { DataChannelServer } from './Common/DataChannelServer.js'
import type { InstanceConfigStore } from './ConfigStore.js'
import { doesModuleUseNewChildHandler } from './Connection/ApiVersions.js'
import type { ConnectionChildHandlerApi, ConnectionChildHandlerDependencies } from './Connection/ChildHandlerApi.js'
import { ConnectionChildHandlerLegacy } from './Connection/ChildHandlerLegacy.js'
import { ConnectionChildHandlerNew } from './Connection/ChildHandlerNew.js'
import { ConnectionConfigFieldsCache } from './Connection/ConfigFieldsCache.js'
import { PreserveEnvVars } from './Environment.js'
import type { InstanceModules } from './Modules.js'
import {
	getNodeJsPath,
	getNodeJsPermissionArguments,
	isNodeJsRuntimeOverridden,
	realPathOrSelf,
	resolveNodeJsRuntime,
} from './NodePath.js'
import { SurfaceChildHandler, type SurfaceChildHandlerDependencies } from './Surface/ChildHandler.js'
import type { SomeModuleVersionInfo } from './Types.js'

/**
 * A backoff sleep strategy
 * @returns ms to sleep
 */
function sleepStrategy(i: number): number {
	const low = 3
	const min = 1000
	const max = 60 * 1000
	if (i < low) {
		return min
	} else {
		return Math.min(Math.pow(2, i - low) * 1000, max)
	}
}

interface ModuleChild {
	moduleType: ModuleInstanceType
	instanceId: string
	logger: Logger
	restartCount: number
	isReady: boolean
	/** Wall-clock ms when the child last became ready. Used to derive connection uptime. undefined while not ready. */
	readyAt: number | undefined
	targetState: ModuleChildTargetState | null // Null if disabled
	lastLabel: string
	/**
	 * Set when the instance is being permanently deleted (not just disabled), to perform some extra cleanup once stopped.
	 */
	forget?: boolean

	monitor?: RespawnMonitor
	/** Listening socket carrying the framed message transport. Not used by legacy children. */
	dataChannel?: DataChannelServer
	handler?: ChildProcessHandlerBase
	lifeCycleQueue: PQueue
	authToken?: string
	crashed?: NodeJS.Timeout
	cleanupStopped?: () => void
}

interface ModuleChildTargetState {
	label: string
	moduleType: ModuleInstanceType
	moduleId: string
	moduleVersionId: string | null
}

/**
 * Snapshot of a single instance's runtime state, pulled by the metrics registration at scrape time.
 */
export interface InstanceRuntimeMetrics {
	instanceId: string
	moduleType: ModuleInstanceType
	isReady: boolean
	restartsTotal: number
	readyAt: number | undefined
}

export interface ChildProcessHandlerBase {
	/**
	 * Initialise the child process handler with configuration
	 */
	init(config: InstanceConfig): Promise<void>
	/**
	 * Initialisation is complete, and the child is marked as ready.
	 * In here you can emit events that will cause other classes to call into the child
	 */
	ready?(): Promise<void>

	/**
	 * Destroy the child process handler, cleaning up resources
	 */
	destroy(): Promise<void>
	/**
	 * Cleanup any resources after the child is already stopped
	 */
	cleanup(): void
}

export interface InstanceProcessManagerEvents {
	/**
	 * Emitted whenever a child's readiness changes in a way that affects what can be requested from it
	 * (became ready, stopped or crashed). Used to drive UI subscriptions such as the config-fields editor.
	 */
	childStateChange: [instanceId: string]
}

/**
 * Resolve a module's entrypoint to its real (symlink-free) on-disk path within the module dir. The real
 * path is required so Node's permission model does not deny reading a symlinked config/module dir at
 * import time.
 */
export async function resolveModuleEntrypoint(
	basePath: string,
	rawEntrypoint: string
): Promise<{ entrypoint: string; error?: 'outside' | 'missing' }> {
	const jsPath = path.join('companion', rawEntrypoint.replace(/\\/g, '/'))
	const jsFullPath = path.resolve(path.join(basePath, jsPath))

	const relativeToBase = path.relative(basePath, jsFullPath)
	if (relativeToBase.startsWith('..') || path.isAbsolute(relativeToBase)) {
		return { entrypoint: jsFullPath, error: 'outside' }
	}

	if (!(await fs.pathExists(jsFullPath))) {
		return { entrypoint: jsFullPath, error: 'missing' }
	}

	return { entrypoint: realPathOrSelf(jsFullPath) }
}

export class InstanceProcessManager extends EventEmitter<InstanceProcessManagerEvents> {
	readonly #logger = LogController.createLogger('Instance/ProcessManager')

	readonly #connectionDeps: ConnectionChildHandlerDependencies
	readonly #surfaceDeps: SurfaceChildHandlerDependencies
	readonly #modules: InstanceModules
	readonly #instanceConfigStore: InstanceConfigStore

	/**
	 * Queue for starting instances, to limit how many can be starting concurrently
	 */
	readonly #startQueue: PQueue

	#children: Map<string, ModuleChild>

	/**
	 * Cumulative restart count per instance.
	 * Kept outside the disposable ModuleChild entry so it survives a disable/re-enable.
	 */
	readonly #restartsTotalByInstance = new Map<string, number>()

	constructor(
		connectionDeps: ConnectionChildHandlerDependencies,
		surfaceDeps: SurfaceChildHandlerDependencies,
		modules: InstanceModules,
		instanceConfigStore: InstanceConfigStore
	) {
		super()

		this.#connectionDeps = connectionDeps
		this.#surfaceDeps = surfaceDeps
		this.#modules = modules
		this.#instanceConfigStore = instanceConfigStore

		const cpuCount = os.cpus().length // An approximation
		this.#startQueue = new PQueue({ concurrency: Math.max(cpuCount - 1, 1) })

		this.#children = new Map()
	}

	/**
	 * Get a handle to an active instance
	 */
	getChild(instanceId: string, allowInitialising?: boolean): ChildProcessHandlerBase | undefined {
		const child = this.#children.get(instanceId)
		if (child && (child.isReady || allowInitialising)) {
			return child.handler
		} else {
			return undefined
		}
	}

	getConnectionChild(connectionId: string, allowInitialising?: boolean): ConnectionChildHandlerApi | undefined {
		const child = this.getChild(connectionId, allowInitialising)
		if (child && isConnectionChild(child)) {
			return child
		} else {
			return undefined
		}
	}

	getSurfaceChild(connectionId: string, allowInitialising?: boolean): SurfaceChildHandler | undefined {
		const child = this.getChild(connectionId, allowInitialising)
		if (child && child instanceof SurfaceChildHandler) {
			return child
		} else {
			return undefined
		}
	}

	/**
	 * Snapshot of per-instance runtime state for metrics. Keeps #children encapsulated - the instance
	 * controller registers the actual metrics and pulls this at scrape time.
	 */
	getRuntimeMetrics(): InstanceRuntimeMetrics[] {
		const out: InstanceRuntimeMetrics[] = []
		for (const child of this.#children.values()) {
			out.push({
				instanceId: child.instanceId,
				moduleType: child.moduleType,
				isReady: child.isReady,
				restartsTotal: this.#restartsTotalByInstance.get(child.instanceId) ?? 0,
				readyAt: child.isReady ? child.readyAt : undefined,
			})
		}
		return out
	}

	/**
	 * Permanently forget an instance's persisted metrics state.
	 * If the child is still around (its stop is usually only queued at this point) the cleanup
	 * is deferred until the child is removed from #children. If the child is already gone, drop
	 * the state immediately.
	 */
	forgetInstance(instanceId: string): void {
		const child = this.#children.get(instanceId)
		if (child) {
			child.forget = true
		} else {
			this.#forgetInstanceNow(instanceId)
		}
	}

	#forgetInstanceNow(instanceId: string) {
		this.#restartsTotalByInstance.delete(instanceId)
	}

	/**
	 * Resend feedbacks to all active instances.
	 * This will trigger a subscribe call for each feedback
	 */
	resubscribeAllFeedbacks(): void {
		for (const child of this.#children.values()) {
			if (child.handler && child.isReady && isConnectionChild(child.handler)) {
				child.handler.sendAllFeedbackInstances().catch((e: unknown) => {
					this.#logger.warn(`sendAllFeedbackInstances failed for "${child.instanceId}": ${stringifyError(e)}`)
				})
			}
		}
	}

	/**
	 * Send a list of changed global variables to the active instances which check them themselves (the old
	 * flow). The others are told about the changes they read by the variable dependency registry
	 */
	onVariablesChanged(changedVariableIds: ReadonlySet<string>): void {
		// Only built when a connection needs it, and shared between them
		let changedVariableIdsArray: string[] | undefined

		for (const child of this.#children.values()) {
			if (!child.handler || !child.isReady || !isConnectionChild(child.handler)) continue
			if (!child.handler.sendVariablesChanged) continue

			changedVariableIdsArray ??= Array.from(changedVariableIds)
			try {
				child.handler.sendVariablesChanged(changedVariableIdsArray)
			} catch (e) {
				this.#logger.warn(`sendVariablesChanged failed for "${child.instanceId}": ${stringifyError(e)}`)
			}
		}
	}

	/**
	 * Stop all running instances
	 */
	async queueStopAllInstances(): Promise<void> {
		for (const instanceId of this.#children.keys()) {
			this.queueUpdateInstanceState(instanceId, null, true)
		}

		// This is not efficient, but this is only used for shutdown, so it doesn't matter
		for (let i = 0; i < 20; i++) {
			const runningChildren = this.#children
				.values()
				.filter((c) => !!c.monitor)
				.toArray()
			if (runningChildren.length === 0) {
				// No more children running
				break
			}

			// Wait a bit for the children to stop
			await new Promise<void>((resolve) => setTimeout(resolve, 100))
		}
	}

	/**
	 * Stop an instance running
	 * @param instanceId
	 * @param allowDeleteIfEmpty delete the work-queue if it has no further jobs
	 */
	async #doStopInstanceInner(instanceId: string, allowDeleteIfEmpty: boolean): Promise<void> {
		const child = this.#children.get(instanceId)
		if (child) {
			// Ensure a new child cant register
			delete child.authToken

			child.isReady = false

			if (child.crashed) {
				clearTimeout(child.crashed)
				delete child.crashed
			}

			if (child.handler) {
				// Perform cleanup of the module and event listeners
				try {
					await child.handler.destroy()
				} catch (e) {
					console.error(`Destroy failed: ${stringifyError(e)}`)
				}
				delete child.handler
			}

			if (child.monitor) {
				// Stop the child process
				const monitor = child.monitor
				await new Promise<void>((resolve) => monitor.stop(resolve))
				delete child.monitor
			}

			if (child.dataChannel) {
				// Stop listening once the child that would connect to it is gone
				child.dataChannel.close()
				delete child.dataChannel
			}

			if (allowDeleteIfEmpty && child.lifeCycleQueue.size === 0) {
				// Delete the queue now that it is empty
				this.#children.delete(instanceId)

				// If a permanent removal was requested, do that now
				if (child.forget) {
					this.#forgetInstanceNow(instanceId)
				}
			}

			// mark instance as disabled
			this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, null, 'Disabled')
		}
	}

	/**
	 * Update the logger label for a child process
	 */
	updateChildLabel(instanceId: string, label: string): void {
		const child = this.#children.get(instanceId)
		if (child) {
			child.lastLabel = label
			child.logger = LogController.createLogger(`Instance/Child/${label}`)
		}
	}

	/**
	 * Start or restart an instance process
	 */
	queueUpdateInstanceState(
		instanceId: string,
		targetState: ModuleChildTargetState | null,
		forceRestart: boolean
	): void {
		let baseChild = this.#children.get(instanceId)
		if (!baseChild) {
			if (!targetState) {
				// Instance is not running, nothing to do
				return
			}

			// Create a new child entry
			baseChild = {
				moduleType: targetState.moduleType,
				instanceId: instanceId,
				lifeCycleQueue: new PQueue({ concurrency: 1 }),
				logger: LogController.createLogger(`Instance/Child/${targetState.label}`),
				restartCount: 0,
				isReady: false,
				readyAt: undefined,
				targetState: targetState,
				lastLabel: targetState.label,
			}
			this.#children.set(instanceId, baseChild)

			this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, null, 'Starting')

			forceRestart = true // Force restart if it is a new instance
		}

		if (!forceRestart && baseChild.targetState && targetState) {
			// If the target state is the same, then don't do anything
			if (
				baseChild.targetState.moduleId === targetState.moduleId &&
				baseChild.targetState.moduleVersionId === targetState.moduleVersionId &&
				baseChild.targetState.label === targetState.label
			) {
				this.#logger.debug(`Instance "${instanceId}" already in target state, not restarting`)
				return
			}
		}

		baseChild.targetState = targetState
		if (targetState) baseChild.lastLabel = targetState.label
		if (targetState) delete baseChild.forget

		if (baseChild.lifeCycleQueue.size > 0) {
			// Already a change waiting to be processed, so don't do anything
			return
		}

		// Queue the work
		baseChild.lifeCycleQueue
			.add(async () => {
				await this.#queueRestartInstanceInner(instanceId, baseChild).catch((e: unknown) => {
					this.#logger.error(`Unhandled error restarting instance: ${stringifyError(e)}`)
				})
			})
			.catch((e: unknown) => {
				this.#logger.error(`Configured instance "${instanceId}" failed to start: `, e)
			})
	}

	async #queueRestartInstanceInner(instanceId: string, baseChild: ModuleChild) {
		// No target state, so stop the instance
		if (!baseChild.targetState) {
			this.#logger.debug(`Stopping instance: "${baseChild.lastLabel}"`)
			await this.#doStopInstanceInner(instanceId, true)
			return
		}

		// Run the start in a separate queue, to limit the concurrency
		await this.#startQueue.add(async () => {
			// If the target state is null, then a stop must be queued now, so don't try to start it
			if (!baseChild.targetState) {
				this.#logger.debug(`No target state for instance: "${baseChild.lastLabel}", not starting`)
				return
			}

			this.#logger.info(`Starting instance: ${baseChild.targetState.label}`)

			// stop any existing child process
			await this.#doStopInstanceInner(instanceId, false)

			const moduleInfo = this.#modules.getModuleManifest(
				baseChild.moduleType,
				baseChild.targetState.moduleId,
				baseChild.targetState.moduleVersionId
			)
			if (!moduleInfo) {
				this.#logger.error(
					`Configured instance "${baseChild.targetState.moduleId}" could not be loaded, unknown module`
				)
				if (this.#modules.hasModule(baseChild.moduleType, baseChild.targetState.moduleId)) {
					this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, 'system', 'Unknown module version')
				} else {
					this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, 'system', 'Unknown module')
				}
				this.emit('childStateChange', instanceId)
				return
			}

			const runtimeInfo = await this.#findAndValidateModuleInfo(moduleInfo, instanceId, baseChild.lastLabel)
			if ('error' in runtimeInfo) {
				// The module cannot be started (e.g. incompatible api version). Report it as the status so the
				// instance does not appear stuck at whatever status the previous stop left behind.
				this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, 'system', runtimeInfo.error)
				this.emit('childStateChange', instanceId)
				return
			}

			const nodePath = await getNodeJsPath(moduleInfo.manifest.runtime.type)
			if (!nodePath) {
				this.#logger.error(
					`Runtime "${moduleInfo.manifest.runtime.type}" is not supported in this version of Companion: "${baseChild.lastLabel}"`
				)
				this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, 'system', 'Unsupported runtime')
				this.emit('childStateChange', instanceId)
				return
			}

			const child = this.#children.get(instanceId)
			if (!child) {
				this.#logger.debug(`Lost tracking object for instance: "${baseChild.lastLabel}"`)
				return
			}

			// Create the handler early, before the child process starts, to capture all messages
			if (!child.targetState) {
				this.#logger.error(`No target state for handler creation: "${child.lastLabel}"`)
				return
			}

			child.authToken = nanoid()

			// Allow running node with `--inspect`
			let inspectPort = undefined
			if (!moduleInfo.isPackaged) {
				try {
					const inspectFilePath = path.join(moduleInfo.basePath, 'DEBUG-INSPECT')
					const inspectFileStr = await fs.readFile(inspectFilePath)
					const inspectPortTmp = Number(inspectFileStr.toString().trim())
					if (!isNaN(inspectPortTmp)) inspectPort = inspectPortTmp
				} catch (_e) {
					// Ignore
				}
			}

			const enableInspect = inspectPort !== undefined
			if (enableInspect) {
				this.#connectionDeps.debugLogLine(
					instanceId,
					Date.now(),
					'System',
					'error',
					`** Disabling permissions model to enable inspector **\nMake sure to re-test the module without the inspector enabled before releasing`
				)
			}

			const cmd: string[] = [
				nodePath,
				...getNodeJsPermissionArguments(
					moduleInfo.manifest,
					runtimeInfo.apiVersion,
					moduleInfo.basePath,
					enableInspect
				),
				...runtimeInfo.arguments,
				enableInspect ? `--inspect=${inspectPort}` : undefined,
				runtimeInfo.entrypoint,
			].filter((v): v is string => !!v)
			this.#logger.debug(`Instance "${baseChild.targetState.label}" command: ${JSON.stringify(cmd)}`)

			this.#connectionDeps.debugLogLine(
				instanceId,
				Date.now(),
				'System',
				'system',
				`** Starting Instance from "${runtimeInfo.moduleEntrypoint}" **`
			)
			this.#connectionDeps.debugLogLine(
				instanceId,
				Date.now(),
				'System',
				'system',
				`** API version: ${runtimeInfo.apiVersion} **`
			)
			if (isNodeJsRuntimeOverridden(moduleInfo.manifest.runtime.type)) {
				this.#connectionDeps.debugLogLine(
					instanceId,
					Date.now(),
					'System',
					'warn',
					`** Module requested the unsupported "${moduleInfo.manifest.runtime.type}" runtime, running it on "${resolveNodeJsRuntime(moduleInfo.manifest.runtime.type)}" instead. It may not work correctly **`
				)
			}

			// New connections + surfaces carry their messages over a data channel socket (see DataChannelServer);
			// legacy children only have the 'ipc' channel. The socket must be listening before the child is
			// spawned, and its path baked into the env the child is spawned with.
			let dataChannel: DataChannelServer | undefined
			if (runtimeInfo.usesDataChannel) {
				try {
					dataChannel = await DataChannelServer.create(instanceId)
				} catch (e) {
					this.#logger.error(`Failed to open data channel for instance "${baseChild.lastLabel}": ${stringifyError(e)}`)
					this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, 'system', 'Failed to start')
					this.emit('childStateChange', instanceId)
					return
				}
				child.dataChannel = dataChannel
			}

			const monitor = new RespawnMonitor(cmd, {
				env: {
					...PreserveEnvVars(),
					VERIFICATION_TOKEN: child.authToken,
					MODULE_MANIFEST: 'companion/manifest.json',
					...(dataChannel ? { MODULE_DATA_CHANNEL: dataChannel.socketPath } : {}),
					...runtimeInfo.env,
				},
				maxRestarts: -1,
				kill: 5000,
				cwd: moduleInfo.basePath,
				fork: false,
				stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
			})

			// Arm the data channel for each incarnation of the child, so that the one connection it makes is
			// accepted and anything else is rejected.
			monitor.on('spawn', () => dataChannel?.expectConnection())

			monitor.on('start', () => {
				child.isReady = false
				child.handler?.cleanup()

				child.logger.info(`Process started process ${monitor.child?.pid}`)
				this.#connectionDeps.debugLogLine(instanceId, Date.now(), 'System', 'system', '** Process started **')
				this.emit('childStateChange', instanceId)
			})
			monitor.on('stop', () => {
				child.isReady = false
				child.handler?.cleanup()

				this.#connectionDeps.instanceStatus.updateInstanceStatus(
					instanceId,
					child.crashed ? 'crashed' : null,
					child.crashed ? '' : 'Stopped'
				)
				child.logger.debug(`Process stopped`)
				this.#connectionDeps.debugLogLine(instanceId, Date.now(), 'System', 'system', '** Process stopped **')
				this.emit('childStateChange', instanceId)
			})
			monitor.on('crash', () => {
				child.isReady = false
				child.handler?.cleanup()

				this.#connectionDeps.instanceStatus.updateInstanceStatus(instanceId, null, 'Crashed')
				child.logger.debug(`Process crashed`)
				this.#connectionDeps.debugLogLine(instanceId, Date.now(), 'System', 'system', '** Process crashed **')
				this.emit('childStateChange', instanceId)
			})
			monitor.on('stdout', (data) => {
				if (moduleInfo.versionId === 'dev') {
					// Only show stdout for modules which are being developed
					child.logger.debug(`stdout: ${data.toString()}`)
				}

				this.#connectionDeps.debugLogLine(instanceId, Date.now(), 'Console', 'console', data.toString())
			})
			monitor.on('stderr', (data) => {
				const str = data.toString()
				child.logger.debug(`stderr: ${str}`)
				this.#connectionDeps.debugLogLine(instanceId, Date.now(), 'Console', 'error', str)
			})
			monitor.on('warn', (err) => {
				child.logger.warn(`Process monitor: ${stringifyError(err)}`)
			})

			child.monitor = monitor

			// Create handler and wait for registration + initialization
			try {
				await this.#createHandlerAndWaitForInit(child, monitor, dataChannel, runtimeInfo, moduleInfo)
			} catch (error) {
				this.#logger.error(`Failed to initialize instance "${child.lastLabel}": ${stringifyError(error)}`)
				throw error
			}

			// Sleep for a tick
			await new Promise((resolve) => setImmediate(resolve))
		})
	}

	async #createHandlerAndWaitForInit(
		child: ModuleChild,
		monitor: RespawnMonitor,
		dataChannel: DataChannelServer | undefined,
		runtimeInfo: RuntimeInfo,
		moduleInfo: SomeModuleVersionInfo
	): Promise<void> {
		if (!child.targetState) {
			throw new Error('No target state')
		}

		// Create a promise that will be resolved when registration completes
		const { promise: initPromise, resolve: resolveInit, reject: rejectInit } = Promise.withResolvers<void>()

		const forceRestart = () => {
			// Force restart the instance, as it failed to initialise and will be broken
			child.restartCount++
			this.#restartsTotalByInstance.set(
				child.instanceId,
				(this.#restartsTotalByInstance.get(child.instanceId) ?? 0) + 1
			)

			monitor.off('exit', forceRestart)

			// Report the failure
			rejectInit(new Error('Restart forced'))

			const sleepDuration = sleepStrategy(child.restartCount)
			if (!child.crashed && child.targetState) {
				child.crashed = setTimeout(() => {
					// Restart after a short sleep
					this.queueUpdateInstanceState(child.instanceId, child.targetState, true)
				}, sleepDuration)
			}

			// Stop it now
			monitor.stop()
			child.handler?.cleanup()
			delete child.handler
		}
		monitor.on('exit', forceRestart)

		// Registration callback - called by handler when child process registers
		let hasRegistered = false
		const onRegisterReceived = async (verificationToken: string): Promise<void> => {
			if (hasRegistered) {
				this.#logger.debug(`Duplicate register received for instance: "${child.lastLabel}"`)
				return
			}
			hasRegistered = true

			if (child.authToken !== verificationToken) {
				this.#logger.debug(`Got register with bad auth token for instance: "${child.lastLabel}"`)
				forceRestart()
				return
			}

			if (child.crashed) {
				// Clear existing restart timer
				clearTimeout(child.crashed)
				delete child.crashed
			}

			if (!child.monitor || !child.monitor.child) {
				this.#logger.debug(`Got register with child not initialised: "${child.lastLabel}"`)
				forceRestart()
				return
			}

			if (!child.targetState) {
				this.#logger.debug(`Got register with no target state: "${child.lastLabel}"`)
				forceRestart()
				return
			}

			// Register successful
			this.#logger.debug(`Registered module client "${child.lastLabel}"`)

			// TODO module-lib - can we get this in a cleaner way?
			const config = this.#instanceConfigStore.getConfigOfTypeForId(child.instanceId, child.moduleType)
			if (!config) {
				this.#logger.debug(`Missing config for instance "${child.lastLabel}"`)
				forceRestart()
				return
			}

			// Defer to allow the message to respond
			const handler = child.handler
			setImmediate(() => {
				// Verify still the same handler
				if (child.handler !== handler) return
				if (!child.handler) {
					this.#logger.debug(`Handler disappeared for instance "${child.lastLabel}"`)
					forceRestart()
					return
				}

				// Init module
				this.#connectionDeps.instanceStatus.updateInstanceStatus(child.instanceId, 'initializing', null)

				child.handler
					.init(config)
					.then(async () => {
						child.restartCount = 0

						// mark child as ready to receive
						child.isReady = true
						child.readyAt = Date.now()
						this.emit('childStateChange', child.instanceId)

						// Call ready hook
						await child.handler?.ready?.()

						resolveInit()
					})
					.catch((e: unknown) => {
						this.#logger.warn(`Instance "${config.label || child.instanceId}" failed to init: ${stringifyError(e)}`)
						this.#connectionDeps.debugLogLine(
							child.instanceId,
							Date.now(),
							'System',
							'error',
							`Failed to init: ${stringifyError(e)}`
						)

						forceRestart()
					})
			})
		}

		// Bind the event listeners
		switch (child.targetState.moduleType) {
			case ModuleInstanceType.Connection:
				if (doesModuleUseNewChildHandler(runtimeInfo.apiVersion)) {
					if (!dataChannel) throw new Error('Missing data channel for connection')

					child.handler = new ConnectionChildHandlerNew(
						this.#connectionDeps,
						dataChannel,
						child.instanceId,
						runtimeInfo.apiVersion,
						moduleInfo.type === ModuleInstanceType.Connection ? ConnectionConfigFieldsCache.keyFor(moduleInfo) : null,
						onRegisterReceived
					)
				} else {
					child.handler = new ConnectionChildHandlerLegacy(
						this.#connectionDeps,
						monitor,
						child.instanceId,
						runtimeInfo.apiVersion,
						onRegisterReceived
					)
				}
				break
			case ModuleInstanceType.Surface:
				if (!dataChannel) throw new Error('Missing data channel for surface')

				child.handler = new SurfaceChildHandler(
					this.#surfaceDeps,
					dataChannel,
					child.targetState.moduleId,
					child.instanceId,
					moduleInfo.manifest as SurfaceModuleManifest,
					onRegisterReceived
				)
				break
			default:
				assertNever(child.targetState.moduleType)
				this.#logger.debug(
					`Got register with unknown module type "${child.targetState.moduleType}" for "${child.lastLabel}"`
				)
				forceRestart()
				return
		}

		// Start the child
		monitor.start()

		// Wait for registration and initialization to complete
		await initPromise
	}

	async #findAndValidateModuleInfo(
		moduleInfo: SomeModuleVersionInfo,
		instanceId: string,
		lastLabel: string
	): Promise<
		| {
				entrypoint: string
				arguments: string[]
				moduleEntrypoint: string
				apiVersion: string
				env: Record<string, string>
				usesDataChannel: boolean
		  }
		| { error: string }
	> {
		const { entrypoint: realEntrypoint, error: entrypointError } = await resolveModuleEntrypoint(
			moduleInfo.basePath,
			moduleInfo.manifest.runtime.entrypoint
		)
		if (entrypointError === 'outside') {
			this.#logger.error(`Module entrypoint "${realEntrypoint}" is outside module directory`)
			return { error: 'Invalid module' }
		}
		if (entrypointError === 'missing') {
			this.#logger.error(`Module entrypoint "${realEntrypoint}" does not exist`)
			return { error: 'Module files missing' }
		}

		const moduleType = moduleInfo.type
		switch (moduleInfo.type) {
			case ModuleInstanceType.Connection: {
				if (moduleInfo.manifest.runtime.api !== 'nodejs-ipc') {
					this.#logger.error(`Only nodejs-ipc api is supported currently: "${lastLabel}"`)
					return { error: 'Unsupported module runtime' }
				}

				// Determine the module api version
				let moduleApiVersion = moduleInfo.manifest.runtime.apiVersion
				if (!moduleInfo.isPackaged) {
					// When not packaged, lookup the version from the library itself
					try {
						const require = createRequire(moduleInfo.basePath)

						const moduleLibPackagePath = require.resolve('@companion-module/base/package.json', {
							paths: [moduleInfo.basePath],
						})
						const moduleLibPackage = JSON.parse(await fs.readFile(moduleLibPackagePath, 'utf-8'))
						moduleApiVersion = moduleLibPackage.version
					} catch (e) {
						this.#logger.error(`Failed to get module api version: "${lastLabel}" ${stringifyError(e)}`)
						return { error: 'Invalid module' }
					}
				}

				if (!isModuleApiVersionCompatible(moduleApiVersion)) {
					this.#logger.error(`Module Api version is too new/old: "${lastLabel}" ${moduleApiVersion}`)
					return { error: 'Incompatible module version' }
				}

				if (doesModuleUseNewChildHandler(moduleApiVersion)) {
					return {
						apiVersion: moduleApiVersion,
						entrypoint: resolveThreadEntrypoint(import.meta.dirname, 'ConnectionThread.js'),
						arguments: ['--enable-source-maps'],
						moduleEntrypoint: realEntrypoint,
						env: {
							MODULE_ENTRYPOINT: realEntrypoint,
						},
						usesDataChannel: true,
					}
				} else {
					return {
						apiVersion: moduleApiVersion,
						entrypoint: realEntrypoint,
						arguments: [],
						moduleEntrypoint: realEntrypoint,
						env: {
							CONNECTION_ID: instanceId,
						},
						// Legacy modules talk over the 'ipc' channel instead
						usesDataChannel: false,
					}
				}
			}
			case ModuleInstanceType.Surface: {
				// Determine the module api version
				let moduleApiVersion = moduleInfo.manifest.runtime.apiVersion
				if (!moduleInfo.isPackaged) {
					// When not packaged, lookup the version from the library itself
					try {
						const require = createRequire(moduleInfo.basePath)

						const moduleLibPackagePath = require.resolve('@companion-surface/base/package.json', {
							paths: [moduleInfo.basePath],
						})
						const moduleLibPackage = JSON.parse(await fs.readFile(moduleLibPackagePath, 'utf-8'))
						moduleApiVersion = moduleLibPackage.version
					} catch (e) {
						this.#logger.error(`Failed to get module api version: "${lastLabel}" ${stringifyError(e)}`)
						return { error: 'Invalid module' }
					}
				}

				if (!isSurfaceApiVersionCompatible(moduleApiVersion)) {
					this.#logger.error(`Module Api version is too new/old: "${lastLabel}" ${moduleApiVersion}`)
					return { error: 'Incompatible module version' }
				}

				return {
					apiVersion: moduleApiVersion,
					entrypoint: resolveThreadEntrypoint(import.meta.dirname, 'SurfaceThread.js'),
					arguments: ['--enable-source-maps'],
					moduleEntrypoint: realEntrypoint,
					env: {
						MODULE_ENTRYPOINT: realEntrypoint,
					},
					usesDataChannel: true,
				}
			}
			default:
				assertNever(moduleInfo)
				this.#logger.error(`Unknown module type "${moduleType}" for api version check: "${lastLabel}"`)
				return { error: 'Unknown module type' }
		}
	}

	async connectionEntityUpdate(entity: ControlEntityInstance, controlId: SomeControlId): Promise<boolean> {
		const connection = this.getConnectionChild(entity.connectionId, true)
		if (!connection) return false

		await connection.entityUpdate(entity, controlId)

		return true
	}
	async connectionEntityDelete(entityModel: SomeEntityModel, _controlId: SomeControlId): Promise<boolean> {
		const connection = this.getConnectionChild(entityModel.connectionId, true)
		if (!connection) return false

		await connection.entityDelete(entityModel)

		return true
	}
	async connectionEntityLearnOptions(
		entityModel: SomeEntityModel,
		controlId: SomeControlId,
		signal: AbortSignal
	): Promise<ExpressionableOptionsObject | undefined | void> {
		const connection = this.getConnectionChild(entityModel.connectionId)
		if (!connection) return undefined

		return connection.entityLearnValues(entityModel, controlId, signal)
	}
}

interface RuntimeInfo {
	entrypoint: string
	apiVersion: string
	env: Record<string, string>
	/** Whether the child talks over a data channel socket, rather than the legacy 'ipc' channel */
	usesDataChannel: boolean
}

function isConnectionChild(handler: ChildProcessHandlerBase): handler is ConnectionChildHandlerApi {
	return !!handler && (handler instanceof ConnectionChildHandlerLegacy || handler instanceof ConnectionChildHandlerNew)
}
