import { execSync } from 'node:child_process'
import dgram from 'node:dgram'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { initTRPC, type TRPCRouterCaller } from '@trpc/server'
import type { BuildOptions } from 'esbuild'
import { nanoid } from 'nanoid'
import supertest from 'supertest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import {
	isControlIdOfKind,
	ParseControlId,
	type BankControlId,
	type CustomActionControlId,
	type SomeControlId,
} from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import {
	EntityModelType,
	type ActionEntityModel,
	type EntityOwner,
	type RawStoreResult,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type { VariableValue } from '@companion-app/shared/Model/Variables.js'
import type { Registry } from '../../lib/Registry.js'
import type { AppRouter, TrpcContext } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

// The graphics controller reads this at module load, so it must be set before the Registry module
// graph is imported - which is why the app modules below are imported dynamically inside
// createTestApp rather than statically
process.env.DEBUG_DISABLE_RENDER_THREADING = '1'
// Bind the network services to ipv4 - tests connect via 127.0.0.1, and some sandboxed
// environments have no ipv6 at all (binding '::' fails with EAFNOSUPPORT)
process.env.DISABLE_IPV6 = '1'
// Keep to the app itself: don't show the devices discovered on the network (eg in the docs screenshots), nor
// announce the app to them
process.env.DISABLE_MDNS = '1'

// Explicit annotations - the inferred types are too large for declaration emit to serialize
type AppRouterCallerFactory = TRPCRouterCaller<AppRouter['_def']['_config']['$types'], AppRouter['_def']['record']>

// A local trpc instance is enough to build a caller for the real router - the middleware lives on
// the procedures themselves (this mirrors how the unit tests call trpc routers)
function createTrpcCallerFactory(trpcRouter: AppRouter): AppRouterCallerFactory {
	const t = initTRPC.context<TrpcContext>().create()
	return t.createCallerFactory(trpcRouter)
}

export type TestAppTrpcCaller = ReturnType<AppRouterCallerFactory>

export interface TestAppOptions {
	/**
	 * Config directory to boot from. Pass the `configDir` of a previous (closed) TestApp to test
	 * restart/persistence behaviour, or null for a fresh temporary directory
	 */
	configDir: string | null
	/**
	 * Directory of dev connection/surface modules to load (each direct child a module directory),
	 * or null for none. When set, the fixture also provisions the node runtimes and thread bundles
	 * needed to spawn real module child processes
	 */
	extraModulePath: string | null
}

/**
 * A real Companion application booted for integration tests: the full Registry on a temporary
 * config directory, with rendering in-process and no module child processes or usb/hotplug/mdns
 * side effects (disabled via seeded userconfig).
 *
 * Always `close()` the app when the test is done, so no timers or sockets leak between tests.
 */
export interface TestApp {
	readonly registry: Registry
	readonly configDir: string
	/** supertest agent driving the real express app (no listening socket needed) */
	readonly http: ReturnType<typeof supertest>
	/** The port the real http server is listening on (for tests that need a real browser/socket) */
	readonly httpPort: number

	/**
	 * Build an in-process caller for the real trpc router, to drive the app the way the webui does.
	 * Pass a ctx to share state between calls (e.g. `pendingImport` for imports); defaults to a fresh
	 * local-client mock context
	 */
	trpc(ctx?: TrpcContext): TestAppTrpcCaller

	/** Create a button control at a grid location, returning its controlId */
	createButton(location: ControlLocation): BankControlId
	/** Add an action from the internal connection to the first step's 'down' set of a button */
	addInternalAction(
		controlId: SomeControlId,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add a child action under a parent entity (e.g. into a logic_if group) in the first step's 'down' set */
	addInternalChildAction(
		controlId: SomeControlId,
		owner: EntityOwner,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add an action from the internal connection to the 'down' set of a specific step of a button */
	addInternalActionToStep(
		controlId: SomeControlId,
		stepId: string,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add an action from the internal connection to a custom action's action list, or a child group in it */
	addCustomActionAction(
		controlId: CustomActionControlId,
		owner: EntityOwner | null,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add a feedback from the internal connection to a child group in a custom action's action list (eg a condition) */
	addCustomActionChildFeedback(
		controlId: CustomActionControlId,
		owner: EntityOwner,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add a local variable from the internal connection (eg `user_value`, `expression_value`) to a control */
	addLocalVariable(
		controlId: SomeControlId,
		name: string,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add an action which runs a custom action, to the first step's 'down' set of a button, or to a custom action */
	addCustomActionCall(
		controlId: SomeControlId,
		customActionControlId: CustomActionControlId,
		options: Record<string, ExpressionOrValue<any>>,
		outputTargets: Record<string, RawStoreResult> | null
	): string
	/** Add an action from the internal connection to a trigger's action list */
	addTriggerAction(
		controlId: SomeControlId,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add a feedback from the internal connection to a button (or a trigger, where it becomes a condition) */
	addInternalFeedback(
		controlId: SomeControlId,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Add a child feedback under a parent entity (e.g. a logic_if condition) in the first step's 'down' set */
	addInternalChildFeedback(
		controlId: SomeControlId,
		owner: EntityOwner,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string
	/** Read the current cached value of a feedback entity on a control */
	getFeedbackValue(controlId: SomeControlId, entityId: string): any
	/** Press or release the button at a grid location */
	pressButton(location: ControlLocation, pressed: boolean): void
	/** Rotate the button at a grid location by `delta` steps (positive is right) */
	rotateButton(location: ControlLocation, delta: number): void
	/** Create a custom variable, throwing on failure */
	createCustomVariable(name: string, defaultValue: VariableValue | undefined): void
	/** Read the current value of a custom variable */
	getCustomVariableValue(name: string): VariableValue | undefined
	/** Set the current value of a custom variable, throwing on failure */
	setCustomVariableValue(name: string, value: VariableValue | undefined): void

	/** Shut the application down gracefully. The config directory is left in place for reuse */
	close(): Promise<void>
}

/**
 * The band to draw test service ports from. The os hands out ephemeral ports from 32768 upwards on
 * linux (and reserves blocks inside its own range on windows), and the application's own service
 * defaults all sit below this, so nothing else has a claim on a port from here
 */
const TEST_PORT_RANGE_START = 20_000
const TEST_PORT_RANGE_END = 32_000

/** The wildcard address the services bind - GLOBAL_BIND_ADDRESS with DISABLE_IPV6 set, as the
 * fixture always does. A port must be free on every interface, not just loopback, for the service
 * to be able to bind it */
const PROBE_BIND_ADDRESS = '0.0.0.0'

/**
 * Find a port that is free and bindable right now, for pointing one of the api services at.
 *
 * Asking the os for a port (binding to port 0) is not enough: the port it picks comes from the
 * ephemeral range, which it is free to hand straight back out once the probe closes - to another
 * parallel test file, or as the local port of any outgoing connection. A service pointed at such a
 * port can fail to bind it, or worse, a test asserting the service has shut down can find the port
 * still answering because something else now holds it. Ports below the ephemeral range are never
 * handed out by the os, so only another probe here can take one, and each candidate is verified
 * bindable before it is handed out.
 */
async function findFreePort(isPortFree: (port: number) => Promise<boolean>): Promise<number> {
	for (let attempt = 0; attempt < 100; attempt++) {
		const port = TEST_PORT_RANGE_START + Math.floor(Math.random() * (TEST_PORT_RANGE_END - TEST_PORT_RANGE_START))
		if (await isPortFree(port)) return port
	}
	throw new Error('Failed to find a free port')
}

/** Find a tcp port that is free and bindable right now */
export async function getFreeTcpPort(): Promise<number> {
	return findFreePort(
		async (port) =>
			new Promise<boolean>((resolve) => {
				const probe = net.createServer()
				probe.on('error', () => resolve(false))
				probe.listen(port, PROBE_BIND_ADDRESS, () => {
					probe.close(() => resolve(true))
				})
			})
	)
}

/** The udp equivalent of getFreeTcpPort */
export async function getFreeUdpPort(): Promise<number> {
	return findFreePort(
		async (port) =>
			new Promise<boolean>((resolve) => {
				const probe = dgram.createSocket('udp4')
				probe.on('error', () => resolve(false))
				probe.bind(port, PROBE_BIND_ADDRESS, () => {
					probe.close(() => resolve(true))
				})
			})
	)
}

/**
 * Provision what spawning real module child processes needs: node binaries at the paths the host
 * resolves runtimes from, and the bundled thread entrypoints that api-2.x modules run under (built
 * the same way `yarn dev` builds them).
 *
 * The real pinned runtimes are required - the host tailors how it spawns a child (such as the
 * permission model arguments) to the declared runtime, so substituting a different node binary
 * changes behaviour. They are downloaded via `yarn fetch-runtimes` (the same script `yarn dev` and
 * packaging run) when missing.
 */
export const prepareForModuleChildren = (() => {
	let prepared: Promise<void> | null = null
	return async (): Promise<void> => {
		prepared ??= (async () => {
			const repoRoot = path.join(import.meta.dirname, '../../..')

			const nodeVersions = JSON.parse(
				fs.readFileSync(path.join(repoRoot, 'assets/nodejs-versions.json'), 'utf8')
			) as Record<string, string>
			const runtimePaths = Object.entries(nodeVersions).map(([runtimeName, versionNumber]) => {
				const runtimeDir = path.join(
					repoRoot,
					'.cache/node-runtime',
					`${process.platform}-${process.arch}-${versionNumber}`
				)
				return {
					runtimeName,
					versionNumber,
					nodePath:
						process.platform === 'win32' ? path.join(runtimeDir, 'node.exe') : path.join(runtimeDir, 'bin/node'),
				}
			})

			if (runtimePaths.some((runtime) => !fs.existsSync(runtime.nodePath))) {
				execSync('yarn fetch-runtimes', { cwd: repoRoot, stdio: 'inherit' })
			}

			const missing = runtimePaths.filter((runtime) => !fs.existsSync(runtime.nodePath))
			if (missing.length > 0) {
				throw new Error(
					`Node.js runtimes ${missing.map((r) => `${r.runtimeName} (${r.versionNumber})`).join(', ')} are missing ` +
						`from .cache/node-runtime after running "yarn fetch-runtimes" - module child processes cannot be spawned`
				)
			}

			// Bundle the thread entrypoints exactly as `yarn dev` does (tools/build_dev_threads.mts),
			// but as a one-shot build instead of a watcher. The tools workspace has its own tsconfig,
			// so its config is imported opaquely rather than type-checked from this project
			const esbuild = await import('esbuild')
			const esbuildConfigPath = path.join(repoRoot, 'tools/companion-esbuild.mts')
			const { companionEsbuildBaseOptions, companionThreadEntryPoints } = (await import(esbuildConfigPath)) as {
				companionEsbuildBaseOptions: (opts: { packaged: boolean }) => BuildOptions
				companionThreadEntryPoints: { in: string; out: string; target: 'node22' | 'node26' }[]
			}
			const companionDir = path.join(repoRoot, 'companion')
			const outDir = path.join(companionDir, 'dist', 'threads')
			for (const target of new Set(companionThreadEntryPoints.map((e) => e.target))) {
				await esbuild.build({
					...companionEsbuildBaseOptions({ packaged: false }),
					absWorkingDir: companionDir,
					outdir: outDir,
					target,
					entryPoints: companionThreadEntryPoints
						.filter((e) => e.target === target)
						.map(({ in: input, out }) => ({ in: input, out })),
					plugins: [
						{
							name: 'externalize-node-modules',
							setup(build) {
								build.onResolve({ filter: /^[^./]/ }, (args) => {
									if (args.path === '@companion-app/shared' || args.path.startsWith('@companion-app/shared/'))
										return null
									return { path: args.path, external: true }
								})
							},
						},
					],
				})
			}
			process.env.COMPANION_DEV_THREAD_DIR = outDir
		})()
		await prepared
	}
})()

/**
 * Boot a real Companion application for an integration test
 */
export async function createTestApp(options: TestAppOptions): Promise<TestApp> {
	// The webui static-file server refuses to start without a build output directory. An empty
	// directory satisfies it (the directory is gitignored)
	fs.mkdirSync(path.join(import.meta.dirname, '../../../webui/build'), { recursive: true })

	if (options.extraModulePath) await prepareForModuleChildren()

	const isFreshConfigDir = options.configDir === null
	const configDir = options.configDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'companion-test-'))

	const modulesDir = path.join(configDir, 'modules')
	const surfaceModulesDir = path.join(configDir, 'surfaces')
	const builtinSurfaceModulesDir = path.join(configDir, 'builtin-surfaces')
	const udevRulesDir = path.join(configDir, 'udev-rules')
	fs.mkdirSync(builtinSurfaceModulesDir, { recursive: true })

	if (isFreshConfigDir) {
		// Seed the database before the Registry opens it, for two reasons: the userconfig overrides
		// below must be in place before the controllers read them at construction, and a pre-existing
		// database means the boot is not treated as a first run (which would register the builtin
		// surface module instances and try to start them as child processes)
		const { DataDatabase } = await import('../../lib/Data/Database.js')
		const { DataUserConfig } = await import('../../lib/Data/UserConfig.js')

		const seedDb = new DataDatabase(configDir, () => {})
		seedDb.defaultTableView.set('userconfig', {
			...structuredClone(DataUserConfig.Defaults),
			// Don't register a usb hotplug listener (a native handle that would outlive the test)
			usb_hotplug: false,
			// Don't report usage statistics
			detailed_data_collection: false,
			// Don't announce over mdns
			mdns_announcements_enabled: false,
			// Mark the setup wizard as already completed (WIZARD_CURRENT_VERSION in
			// webui/src/Wizard/Constants.ts), so it doesn't block the ui in browser tests
			setup_wizard: 50,
		})
		seedDb.close()
	}

	const { Registry } = await import('../../lib/Registry.js')
	const { createTrpcRouter } = await import('../../lib/UI/TRPC.js')

	const registry = new Registry(
		{
			configDir,
			logsDir: undefined,
			modulesDirs: {
				[ModuleInstanceType.Connection]: modulesDir,
				[ModuleInstanceType.Surface]: surfaceModulesDir,
			},
			builtinModuleDirs: {
				[ModuleInstanceType.Connection]: null,
				[ModuleInstanceType.Surface]: builtinSurfaceModulesDir,
			},
			udevRulesDir,
			machineId: 'test-machine-id',
			options: {
				notifications: false,
				enableShellCommandSupport: false,
				enableRestrictedModules: false,
				trustedProxies: undefined,
				installNameOverride: undefined,
			},
		},
		(restart) => {
			throw new Error(`Unexpected process exit requested by Registry (restart: ${restart})`)
		}
	)

	// Stub out the update check - ready() would otherwise fire a real request at the updates server
	registry.ui.update.startCycle = () => {}

	// The http port is bound for real, so randomise it to keep parallel test files from colliding.
	// Most tests should drive `http` (supertest against the express app) rather than this socket
	const randomPort = () => 20000 + Math.floor(Math.random() * 40000)
	await registry.ready(options.extraModulePath ?? '', '127.0.0.1', randomPort())

	// ready() does not await the listen call, so wait for the server before reading the bound port.
	// A random port is not guaranteed to be bindable (windows reserves blocks of this range and
	// denies them with EACCES, and another process can hold one), so retry with a fresh port
	const awaitListenOutcome = async (): Promise<number | null> =>
		new Promise<number | null>((resolve, reject) => {
			const server = registry.ui.server
			const cleanup = () => {
				server.off('listening', onListening)
				server.off('error', onError)
				clearTimeout(timeout)
			}
			const onListening = () => {
				cleanup()
				const address = server.address()
				if (address && typeof address === 'object') resolve(address.port)
				else reject(new Error('Failed to determine bound http port'))
			}
			const onError = (e: NodeJS.ErrnoException) => {
				cleanup()
				if (e.code === 'EACCES' || e.code === 'EADDRINUSE') resolve(null)
				else reject(e)
			}
			// The error can fire before these listeners attach (rebindHttp swallows it into a log), so
			// a quiet server that never reaches listening also counts as a failed attempt
			const timeout = setTimeout(() => {
				cleanup()
				resolve(null)
			}, 10_000)
			server.on('listening', onListening)
			server.on('error', onError)
			if (server.listening) onListening()
		})

	let httpPort: number | null = await awaitListenOutcome()
	for (let attempt = 0; httpPort === null && attempt < 10; attempt++) {
		registry.rebindHttp('127.0.0.1', randomPort())
		httpPort = await awaitListenOutcome()
	}
	if (httpPort === null) throw new Error('Failed to bind the http server to a free port')

	// Building a second router for in-process calls is safe - ready() already bound its own copy to
	// the websocket handler, and the router builders are side-effect free
	const trpcCallerFactory = createTrpcCallerFactory(createTrpcRouter(registry))

	const getEditableEntities = (controlId: SomeControlId) => {
		const control = registry.controls.getControl(controlId)
		if (!control) throw new Error(`Control "${controlId}" does not exist`)
		if (!control.supportsEntities || !control.entities.isEditable)
			throw new Error(`Control "${controlId}" does not support editing entities`)
		return control.entities
	}

	const addInternalEntity = (
		controlId: SomeControlId,
		listId: SomeSocketEntityLocation,
		owner: EntityOwner | null,
		entityType: EntityModelType,
		definitionId: string,
		options: Record<string, ExpressionOrValue<any>>
	): string => {
		const entities = getEditableEntities(controlId)

		const entityModel = registry.instance.definitions.createEntityItem(
			'internal',
			entityType,
			definitionId,
			ParseControlId(controlId)?.type ?? null,
			null
		)
		if (!entityModel) throw new Error(`Unknown internal ${entityType} definition "${definitionId}"`)
		Object.assign(entityModel.options, options)

		if (!entities.entityAdd(listId, owner, entityModel))
			throw new Error(`Failed to add ${entityType} to "${controlId}"`)

		return entityModel.id
	}

	const firstDownSet = (controlId: SomeControlId): SomeSocketEntityLocation => {
		// Only the button pool has steps, which the EditableEntityListPool interface doesn't expose
		const entities = getEditableEntities(controlId) as unknown as { getStepIds?: () => string[] }
		if (typeof entities.getStepIds !== 'function') throw new Error(`Control "${controlId}" does not have steps`)
		return { stepId: entities.getStepIds()[0], setId: 'down' }
	}

	return {
		registry,
		configDir,
		http: supertest(registry.ui.express.app),
		httpPort,

		trpc(ctx?: TrpcContext) {
			return trpcCallerFactory(ctx ?? createMockTrpcContext())
		},

		createButton(location) {
			const controlId = registry.controls.createButtonControl(location, 'button-layered')
			if (!controlId)
				throw new Error(`Failed to create button at ${location.pageNumber}/${location.row}/${location.column}`)
			return controlId
		},

		addInternalAction(controlId, definitionId, options) {
			return addInternalEntity(controlId, firstDownSet(controlId), null, EntityModelType.Action, definitionId, options)
		},

		addInternalChildAction(controlId, owner, definitionId, options) {
			return addInternalEntity(controlId, firstDownSet(controlId), owner, EntityModelType.Action, definitionId, options)
		},

		addInternalActionToStep(controlId, stepId, definitionId, options) {
			return addInternalEntity(
				controlId,
				{ stepId, setId: 'down' },
				null,
				EntityModelType.Action,
				definitionId,
				options
			)
		},

		addCustomActionAction(controlId, owner, definitionId, options) {
			return addInternalEntity(controlId, 'custom_action_actions', owner, EntityModelType.Action, definitionId, options)
		},

		addCustomActionChildFeedback(controlId, owner, definitionId, options) {
			return addInternalEntity(
				controlId,
				'custom_action_actions',
				owner,
				EntityModelType.Feedback,
				definitionId,
				options
			)
		},

		addLocalVariable(controlId, name, definitionId, options) {
			const id = addInternalEntity(controlId, 'local-variables', null, EntityModelType.Feedback, definitionId, options)
			if (!getEditableEntities(controlId).entitySetVariableName('local-variables', id, name))
				throw new Error(`Failed to name local variable "${name}" on "${controlId}"`)
			return id
		},

		addCustomActionCall(controlId, customActionControlId, options, outputTargets) {
			const parsedId = ParseControlId(customActionControlId)
			if (parsedId?.type !== 'custom-action') throw new Error(`"${customActionControlId}" is not a custom action`)

			const entityModel: ActionEntityModel = {
				type: EntityModelType.Action,
				id: nanoid(),
				connectionId: CUSTOM_CONNECTION_ID,
				definitionId: parsedId.customActionId,
				options,
				upgradeIndex: undefined,
				outputTargets: outputTargets ?? undefined,
			}
			const listId = isControlIdOfKind(controlId, 'custom-action') ? 'custom_action_actions' : firstDownSet(controlId)
			if (!getEditableEntities(controlId).entityAdd(listId, null, entityModel))
				throw new Error(`Failed to add custom action call to "${controlId}"`)

			return entityModel.id
		},

		addTriggerAction(controlId, definitionId, options) {
			return addInternalEntity(controlId, 'trigger_actions', null, EntityModelType.Action, definitionId, options)
		},

		addInternalFeedback(controlId, definitionId, options) {
			return addInternalEntity(controlId, 'feedbacks', null, EntityModelType.Feedback, definitionId, options)
		},

		addInternalChildFeedback(controlId, owner, definitionId, options) {
			return addInternalEntity(
				controlId,
				firstDownSet(controlId),
				owner,
				EntityModelType.Feedback,
				definitionId,
				options
			)
		},

		getFeedbackValue(controlId, entityId) {
			const entities = getEditableEntities(controlId)
			const entity = entities.findEntityById(entityId)
			if (!entity) throw new Error(`Entity "${entityId}" does not exist on "${controlId}"`)
			return entity.feedbackValue
		},

		pressButton(location, pressed) {
			const controlId = registry.page.store.getControlIdAt(location)
			if (!controlId) throw new Error(`No control at ${location.pageNumber}/${location.row}/${location.column}`)
			registry.controls.pressControl(controlId, pressed, { surfaceId: 'test-surface', pressEvents: null })
		},

		rotateButton(location, delta) {
			const controlId = registry.page.store.getControlIdAt(location)
			if (!controlId) throw new Error(`No control at ${location.pageNumber}/${location.row}/${location.column}`)
			registry.controls.rotateControl(controlId, delta, 'test-surface')
		},

		createCustomVariable(name, defaultValue) {
			const failureReason = registry.variables.custom.createVariable(name, defaultValue)
			if (failureReason) throw new Error(failureReason)
		},

		getCustomVariableValue(name) {
			return registry.variables.custom.getValue(name)
		},

		setCustomVariableValue(name, value) {
			const failureReason = registry.variables.custom.setValue(name, value)
			if (failureReason) throw new Error(failureReason)
		},

		async close() {
			await registry.close()
		},
	}
}
