import EventEmitter from 'node:events'
import semver from 'semver'
import z from 'zod'
import { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import type {
	ModuleStoreListCacheEntry,
	ModuleStoreListCacheStore,
	ModuleStoreModuleInfoStore,
	ModuleStoreModuleInfoVersion,
} from '@companion-app/shared/Model/ModulesStore.js'
import {
	isSomeModuleApiVersionCompatible,
	MODULE_BASE_VERSIONS,
	SURFACE_BASE_VERSION,
} from '@companion-app/shared/ModuleApiVersionCheck.js'
import { createClient, createConfig, type Client } from '@companion-app/shared/OpenApi/ModuleStore/client/index.js'
import {
	getCompanionModules,
	getCompanionModuleVersions,
	type CompanionModuleInfo,
} from '@companion-app/shared/OpenApi/ModuleStore/index.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { Complete } from '@companion-module/base'
import type { DataCache, DataCacheDefaultTable } from '../Data/Cache.js'
import type { DataStoreTableView } from '../Data/Tables/TableView.js'
import LogController from '../Log/Controller.js'
import type { AppInfo } from '../Registry.js'
import { throwTransportErrors } from '../Resources/OpenApiClient.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { generateModuleName } from './ModuleName.js'

/** Bump when the shape of the cached store list entries changes */
const STORE_LIST_FORMAT_VERSION = 3

const baseUrl = process.env.STAGING_MODULE_API
	? 'https://developer-staging.bitfocus.io/api'
	: 'https://developer.bitfocus.io/api'

const CacheStoreListKey = 'module_store_list' as const
const CacheStoreModuleTable = 'module_store2' // TODO - purge old table

const SUBSCRIBE_REFRESH_INTERVAL = 1000 * 60 * 60 * 6 // Update when a user subscribes to the data, if older than 6 hours
const LATEST_MODULE_INFO_CACHE_DURATION = 1000 * 60 * 60 * 6 // Cache the latest module info for 6 hours

export type ModuleStoreServiceEvents = {
	storeListUpdated: [data: ModuleStoreListCacheStore]
	refreshProgress: [
		moduleInfo: { moduleType: ModuleInstanceType; moduleId: string } | null,
		percent: number,
		failed: boolean,
	]
	[id: `update:${ModuleInstanceType}:${string}`]: [data: ModuleStoreModuleInfoStore | null]
}

export class ModuleStoreService extends EventEmitter<ModuleStoreServiceEvents> {
	readonly #logger = LogController.createLogger('Instance/ModuleStoreService')

	readonly #cacheStore: DataStoreTableView<DataCacheDefaultTable>
	readonly #cacheTable: DataStoreTableView<Record<string, ModuleStoreModuleInfoStore>>

	readonly #openApiClient: Client

	/**
	 */
	#listStore: ModuleStoreListCacheStore

	#infoStore = new Map<`${ModuleInstanceType}:${string}`, ModuleStoreModuleInfoStore>()

	constructor(appInfo: AppInfo, cacheStore: DataCache) {
		super()
		this.setMaxListeners(0)

		this.#cacheStore = cacheStore.defaultTableView
		this.#cacheTable = cacheStore.getTableView(CacheStoreModuleTable)

		this.#listStore = this.#cacheStore.getOrDefault(CacheStoreListKey, {
			lastUpdated: 0,
			lastUpdateAttempt: 0,
			updateWarning: null,
			formatVersion: STORE_LIST_FORMAT_VERSION,

			connectionModuleApiVersion: null,
			connectionModules: null,

			surfaceModuleApiVersion: null,
			surfaceModules: null,
		} satisfies ModuleStoreListCacheStore)

		// Entries cached in an older shape can't be used; drop them until the refresh below replaces them
		if (this.#listStore.formatVersion !== STORE_LIST_FORMAT_VERSION) {
			this.#listStore = {
				...this.#listStore,
				lastUpdated: 0,
				formatVersion: STORE_LIST_FORMAT_VERSION,
				connectionModules: null,
				surfaceModules: null,
			}
		}

		this.#infoStore = new Map<any, ModuleStoreModuleInfoStore>(Object.entries(this.#cacheTable.all()))

		this.#openApiClient = createClient(
			createConfig({
				baseUrl,
				headers: {
					'User-Agent': `Companion ${appInfo.appVersion}`,
					'Companion-App-Build': appInfo.appBuild,
					'Companion-App-Version': appInfo.appVersion,
					'Companion-Machine-Id': appInfo.machineId,
				},
			})
		)
		this.#openApiClient.interceptors.error.use(throwTransportErrors)

		// If this is the first time we're running, refresh the store data now
		if (
			this.#listStore.lastUpdated === 0 ||
			this.#listStore.connectionModuleApiVersion !== JSON.stringify(MODULE_BASE_VERSIONS) ||
			this.#listStore.surfaceModuleApiVersion !== SURFACE_BASE_VERSION
		) {
			setImmediate(() => this.refreshStoreListData())
		}
		// TODO - setup some better interval stuff, so that we can notify the user of updates they can install
	}

	#getCacheEntryForModule(moduleType: ModuleInstanceType, moduleId: string): ModuleStoreModuleInfoStore | null {
		// return this.#cacheStore.getTableKey(CacheStoreModuleTable, moduleId) ?? null
		return this.#infoStore.get(`${moduleType}:${moduleId}`) ?? null
	}

	createTrpcRouter() {
		const self = this
		const selfEmitter: EventEmitter<ModuleStoreServiceEvents> = this

		return router({
			watchList: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEmitter, 'storeListUpdated', signal)

				yield self.#listStore // initial value

				// Check if the data is stale enough to refresh
				if (self.#listStore.lastUpdated < Date.now() - SUBSCRIBE_REFRESH_INTERVAL) {
					self.refreshStoreListData()
				}

				for await (const [change] of changes) {
					yield change
				}
			}),

			watchRefreshProgress: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEmitter, 'refreshProgress', signal)

				for await (const change of changes) {
					yield { moduleInfo: change[0], percent: change[1], failed: change[2] }
				}
			}),

			watchModuleInfo: publicProcedure
				.input(
					z.object({
						moduleType: z.enum(ModuleInstanceType),
						moduleId: z.string(),
					})
				)
				.subscription(async function* ({ signal, input }) {
					const changes = toIterable(selfEmitter, `update:${input.moduleType}:${input.moduleId}`, signal)

					const data = self.#getCacheEntryForModule(input.moduleType, input.moduleId)

					// Check if the data is stale enough to refresh
					if (!data || data.lastUpdated < Date.now() - SUBSCRIBE_REFRESH_INTERVAL) {
						self.#refreshStoreInfoData(input.moduleType, input.moduleId).catch((e: unknown) => {
							self.#logger.error(`Failed to refresh store info for module "${input.moduleId}": ${stringifyError(e)}`)
						})
					}

					yield data // initial value

					for await (const [change] of changes) {
						yield change
					}
				}),

			refreshList: publicProcedure.mutation(() => {
				this.refreshStoreListData()
			}),

			refreshModuleInfo: publicProcedure
				.input(
					z.object({
						moduleType: z.enum(ModuleInstanceType),
						moduleId: z.string(),
					})
				)
				.mutation(async ({ input }) => {
					this.triggerRefreshStoreInfoData(input.moduleType, input.moduleId)
				}),
		})
	}

	getCachedStoreList(moduleType: ModuleInstanceType): Record<string, ModuleStoreListCacheEntry> {
		switch (moduleType) {
			case ModuleInstanceType.Connection:
				return this.#listStore.connectionModules ?? {}
			case ModuleInstanceType.Surface:
				return this.#listStore.surfaceModules ?? {}
			default:
				assertNever(moduleType)
				return {}
		}
	}

	getCachedModuleVersionInfo(
		moduleType: ModuleInstanceType,
		moduleId: string,
		versionId: string
	): ModuleStoreModuleInfoVersion | null {
		const moduleInfo = this.#getCacheEntryForModule(moduleType, moduleId)

		if (!moduleInfo) return null

		return moduleInfo.versions.find((v) => v.id === versionId) ?? null
	}

	async fetchModuleVersionInfo(
		moduleType: ModuleInstanceType,
		moduleId: string,
		versionId: string | null,
		onlyCompatible: boolean
	): Promise<ModuleStoreModuleInfoVersion | null> {
		// Use the cached module info
		let moduleInfo = this.#getCacheEntryForModule(moduleType, moduleId)
		if (!moduleInfo || moduleInfo.lastUpdated < Date.now() - LATEST_MODULE_INFO_CACHE_DURATION) {
			// Assume nothing is cached, as there may be no versions
			moduleInfo = await this.#refreshStoreInfoData(moduleType, moduleId)
			if (!moduleInfo) return null
		}

		if (versionId) {
			return moduleInfo.versions.find((v) => v.id === versionId) ?? null
		} else {
			return getLatestModuleVersionInfo(moduleInfo.moduleType, moduleInfo.versions, onlyCompatible)
		}
	}

	#isRefreshingStoreData = false
	refreshStoreListData(): void {
		if (this.#isRefreshingStoreData) {
			this.#logger.debug(`Skipping refreshing store module list, already in progress`)
			return
		}
		this.#isRefreshingStoreData = true

		this.#logger.debug(`Refreshing store module list`)

		let listRefreshFailed = false
		Promise.resolve()
			.then(async () => {
				let progress = 0
				this.emit('refreshProgress', null, progress, false)

				const increment = 0.25

				const [connectionResult, surfaceResult] = await Promise.all([
					getCompanionModules({
						client: this.#openApiClient,
						path: {
							moduleType: 'connection',
						},
						query: {
							'module-api-version': MODULE_BASE_VERSIONS,
						},
					}).then((res) => {
						progress += increment
						return res
					}),
					getCompanionModules({
						client: this.#openApiClient,
						path: {
							moduleType: 'surface',
						},
						query: {
							'module-api-version': [SURFACE_BASE_VERSION],
						},
					}).then((res) => {
						progress += increment
						return res
					}),
				])

				this.emit('refreshProgress', null, 0.5, false)

				if (!connectionResult.data)
					throw new Error(`Failed to fetch module list: ${JSON.stringify(connectionResult.error)}`)
				if (!surfaceResult.data) throw new Error(`Failed to fetch module list: ${JSON.stringify(surfaceResult.error)}`)

				this.#listStore = {
					lastUpdated: Date.now(),
					lastUpdateAttempt: Date.now(),
					updateWarning: null,
					formatVersion: STORE_LIST_FORMAT_VERSION,

					connectionModuleApiVersion: JSON.stringify(MODULE_BASE_VERSIONS),
					connectionModules: Object.fromEntries(
						connectionResult.data.modules.map((data) => [data.id, transformApiModuleToCache(data)])
					),

					surfaceModuleApiVersion: SURFACE_BASE_VERSION,
					surfaceModules: Object.fromEntries(
						surfaceResult.data.modules.map((data) => [data.id, transformApiModuleToCache(data)])
					),
				}
			})
			.catch((e: unknown) => {
				// This could be on an always offline system

				this.#logger.warn(`Refreshing store module list failed: ${stringifyError(e)}`)

				this.#listStore.lastUpdateAttempt = Date.now()
				this.#listStore.updateWarning = 'Failed to update the module list from the store'
				listRefreshFailed = true
			})
			.finally(() => {
				this.#cacheStore.set(CacheStoreListKey, this.#listStore)

				this.#isRefreshingStoreData = false

				// Update clients
				this.emit('storeListUpdated', this.#listStore)
				this.emit('refreshProgress', null, 1, listRefreshFailed)

				this.#logger.debug(`Done refreshing store module list`)
			})
	}

	readonly #isRefreshingStoreInfo = new Map<string, Promise<ModuleStoreModuleInfoStore | null>>()
	async #refreshStoreInfoData(
		moduleType: ModuleInstanceType,
		moduleId: string
	): Promise<ModuleStoreModuleInfoStore | null> {
		const inProgress = this.#isRefreshingStoreInfo.get(moduleId)
		if (inProgress) {
			this.#logger.debug(`Skipping refreshing store info for module "${moduleId}", already in progress`)
			return inProgress
		}

		// Create a new promise and store it, so that concurrent calls can wait for the same promise
		const { promise: completePromise, resolve } = Promise.withResolvers<ModuleStoreModuleInfoStore | null>()
		this.#isRefreshingStoreInfo.set(moduleId, completePromise)

		this.#logger.debug(`Refreshing store info for module "${moduleId}"`)

		let moduleData: ModuleStoreModuleInfoStore
		let refreshFailed = false
		try {
			this.emit('refreshProgress', { moduleType, moduleId }, 0, false)

			const { data, error, response } = await getCompanionModuleVersions({
				client: this.#openApiClient,
				path: {
					moduleType: moduleType,
					moduleName: moduleId,
				},
			})
			this.emit('refreshProgress', { moduleType, moduleId }, 0.5, false)

			if (response?.status === 404) {
				// If the store returns 404, then don't throw an error, this is normal
				moduleData = {
					id: moduleId,
					moduleType,
					lastUpdated: Date.now(),
					lastUpdateAttempt: Date.now(),
					updateWarning: null,

					versions: [],
				}
			} else {
				if (error) throw new Error(`Failed to fetch module info: ${error?.error ?? JSON.stringify(error)}`)

				moduleData = {
					id: moduleId,
					moduleType,
					lastUpdated: Date.now(),
					lastUpdateAttempt: Date.now(),
					updateWarning: null,

					versions: data.versions.map(
						(data) =>
							({
								id: data.id.startsWith('v') ? data.id.slice(1) : data.id,
								releaseChannel: data.isPrerelease ? 'beta' : 'stable',
								releasedAt: data.releasedAt,

								tarUrl: data.tarUrl ?? null,
								tarSha: data.tarSha ?? null,

								deprecationReason: data.deprecationReason ?? null,

								apiVersion: data.apiVersion,

								helpUrl: data.helpUrl ?? null,
							}) satisfies Complete<ModuleStoreModuleInfoVersion>
					),
				}
			}
		} catch (e) {
			// This could be on an always offline system

			this.#logger.warn(`Refreshing store info for module "${moduleId}" failed: ${stringifyError(e)}`)

			moduleData = this.#infoStore.get(`${moduleType}:${moduleId}`) ?? {
				id: moduleId,
				moduleType,
				lastUpdated: 0,
				lastUpdateAttempt: Date.now(),
				updateWarning: null,

				versions: [],
			}

			moduleData.lastUpdateAttempt = Date.now()
			moduleData.updateWarning = 'Failed to update the module version list from the store'
			refreshFailed = true
		}

		// Store value and update the cache on disk
		this.#infoStore.set(`${moduleType}:${moduleId}`, moduleData)
		this.#cacheTable.set(moduleId, moduleData)

		this.#isRefreshingStoreInfo.delete(moduleId)

		// Update clients
		this.emit(`update:${moduleType}:${moduleId}`, moduleData)
		this.emit('refreshProgress', { moduleType, moduleId }, 1, refreshFailed)

		this.#logger.debug(`Done refreshing store info for module "${moduleId}"`)

		// Inform other listeners
		setImmediate(() => resolve(moduleData))

		return moduleData
	}

	triggerRefreshStoreInfoData(moduleType: ModuleInstanceType, moduleId: string): void {
		this.#refreshStoreInfoData(moduleType, moduleId).catch((e: unknown) => {
			this.#logger.error(`Failed to refresh store info for module "${moduleType}-${moduleId}": ${stringifyError(e)}`)
		})
	}
}

function getLatestModuleVersionInfo(
	moduleType: ModuleInstanceType,
	versions: ModuleStoreModuleInfoVersion[],
	onlyCompatible: boolean
): ModuleStoreModuleInfoVersion | null {
	return versions.reduce<ModuleStoreModuleInfoVersion | null>((latest, version) => {
		if (!version.tarUrl) return latest
		if (version.deprecationReason) return latest
		if (onlyCompatible && !isSomeModuleApiVersionCompatible(moduleType, version.apiVersion)) return latest
		if (!latest) return version
		if (semver.gt(version.id, latest.id)) return version
		return latest
	}, null)
}

function transformApiModuleToCache(data: CompanionModuleInfo): Complete<ModuleStoreListCacheEntry> {
	// Match what the on disk scanner generates
	return {
		id: data.id,
		name: data.name,
		hasCustomName: data.name !== generateModuleName(data.manufacturer || null, data.products),
		shortname: data.shortname,
		manufacturer: data.manufacturer || null,
		products: data.products,
		keywords: data.keywords,

		storeUrl: data.storeUrl,
		githubUrl: data.githubUrl ?? null,
		helpUrl: data.latestHelpUrl ?? data.prereleaseHelpUrl ?? null,

		legacyIds: data.legacyIds ?? [],
		deprecationReason: data.deprecationReason ?? null,
	}
}
