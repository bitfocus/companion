/* eslint-disable n/no-process-exit */
import EventEmitter from 'node:events'
import path from 'node:path'
import express from 'express'
import fs from 'fs-extra'
import type { PackageJson } from 'type-fest'
import { getVirtualConnectionIds } from '@companion-app/shared/ConnectionId.js'
import { CreatePageControlId, ParseControlId, type SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import { PageModelSchema } from '@companion-app/shared/Model/PageModel.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { CloudController } from './Cloud/Controller.js'
import { ActionRunner } from './Controls/ActionRunner.js'
import type { ControlCommonEvents } from './Controls/ControlDependencies.js'
import { ControlsController } from './Controls/Controller.js'
import { ControlStore } from './Controls/ControlStore.js'
import { CustomActionInstanceManager } from './Controls/CustomActions/CustomActionInstanceManager.js'
import { CustomFeedbackInstanceManager } from './Controls/CustomFeedbacks/CustomFeedbackInstanceManager.js'
import { RenderClock } from './Controls/RenderClock.js'
import { DataController } from './Data/Controller.js'
import { DataDatabase } from './Data/Database.js'
import { DataMetrics, registerCoreMetrics } from './Data/Metrics.js'
import { registerDatabaseDurationHistogram, registerDatabaseMetrics } from './Data/StoreMetrics.js'
import { DataUsageStatistics } from './Data/UsageStatistics.js'
import type { DataUserConfig } from './Data/UserConfig.js'
import { GraphicsController } from './Graphics/Controller.js'
import { CachedRenderQuarantineStore } from './Graphics/RenderQuarantine.js'
import { CachedRenderStallRestartHistory, RenderStallMonitor } from './Graphics/RenderStallMonitor.js'
import { ImportExportController } from './ImportExport/Controller.js'
import { InstanceController } from './Instance/Controller.js'
import { InternalController } from './Internal/Controller.js'
import { LinkController } from './Link/Controller.js'
import { LinkRemoteImageStore } from './Link/RemoteImageStore.js'
import { LINK_BUILTIN_TRANSPORTS, LINK_TRANSPORT_DEFINITIONS } from './Link/Transports/index.js'
import LogController, { type Logger } from './Log/Controller.js'
import { PageController } from './Page/Controller.js'
import { PageStore } from './Page/Store.js'
import { PreviewController } from './Preview/Controller.js'
import { ActiveLearningStore } from './Resources/ActiveLearningStore.js'
import { isPackaged, sendOverIpc, showErrorMessage } from './Resources/Util.js'
import { ServiceController } from './Service/Controller.js'
import { ServiceOscSender } from './Service/OscSender.js'
import { ServiceApi } from './Service/ServiceApi.js'
import { SurfaceController } from './Surface/Controller.js'
import { detectUsbAvailable } from './Surface/UsbAvailability.js'
import { UIController } from './UI/Controller.js'
import { createTrpcRouter } from './UI/TRPC.js'
import { VariablesController } from './Variables/Controller.js'
import { LocalVariablesController } from './Variables/LocalVariablesController.js'

let infoFileName: URL
// note this could be done in one line, but webpack was having trouble before url processing was disabled.
if (isPackaged()) {
	infoFileName = new URL('./package.json', import.meta.url)
} else {
	infoFileName = new URL('../package.json', import.meta.url)
}
//console.log(`infoFileName: ${infoFileName}; `)
const pkgInfoStr = await fs.readFile(infoFileName)
const pkgInfo: PackageJson = JSON.parse(pkgInfoStr.toString())

let buildNumber: string
try {
	if (process.env.VITEST_WORKER_ID) {
		buildNumber = '0.0.0-VITEST'
	} else {
		buildNumber = fs
			.readFileSync(path.join(import.meta.dirname, isPackaged() ? './BUILD' : '../../BUILD'))
			.toString()
			.trim()
			.replace(/^-/, '')
	}
} catch (_e) {
	console.error('Companion cannot start as the "BUILD" file is missing')
	console.error('If you are running from source, you can generate it by running: yarn build:writefile')
	process.exit(1)
}

if (process.env.COMPANION_IPC_PARENT && !process.send) {
	console.error('COMPANION_IPC_PARENT is set, but process.send is undefined')
	process.exit(1)
}

/**
 * The core controller that sets up all the controllers needed
 * for the app.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 2.3.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class Registry {
	/**
	 * The cloud controller
	 */
	readonly cloud: CloudController
	/**
	 * Companion Link, for linking Companion installations together
	 */
	readonly link: LinkController
	/**
	 * The core controls controller
	 */
	readonly controls: ControlsController
	/**
	 * The core database library
	 */
	readonly db: DataDatabase
	/**
	 * Warns about and recovers from stalled draws
	 */
	readonly renderStalls: RenderStallMonitor
	/**
	 * The core graphics controller
	 */
	readonly graphics: GraphicsController
	/**
	 * The core instance controller
	 */
	readonly instance: InstanceController
	/**
	 * The logger
	 */
	#logger: Logger
	/**
	 * The core page controller
	 */
	readonly page: PageController
	/**
	 * The core preview controller
	 */
	readonly preview: PreviewController
	/**
	 * The core service controller
	 */
	readonly services: ServiceController
	/**
	 * The core device controller
	 */
	readonly surfaces: SurfaceController
	/**
	 * The core user config manager
	 */
	readonly userconfig: DataUserConfig

	/**
	 * The 'internal' module
	 */
	readonly internalModule: InternalController

	readonly importExport: ImportExportController

	readonly usageStatistics: DataUsageStatistics
	readonly metrics: DataMetrics

	readonly #renderClock: RenderClock
	readonly #serviceApi: ServiceApi

	/**
	 * The 'data' controller
	 */
	readonly #data: DataController

	/**
	 * The 'ui' controller
	 */
	readonly ui: UIController

	/**
	 * Express Router for /int api endpoints
	 */
	readonly #internalApiRouter = express.Router()

	readonly variables: VariablesController

	readonly #appInfo: AppInfo

	/**
	 * Terminate the process once a requested exit has completed. Supplied by the parent scope
	 * (main.ts), so the Registry itself never calls process.exit
	 * @param renderThreadsMayBeStuck A render task stalled this run, so a render thread may never stop
	 */
	readonly #requestProcessExit: (restart: boolean, renderThreadsMayBeStuck: boolean) => void

	#isReady = false
	#isExiting = false
	#closePromise: Promise<void> | null = null

	/**
	 * Create a new application <code>Registry</code>
	 * @param configDir - the configuration path
	 * @param modulesDirs - the paths for storing modules
	 * @param machineId - the machine uuid
	 */
	constructor(
		baseAppInfo: Pick<
			AppInfo,
			'configDir' | 'logsDir' | 'modulesDirs' | 'builtinModuleDirs' | 'udevRulesDir' | 'machineId' | 'options'
		>,
		requestProcessExit: (restart: boolean, renderThreadsMayBeStuck: boolean) => void
	) {
		if (!baseAppInfo.configDir) throw new Error(`Missing configDir`)
		if (!baseAppInfo.machineId) throw new Error(`Missing machineId`)
		if (!baseAppInfo.modulesDirs) throw new Error(`Missing modulesDirs`)
		if (!baseAppInfo.udevRulesDir) throw new Error(`Missing udevRulesDir`)

		this.#requestProcessExit = requestProcessExit

		this.#logger = LogController.createLogger('Registry')

		this.#logger.info(`Build ${buildNumber}`)
		this.#logger.info(`configuration directory: ${baseAppInfo.configDir}`)

		this.#appInfo = {
			...baseAppInfo,
			appVersion: pkgInfo.version!,
			appBuild: buildNumber,
			pkgInfo: pkgInfo,
		}

		this.#logger.debug('constructing core modules')

		LogController.init(this.#appInfo)

		const controlEvents = new EventEmitter<ControlCommonEvents>()
		controlEvents.setMaxListeners(0)

		// Built before the databases so the duration observer can be injected into each store at construction;
		// its userconfig is read lazily (only at scrape time) so it can predate userconfig.
		this.metrics = new DataMetrics(this.#appInfo, () => this.userconfig)
		const databaseObserverFor = registerDatabaseDurationHistogram(this.metrics)

		this.db = new DataDatabase(this.#appInfo.configDir, databaseObserverFor('main'))
		this.#data = new DataController(this.#appInfo, this.db, databaseObserverFor('cache'))
		this.userconfig = this.#data.userconfig

		this.ui = new UIController(this.#appInfo, this.#internalApiRouter, this.metrics.metricsRouter)

		const activeLearningStore = new ActiveLearningStore()
		const pageStore = new PageStore(this.db.getSchemaTableView('pages', PageModelSchema))

		this.variables = new VariablesController(this.db, this.userconfig, this.metrics)
		const controlStore = new ControlStore(this.db, this.variables.values, pageStore)

		this.#renderClock = new RenderClock()

		// The images of the remote buttons that link buttons show, kept by Link and drawn by the graphics
		const linkRemoteImages = new LinkRemoteImageStore()

		this.graphics = new GraphicsController(
			controlStore,
			pageStore,
			this.userconfig,
			this.variables,
			this.db,
			this.#internalApiRouter,
			this.metrics,
			this.#renderClock,
			linkRemoteImages,
			new CachedRenderQuarantineStore(this.#data.cache.defaultTableView, this.#appInfo.appBuild)
		)
		this.renderStalls = new RenderStallMonitor(
			this.graphics.renderQuarantine,
			this.graphics.renderPool,
			// Once a whole pool's worth of threads are stuck, the stuck ones are probably slowing everything else
			this.graphics.renderPoolSize,
			new CachedRenderStallRestartHistory(this.#data.cache.defaultTableView),
			() => this.exit(true, true)
		)

		this.surfaces = new SurfaceController(
			this.db,
			{
				controls: controlStore,
				graphics: this.graphics,
				pageStore: pageStore,
				userconfig: this.userconfig,
				variables: this.variables,
			},
			detectUsbAvailable()
		)

		const oscSender = new ServiceOscSender(this.userconfig)

		this.instance = new InstanceController(
			this.#appInfo,
			this.db,
			this.#data.cache,
			this.#internalApiRouter,
			controlStore,
			this.variables,
			this.surfaces,
			oscSender,
			this.metrics,
			this.#renderClock
		)
		this.ui.express.connectionApiRouter = this.instance.connectionApiRouter

		this.internalModule = new InternalController(
			controlStore,
			pageStore,
			this.instance,
			this.variables,
			this.#renderClock
		)

		const localVariables = new LocalVariablesController(controlStore, pageStore)

		this.link = new LinkController(
			this.#appInfo,
			this.db,
			this.userconfig,
			{ pageStore, controls: controlStore, graphics: this.graphics, remoteImages: linkRemoteImages },
			LINK_TRANSPORT_DEFINITIONS,
			LINK_BUILTIN_TRANSPORTS
		)

		const customFeedbackInstances = new CustomFeedbackInstanceManager(
			controlStore,
			this.#renderClock,
			this.variables.dependencies
		)
		const customActionInstances = new CustomActionInstanceManager(
			controlStore,
			this.#renderClock,
			this.variables.dependencies,
			customFeedbackInstances
		)

		const actionRunner = new ActionRunner(
			this.instance,
			controlStore,
			this.internalModule,
			this.variables,
			localVariables,
			customActionInstances
		)

		this.controls = new ControlsController(this.db, controlStore, controlEvents, activeLearningStore, {
			surfaces: this.surfaces,
			pageStore: pageStore,
			internalModule: this.internalModule,
			instance: this.instance,
			variableValues: this.variables.values,
			variableDependencies: this.variables.dependencies,
			userconfig: this.userconfig,
			graphics: this.graphics,
			actionRunner: actionRunner,
			renderClock: this.#renderClock,
			linkButtons: this.link.buttonClient,
			customActionInstances,
			customFeedbackInstances,
		})
		this.preview = new PreviewController(
			this.instance.definitions,
			this.graphics,
			pageStore,
			this.controls,
			controlEvents,
			localVariables,
			this.#renderClock
		)

		this.internalModule.init(
			this.#appInfo,
			this.controls,
			this.instance,
			this.surfaces,
			this.graphics,
			this.userconfig,
			localVariables,
			controlEvents,
			actionRunner,
			this.exit.bind(this)
		)

		this.page = new PageController(this.graphics, this.controls, this.userconfig, controlEvents, pageStore)

		this.importExport = new ImportExportController(
			this.#appInfo,
			this.#internalApiRouter,
			this.db,
			this.controls,
			this.graphics,
			this.instance,
			this.internalModule,
			this.page,
			this.surfaces,
			this.userconfig,
			this.variables
		)

		this.#serviceApi = new ServiceApi(
			this.#appInfo,
			pageStore,
			controlStore,
			this.instance.actionRecorder,
			this.surfaces,
			this.variables,
			this.graphics,
			controlEvents,
			this.instance
		)

		this.services = new ServiceController(
			this.#appInfo,
			this.#serviceApi,
			this.userconfig,
			oscSender,
			this.surfaces,
			pageStore,
			this.instance,
			this.ui.io,
			this.ui.express,
			this
		)
		this.cloud = new CloudController(this.#appInfo, this.db, this.#data.cache, controlStore, this.graphics, pageStore)
		this.usageStatistics = new DataUsageStatistics(
			this.#appInfo,
			this.surfaces,
			this.instance,
			this.page,
			this.controls,
			this.graphics,
			this.variables,
			this.cloud,
			this.services,
			this.userconfig
		)
		registerCoreMetrics(this.metrics, {
			instance: this.instance,
			surfaces: this.surfaces,
			page: this.page,
			controls: this.controls,
			variables: this.variables,
			services: this.services,
		})
		registerDatabaseMetrics(this.metrics, [
			{ name: 'main', store: this.db },
			{ name: 'cache', store: this.#data.cache },
		])

		this.instance.status.on('status_change', () => this.controls.checkAllStatus())
		controlEvents.on('invalidateControlRender', (controlId) => this.graphics.invalidateControl(controlId))
		controlEvents.on('invalidateLocationRender', (location) => this.graphics.invalidateButton(location))
		controlEvents.on('controlCountChanged', () => this.graphics.triggerCacheResize())

		this.graphics.on('resubscribeFeedbacks', () => this.instance.processManager.resubscribeAllFeedbacks())
		this.graphics.on('presetDrawn', (controlId, render) => controlEvents.emit('presetDrawn', controlId, render))

		this.userconfig.on('keyChanged', (change, checkControlsInBounds) => {
			setImmediate(() => {
				// give the change a chance to be pushed to the ui first
				this.graphics.updateUserConfig(change)
				this.services.updateUserConfig(change)
				this.surfaces.updateUserConfig(change)
				this.usageStatistics.updateUserConfig(change)
			})

			if (checkControlsInBounds) {
				const controlsToRemove = this.page.findAllOutOfBoundsControls()

				for (const controlId of controlsToRemove) {
					this.controls.deleteControl(controlId)
				}

				this.graphics.discardAllOutOfBoundsControls()
			}
		})

		this.variables.values.on('variablesChanged', (all_changed_variables_set, _connectionLabels, targetControlId) => {
			const targetControlIdSet = targetControlId == null ? null : new Set([targetControlId])
			this.#dispatchVariablesChanged(all_changed_variables_set, targetControlIdSet)

			if (targetControlId) {
				// A page control's variables are also exposed to the whole page as `$(page:x)`, so
				// propagate its changes to every control on the page.
				const parsed = ParseControlId(targetControlId)
				if (parsed?.type === 'page') {
					this.#propagatePageVariablesChanged(parsed.pageId, all_changed_variables_set)
				}
			}
		})

		this.instance.definitions.on('updateCompositeElements', (elementIds) => {
			this.controls.onCompositeElementsChanged(elementIds)
			this.preview.onConnectionCompositeElementsChanged(elementIds)
		})

		this.page.on('controlIdsMoved', (controlIds) => {
			this.preview.onControlIdsLocationChanged(controlIds)
		})

		this.graphics.on('button_drawn', (location, render) => {
			this.controls.onButtonDrawn(location, render)
			this.services.onButtonDrawn(location, render)
			this.link.onButtonDrawn(location, render)
		})
	}

	/**
	 * Propagate a page control's `local:x` variable changes to every control on the page, remapped to
	 * the `$(page:x)` names they are exposed under.
	 */
	#propagatePageVariablesChanged(pageId: string, changedLocalVariables: ReadonlySet<string>): void {
		const pageNumber = this.page.store.getPageNumber(pageId)
		if (pageNumber == null) return

		const pageChangedSet = new Set<string>()
		for (const name of changedLocalVariables) {
			if (name.startsWith('local:')) pageChangedSet.add(`page:${name.slice('local:'.length)}`)
		}
		if (pageChangedSet.size === 0) return

		// Include the page control itself, so a page variable referencing a sibling as `$(page:x)` in its
		// own expression re-evaluates
		const targetControlIds = new Set<SomeControlId>(this.page.store.getAllControlIdsOnPage(pageNumber))
		targetControlIds.add(CreatePageControlId(pageId))

		this.#dispatchVariablesChanged(pageChangedSet, targetControlIds)
	}

	/**
	 * Fan a variable change out to every consumer that scopes by control. `controlIdFilter` is null for a
	 * global change, or the set of controls it applies to.
	 */
	#dispatchVariablesChanged(changedSet: ReadonlySet<string>, controlIdFilter: ReadonlySet<SomeControlId> | null): void {
		this.variables.dependencies.dispatch(changedSet, controlIdFilter)
		this.controls.onVariablesChanged(changedSet, controlIdFilter)
		this.preview.onVariablesChanged(changedSet, controlIdFilter)

		// Surfaces and modules only care about global changes, not control-scoped (local/page) variables
		if (controlIdFilter === null) {
			this.instance.processManager.onVariablesChanged(changedSet)
			this.surfaces.onVariablesChanged(changedSet)
		}
	}

	/**
	 * Startup the application
	 * @param extraModulePath - extra directory to search for modules
	 * @param bindIp
	 * @param bindPort
	 */
	async ready(extraModulePath: string, bindIp: string, bindPort: number): Promise<void> {
		this.#logger.debug('launching core modules')

		try {
			// old 'modules_loaded' events
			this.usageStatistics.startStopCycle()
			this.ui.update.startCycle()

			this.controls.init()

			const knownConnectionIds = new Set(this.instance.getAllConnectionIds())
			for (const id of getVirtualConnectionIds()) knownConnectionIds.add(id)
			this.controls.verifyConnectionIds(knownConnectionIds)

			this.variables.custom.init()
			// Now that everything the controls depend on is loaded, start them
			this.controls.startAll()

			// Ensure every page has its `page:<pageId>` control (creates missing ones for older configs). Each is
			// started as it is created
			this.page.ensurePageControlsExist()

			this.internalModule.initVariables()
			this.graphics.triggerRegenerateAll()

			// We are ready to start the instances/connections
			await this.instance.initInstances(this.db.getIsFirstRun(), extraModulePath)

			// Instances are loaded, start up http
			const router = createTrpcRouter(this)
			this.ui.io.bindTrpcRouter(router, () => {
				this.controls.triggerEvents.emit('client_connect')
			})
			this.rebindHttp(bindIp, bindPort)

			// Everything is ready to serve buttons, so start linking with other installations
			this.link.start()

			// Startup has completed, run triggers
			this.controls.triggerEvents.emit('startup')

			if (process.env.COMPANION_IPC_PARENT) {
				process.on('disconnect', this.#onIpcDisconnect)
				process.on('message', this.#onIpcMessage)
			}

			if (process.env.COMPANION_IPC_PARENT || process.env.COMPANION_DEV_MODULES) {
				process.on('message', this.#onDevModuleMessage)
			}
		} catch (e) {
			// We aren't ready, but we need exit to work
			this.#isReady = true

			this.#logger.error(`Failed to start companion: ${stringifyError(e)}`)
			this.#logger.debug(e)
			this.exit(true, false)
		} finally {
			this.#isReady = true
		}
	}

	// The launcher has gone (eg it was force quit), so there is nothing to shut down gracefully for
	#onIpcDisconnect = (): void => this.#requestProcessExit(false, this.graphics.hasStalledRenderTasks)

	#onIpcMessage = (msg: any): void => {
		try {
			if (msg.messageType === 'http-rebind') {
				this.rebindHttp(msg.ip, Number(msg.port))
			} else if (msg.messageType === 'exit') {
				this.exit(false, false)
			} else if (msg.messageType === 'scan-usb') {
				this.surfaces.triggerRefreshDevices().catch(() => {
					showErrorMessage('USB Scan Error', 'Failed to scan for USB devices.')
				})
			} else if (msg.messageType === 'power-status') {
				this.instance.powerStatusChange(msg.status)
			} else if (msg.messageType === 'lock-screen') {
				this.controls.triggerEvents.emit('locked', !!msg.status)
			}
		} catch (e) {
			this.#logger.debug(`Failed to handle IPC message: ${stringifyError(e)}`)
		}
	}

	#onDevModuleMessage = (msg: any): void => {
		try {
			if (msg.messageType === 'reload-extra-module') {
				this.instance.modules.reloadExtraModule(msg.fullpath, msg.changedFiles).catch((e: unknown) => {
					this.#logger.warn(`Failed to reload module: ${stringifyError(e)}`)
				})
			}
		} catch (e) {
			this.#logger.debug(`Failed to handle IPC message: ${stringifyError(e)}`)
		}
	}

	/**
	 * Shutdown the application gracefully: stop the timers and services, close the sockets and
	 * databases. This does not terminate the process; `exit` wraps this for the running app.
	 * Calling it again returns the same promise, as the databases can only be closed once
	 */
	async close(): Promise<void> {
		this.#closePromise ??= this.#closeInner()
		return this.#closePromise
	}

	async #closeInner(): Promise<void> {
		process.off('disconnect', this.#onIpcDisconnect)
		process.off('message', this.#onIpcMessage)
		process.off('message', this.#onDevModuleMessage)

		this.internalModule.destroy()
		this.#renderClock.destroy()
		this.renderStalls.destroy()
		this.controls.triggerEvents.destroy()

		this.services.close()
		this.cloud.stop()
		this.usageStatistics.stop()

		// Before closing the db, so that the surfaces can record when they were last seen. Before stopping link, so that
		// what they stop showing is let go of while it is running
		try {
			this.surfaces.quit()
		} catch (_e) {
			//do nothing
		}

		// Say goodbye to linked installations before the database closes
		await this.link.stop().catch((e: unknown) => {
			this.#logger.warn(`Failed to stop link: ${stringifyError(e)}`)
		})

		this.ui.close()

		// Before closing the db, as the modules' surfaces and connections still use it as they stop
		try {
			await this.instance.shutdownAllInstances()
		} catch (_e) {
			//do nothing
		}

		// Save the db to disk
		this.db.close()
		this.#data.cache.close()
	}

	/**
	 * Request application exit
	 * @returns Whether it will exit, as it can't until it is ready
	 */
	exit(fromInternal: boolean, restart: boolean): boolean {
		if (!this.#isReady) {
			this.#logger.debug('exit called before ready')
			return false
		}

		// The launcher can ask more than once (eg quit from the tray, then the window)
		if (this.#isExiting) {
			this.#logger.debug('exit already in progress')
			return true
		}
		this.#isExiting = true

		void Promise.resolve().then(async () => {
			this.#logger.info('somewhere, the system wants to exit. kthxbai')

			await this.close()

			if (fromInternal) {
				// Inform the parent that we are shutting down
				sendOverIpc({
					messageType: 'exit',
					restart,
				})
			}

			setImmediate(() => {
				this.#requestProcessExit(restart, this.graphics.hasStalledRenderTasks)
			})
		})
		return true
	}

	/**
	 * Rebind the http server to an ip and port (https will update to the same ip if running)
	 */
	rebindHttp(bindIp: string, bindPort: number): void {
		// ensure the port looks reasonable
		if (bindPort < 1024 || bindPort > 65535) {
			bindPort = 8000
		}

		this.userconfig.updateBindIp(bindIp)
		this.services.https.updateBindIp(bindIp)
		this.internalModule.updateBindIp(bindIp, bindPort)
		this.usageStatistics.updateBindIp(bindIp)
		this.ui.server.rebindHttp(bindIp, bindPort)
	}
}

/**
 * Immutable facts about this Companion installation - where it lives, its identity and build.
 */
export interface AppInfo {
	/** The current config directory */
	configDir: string
	/** The directory where rotated log files are stored on disk. Only set when running under the launcher. */
	logsDir: string | undefined
	/** The base directory for storing installed modules */
	modulesDirs: Record<ModuleInstanceType, string>
	/** The builtin module directories */
	builtinModuleDirs: Record<ModuleInstanceType, string | null>
	/** The path to store generated udev rules */
	udevRulesDir: string
	machineId: string
	appVersion: string
	appBuild: string
	pkgInfo: PackageJson

	/** How the user chose to run this instance (cli flags / env / launcher settings) */
	options: AppOptions
}

/**
 * Launch-time configuration for this Companion instance, chosen via cli flags, env vars or the
 * launcher settings. Unlike the rest of AppInfo, these are user choices rather than facts about
 * the installation.
 */
export interface AppOptions {
	/** Whether to show version-related notifications in the header */
	notifications: boolean
	/** Whether running shell commands on this computer is allowed (e.g. the internal "run shell command" action) */
	enableShellCommandSupport: boolean
	/**
	 * Whether modules that are otherwise held back for safety may be loaded - e.g. importing custom
	 * modules from remote (non-loopback) clients. Local clients can always import.
	 */
	enableRestrictedModules: boolean
	/** Express "trust proxy" value, so the real client ip can be determined behind a reverse proxy */
	trustedProxies: string | undefined
	/**
	 * A fixed installation name chosen at launch. When set it overrides and locks the `installName`
	 * user-config value (the UI field becomes readonly and it survives db resets). Undefined = the
	 * name is managed normally via the user config.
	 */
	installNameOverride: string | undefined
}
