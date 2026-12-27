import crypto from 'node:crypto'
import path from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import fs from 'fs-extra'
import semver from 'semver'
import * as tarfs from 'tar-fs'
import * as ts from 'tar-stream'
import z from 'zod'
import { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import type { SomeModuleManifest } from '@companion-app/shared/Model/ModuleManifest.js'
import type { ModuleStoreModuleInfoVersion } from '@companion-app/shared/Model/ModulesStore.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import LogController from '../Log/Controller.js'
import type { AppInfo } from '../Registry.js'
import { MultipartUploader } from '../Resources/MultipartUploader.js'
import { UserError } from '../Resources/UserError.js'
import { describeHowToEnableDangerousFeature } from '../Resources/Util.js'
import { publicProcedure, router, type TrpcContext } from '../UI/TRPC.js'
import type { InstanceConfigStore } from './ConfigStore.js'
import {
	MAX_DECOMPRESSED_MODULE_BUNDLE_TAR_SIZE,
	MAX_DECOMPRESSED_MODULE_TAR_SIZE,
	MAX_MODULE_BUNDLE_TAR_SIZE,
	MAX_MODULE_TAR_SIZE,
} from './Constants.js'
import type { InstanceModules } from './Modules.js'
import type { ModuleStoreService } from './ModuleStore.js'

const gunzipP = promisify(zlib.gunzip)

/**
 * This class manages the installed modules for an instance
 * It handles installing and uninstalling modules
 */
export class InstanceInstalledModulesManager {
	readonly #logger = LogController.createLogger('Instance/UserModulesManager')

	readonly #appInfo: AppInfo

	/**
	 * The modules manager. To be notified when a module is installed or uninstalled
	 */
	readonly #modulesManager: InstanceModules

	/**
	 * The store service. To get information about modules when installing from the store
	 */
	readonly #modulesStore: ModuleStoreService

	/**
	 * The config store of the instances
	 */
	readonly #configStore: InstanceConfigStore

	readonly #multipartUploader = new MultipartUploader(
		'Instance/UserModulesManager',
		MAX_MODULE_BUNDLE_TAR_SIZE,
		async (_name, data, _userData, updateProgress, ctx) => {
			if (!this.#isCustomModuleImportAllowed(ctx)) {
				this.#logger.warn(`Rejected module bundle import from remote client ${ctx.clientIp ?? 'unknown'}`)
				throw new UserError(
					'forbidden',
					'Importing custom modules is only allowed from the local machine. ' +
						describeHowToEnableDangerousFeature('--enable-restricted-modules', 'COMPANION_ENABLE_RESTRICTED_MODULES')
				)
			}

			const decompressedData = await gunzipP(data, {
				maxOutputLength: MAX_DECOMPRESSED_MODULE_BUNDLE_TAR_SIZE,
			}).catch((e: unknown) => {
				// eg 'incorrect header check', when the file isn't a module bundle
				this.#logger.warn(`Failed to decompress module bundle: ${stringifyError(e)}`)
				return null
			})
			if (!decompressedData) {
				throw new UserError('bad_request', 'Failed to decompress the file. Is it a module bundle?')
			}

			const moduleInfos = await listModuleDirsInTar(decompressedData)
			this.#logger.info(`Module bundle contains ${moduleInfos.length} modules`)
			if (moduleInfos.length === 0) {
				this.#logger.warn(`No modules found in bundle`)
				throw new UserError('bad_request', 'No modules found in bundle')
			}

			let completed = 0
			for (const moduleInfo of moduleInfos) {
				try {
					const moduleDir = path.join(
						this.#getModulesDirForType(moduleInfo.manifestJson.type),
						`${moduleInfo.manifestJson.id}-${moduleInfo.manifestJson.version}`
					)
					if (!fs.existsSync(moduleDir)) {
						await this.#installModuleFromTarBuffer(
							moduleDir,
							moduleInfo.manifestJson,
							decompressedData,
							moduleInfo.subDir
						)
					}
				} catch (e) {
					this.#logger.warn(`Failed to install module from bundle`, e)
				}

				completed++

				updateProgress(completed / moduleInfos.length)

				if (completed % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 10)) // Ensure cpu time is given to other tasks
			}

			return true
		},
		z.null()
	)

	constructor(
		appInfo: AppInfo,
		modulesManager: InstanceModules,
		modulesStore: ModuleStoreService,
		configStore: InstanceConfigStore
	) {
		this.#appInfo = appInfo
		this.#modulesManager = modulesManager
		this.#modulesStore = modulesStore
		this.#configStore = configStore
	}

	/**
	 * Whether the given client is allowed to import a custom module.
	 * Local (loopback) clients are always allowed; remote clients are only allowed when the
	 * "restricted modules" dangerous feature is enabled.
	 *
	 * Note: store module installs are intentionally NOT gated here - they are checksum-verified
	 * published code and assumed to be safe
	 */
	#isCustomModuleImportAllowed(ctx: TrpcContext): boolean {
		return this.#appInfo.options.enableRestrictedModules || ctx.isLocalClient()
	}

	/**
	 * Initialise the user modules manager
	 */
	async init(): Promise<void> {
		await fs.mkdirp(this.#appInfo.modulesDirs.connection)
		await fs.writeFile(
			path.join(this.#appInfo.modulesDirs.connection, 'README'),
			'This directory contains installed modules\r\nDo not modify unless you know what you are doing\n'
		)

		await fs.mkdirp(this.#appInfo.modulesDirs.surface)
		await fs.writeFile(
			path.join(this.#appInfo.modulesDirs.surface, 'README'),
			'This directory contains installed modules\r\nDo not modify unless you know what you are doing\n'
		)
	}

	#getModulesDirForType(moduleType: SomeModuleManifest['type'] | ModuleInstanceType): string {
		switch (moduleType) {
			case ModuleInstanceType.Connection:
			case 'connection':
			case undefined:
				return this.#appInfo.modulesDirs.connection
			case ModuleInstanceType.Surface:
			case 'surface':
				return this.#appInfo.modulesDirs.surface
			default:
				assertNever(moduleType)
				throw new Error(`Unknown module type ${moduleType}`)
		}
	}

	#modulesBeingInstalled = new Set<string>()
	ensureModuleIsInstalled(moduleType: ModuleInstanceType, moduleId: string, versionId: string | null): void {
		this.#logger.debug(`Ensuring module "${moduleId}" is installed`)

		if (this.#modulesManager.getModuleManifest(moduleType, moduleId, versionId)) {
			this.#logger.silly(`Module "${moduleId}" is already installed`)
			return
		}

		// These come from the developer modules folder or ship with Companion, so the store never has them
		if (versionId === 'dev' || versionId === 'builtin') {
			this.#logger.warn(`Module "${moduleId}" v${versionId} is not loaded, and can't be installed from the store`)
			return
		}

		// Future: track as pending install in the db, and write some retry logic

		const installingModuleId = `${moduleType}-${moduleId}-${versionId ?? 'latest'}`
		if (this.#modulesBeingInstalled.has(installingModuleId)) {
			this.#logger.info(`Module "${moduleId}" v${versionId ?? 'latest'} is already being installed`)
			return
		}
		this.#modulesBeingInstalled.add(installingModuleId)

		this.#logger.info(`Queuing install of ${moduleType} module "${moduleId}" v${versionId ?? 'latest'}`)

		this.#modulesStore
			.fetchModuleVersionInfo(moduleType, moduleId, versionId, true)
			.then(async (versionInfo) => {
				if (!versionInfo) {
					this.#logger.warn(`Module "${moduleId}" v${versionId ?? 'latest'} does not exist in the store`)
					return
				}

				await this.#installModuleVersionFromStore(moduleType, moduleId, versionInfo)

				if (!versionId) {
					const changedInstanceIds: string[] = []
					for (const instanceIds of this.#configStore.getAllInstanceIdsOfType(moduleType)) {
						const config = this.#configStore.getConfigOfTypeForId(instanceIds, moduleType)
						if (!config) continue

						if (config.moduleId !== moduleId) continue
						if (config.moduleVersionId !== null) continue

						config.moduleVersionId = versionInfo.id
						changedInstanceIds.push(instanceIds)
					}

					// Save the changes
					this.#configStore.commitChanges(changedInstanceIds, true)
				}
			})
			.catch((e: unknown) => {
				this.#logger.error(`Failed to install module "${moduleId}" v${versionId ?? 'latest'}`, e)
			})
			.finally(() => {
				// Mark as no longer being installed
				this.#modulesBeingInstalled.delete(installingModuleId)
			})
	}

	createTrpcRouter() {
		return router({
			bundleUpload: this.#multipartUploader.createTrpcRouter(),

			installAllMissing: publicProcedure
				.input(
					z.object({
						moduleType: z.enum(ModuleInstanceType).nullable(),
					})
				)
				.mutation(async ({ input }) => {
					this.#logger.debug('modules:install-all-missing')

					for (const connectionId of this.#configStore.getAllInstanceIdsOfType(input.moduleType)) {
						const config = this.#configStore.getConfigOfTypeForId(connectionId, input.moduleType)
						if (!config) continue

						this.ensureModuleIsInstalled(config.moduleInstanceType, config.moduleId, config.moduleVersionId)
					}
				}),

			installModuleTar: publicProcedure
				.input(
					z.object({
						tarBuffer: z.string(),
					})
				)
				.mutation(async ({ input, ctx }) => {
					// this.#logger.debug('modules:install-module-tar', data)

					if (!this.#isCustomModuleImportAllowed(ctx)) {
						this.#logger.warn(`Rejected custom module import from remote client ${ctx.clientIp ?? 'unknown'}`)
						throw new UserError(
							'forbidden',
							'Importing custom modules is only allowed from the local machine. ' +
								describeHowToEnableDangerousFeature(
									'--enable-restricted-modules',
									'COMPANION_ENABLE_RESTRICTED_MODULES'
								)
						)
					}

					const tarBuffer = Buffer.from(input.tarBuffer, 'base64')

					const decompressedData = await gunzipP(tarBuffer, {
						maxOutputLength: MAX_DECOMPRESSED_MODULE_TAR_SIZE,
					}).catch((e: unknown) => {
						// eg 'incorrect header check', when the file isn't a module
						this.#logger.warn(`Failed to decompress module data: ${stringifyError(e)}`)
						return null
					})
					if (!decompressedData) {
						throw new UserError('bad_request', 'Failed to decompress the file. Is it a module?')
					}

					const manifestJson = await extractManifestFromTar(decompressedData).catch((e: unknown) => {
						this.#logger.error(`Failed to extract manifest from module`, e)
					})
					if (!manifestJson) {
						this.#logger.warn(`Failed to find manifest in module archive`)
						throw new UserError('bad_request', "Doesn't look like a valid module, missing manifest")
					}

					if (!semver.parse(manifestJson.version, { loose: true })) {
						this.#logger.warn(`Invalid version "${manifestJson.version}" in module manifest`)
						throw new UserError('bad_request', `Invalid module version: ${manifestJson.version}`)
					}

					const moduleDir = path.join(
						this.#getModulesDirForType(manifestJson.type),
						`${manifestJson.id}-${manifestJson.version}`
					)
					if (fs.existsSync(moduleDir)) {
						this.#logger.warn(`Module ${manifestJson.id} v${manifestJson.version} already exists on disk`)
						throw new UserError('conflict', `Module ${manifestJson.id} v${manifestJson.version} already exists`)
					}

					await this.#installModuleFromTarBuffer(moduleDir, manifestJson, decompressedData, null)
				}),

			installStoreModule: publicProcedure
				.input(
					z.object({
						moduleType: z.enum(ModuleInstanceType),
						moduleId: z.string(),
						versionId: z.string(),
					})
				)
				.mutation(async ({ input }) => {
					this.#logger.info(`Installing ${input.moduleId} v${input.versionId} from store`)

					const versionInfo = this.#modulesStore.getCachedModuleVersionInfo(
						input.moduleType,
						input.moduleId,
						input.versionId
					)
					if (!versionInfo) {
						this.#logger.warn(`Unable to install ${input.moduleId} v${input.versionId}, it is not known in the store`)
						throw new UserError('not_found', `Module ${input.moduleId} v${input.versionId} not found`)
					}

					await this.#installModuleVersionFromStore(input.moduleType, input.moduleId, versionInfo)
				}),

			uninstallModule: publicProcedure
				.input(
					z.object({
						moduleType: z.enum(ModuleInstanceType),
						moduleId: z.string(),
						versionId: z.string(),
					})
				)
				.mutation(async ({ input }) => {
					await this.#uninstallModule(input.moduleType, input.moduleId, input.versionId)
				}),
		})
	}

	async #installModuleVersionFromStore(
		moduleType: ModuleInstanceType,
		moduleId: string,
		versionInfo: ModuleStoreModuleInfoVersion
	): Promise<void> {
		const moduleVersion = versionInfo.id

		// The store should never offer these, so they are reported as bugs
		if (!semver.parse(moduleVersion, { loose: true })) {
			throw new Error(`Invalid module version from store: ${moduleVersion}`)
		}

		const moduleDir = path.join(this.#getModulesDirForType(moduleType), `${moduleId}-${moduleVersion}`)
		if (fs.existsSync(moduleDir)) {
			this.#logger.warn(`Module ${moduleId} v${moduleVersion} already exists on disk`)
			throw new UserError('conflict', `Module ${moduleId} v${moduleVersion} already exists`)
		}

		if (!versionInfo.tarUrl) {
			this.#logger.error(`Module ${moduleId} v${moduleVersion} has no download URL`)
			throw new UserError('unavailable', `Module ${moduleId} v${moduleVersion} has no download URL`)
		}

		if (!versionInfo.tarSha) {
			this.#logger.error(`Module ${moduleId} v${moduleVersion} has no download checksum`)
			throw new UserError('unavailable', `Module ${moduleId} v${moduleVersion} has no download checksum`)
		}

		const timeBeforeDownload = Date.now()

		const abortControl = new AbortController()
		// Download into memory with a size limit
		const chunks: Uint8Array[] = []
		let bytesReceived = 0
		try {
			const response = await fetch(versionInfo.tarUrl, {
				headers: {
					'User-Agent': `Companion ${this.#appInfo.appVersion}`,
					'Companion-App-Build': this.#appInfo.appBuild,
					'Companion-App-Version': this.#appInfo.appVersion,
					'Companion-Machine-Id': this.#appInfo.machineId,
				},
				signal: abortControl.signal,
			})
			if (!response.body) throw new Error('Failed to fetch module, got no body')

			for await (const chunk of response.body as ReadableStream<Uint8Array>) {
				bytesReceived += chunk.byteLength
				if (bytesReceived > MAX_MODULE_TAR_SIZE) {
					setImmediate(() => abortControl.abort()) // Defer the abort, until the trpc call is finished
					throw new Error('Module is too large to download safely')
				}
				chunks.push(chunk)
			}
		} catch (e) {
			// The connection failed or was dropped ('fetch failed', 'terminated'), which is down to the network
			if (e instanceof TypeError) {
				this.#logger.warn(`Failed to download module: ${stringifyError(e)}`)
				throw new UserError('unavailable', `Failed to download module: ${e.message}`)
			}
			throw e
		}

		this.#logger.info(
			`Downloaded ${moduleId} v${moduleVersion} in ${Date.now() - timeBeforeDownload}ms (${bytesReceived} bytes)`
		)

		const fullTarBuffer = Buffer.concat(chunks)

		const bufferChecksum = crypto.createHash('sha256').update(fullTarBuffer).digest('hex')
		if (bufferChecksum !== versionInfo.tarSha) {
			// Most likely damaged on the way, eg by a proxy
			this.#logger.error(`Download did not match checksum`)
			throw new UserError('unavailable', 'Download did not match checksum')
		}

		// The download matched its checksum, so anything wrong from here on is a problem with what the store has
		const decompressedData = await gunzipP(fullTarBuffer, { maxOutputLength: MAX_DECOMPRESSED_MODULE_TAR_SIZE })

		const manifestJson = await extractManifestFromTar(decompressedData)
		if (!manifestJson) throw new Error(`Module ${moduleId} v${moduleVersion} from the store has no manifest`)

		if (manifestJson.id !== moduleId) {
			throw new Error(
				`Module manifest does not match requested module. Got ${manifestJson.id}@${manifestJson.version}, expected ${moduleId}@${moduleVersion}`
			)
		}
		if ((manifestJson.type as ModuleInstanceType) !== moduleType) {
			throw new Error(
				`Module type does not match requested module type. Got ${manifestJson.type}, expected ${moduleType}`
			)
		}

		await this.#installModuleFromTarBuffer(moduleDir, manifestJson, decompressedData, null, {
			forceVersion: moduleVersion,
		})
	}

	async #installModuleFromTarBuffer(
		moduleDir: string,
		manifestJson: SomeModuleManifest,
		uncompressedData: Buffer,
		subdirName: string | null,
		options?: { forceVersion?: string }
	): Promise<void> {
		try {
			await fs.mkdirp(moduleDir)

			await new Promise<void>((resolve, reject) => {
				Readable.from(uncompressedData)
					.pipe(
						tarfs.extract(
							moduleDir,
							subdirName
								? {
										// Only extract files inside the subdir, without the prefix
										strip: 1,
										ignore: (_name, header) => !header || header.name === '',
										map: (header) => {
											if (header.name.startsWith(subdirName + '/')) {
												header.name = header.name.slice(subdirName.length + 1)
											} else {
												header.name = '' // Ignore
											}
											return header
										},
									}
								: { strip: 1 }
						)
					)
					.on('finish', resolve)
					.on('error', reject)
			})

			this.#logger.debug(`Extracted module to ${moduleDir}`)

			if (options?.forceVersion && options.forceVersion !== manifestJson.version) {
				this.#logger.warn(
					`Module ${manifestJson.id} v${manifestJson.version}, contained wrong version number. Fixing it!`
				)
				manifestJson.version = options.forceVersion
				await fs.writeFile(path.join(moduleDir, 'companion/manifest.json'), JSON.stringify(manifestJson))
			}
		} catch (e) {
			// cleanup the dir, just to be sure it doesn't get stranded
			await fs.rm(moduleDir, { recursive: true }).catch(() => null)

			throw e
		}

		this.#logger.info(`Installed ${manifestJson.type} module ${manifestJson.id} v${manifestJson.version}`)

		// Let other interested parties know that a module has been installed
		await this.#modulesManager.loadInstalledModule(moduleDir, manifestJson)
	}

	async #uninstallModule(moduleType: ModuleInstanceType, moduleId: string, versionId: string): Promise<void> {
		this.#logger.info(`Uninstalling ${moduleType} ${moduleId} v${versionId}`)

		const moduleDir = path.join(this.#getModulesDirForType(moduleType), `${moduleId}-${versionId}`)
		if (!fs.existsSync(moduleDir)) {
			throw new UserError('not_found', `Module ${moduleType} ${moduleId} v${versionId} doesn't exist`)
		}

		// Stop any usages of the module
		await this.#modulesManager.uninstallModule(moduleType, moduleId, versionId)

		// Delete the module code
		await fs
			.rm(moduleDir, {
				recursive: true,
				retryDelay: 1000, // Give it a second to ensure no files are in use
				maxRetries: 5, // Try a few times, just in case
			})
			.catch(() => null)
	}
}

async function extractManifestFromTar(tarData: Buffer): Promise<SomeModuleManifest | null> {
	return new Promise<SomeModuleManifest | null>((resolve, reject) => {
		const extract = ts.extract()

		let rootDir: string | undefined // Determine the root directory of the tarball

		extract.on('entry', (header, stream, next) => {
			if (rootDir === undefined) {
				// The first entry must be the root directory, we can use that to know what to trim off the other filenames
				// if (header.type !== 'directory') throw new Error('expected first entry to be a directory')
				// TODO: throwing here is BAD, and goes uncaught, we need to make sure that doesn't happen

				rootDir = header.type === 'directory' ? header.name : undefined
			}

			const filename = rootDir && header.name.startsWith(rootDir) ? header.name.slice(rootDir.length) : header.name

			if (filename === 'companion/manifest.json') {
				const dataBuffers: Buffer[] = []

				stream.on('end', () => {
					// The file we need has been found
					const manifestStr = Buffer.concat(dataBuffers).toString('utf8')

					try {
						const parsedManifest = JSON.parse(manifestStr) as SomeModuleManifest
						if (!parsedManifest.type) (parsedManifest as Partial<SomeModuleManifest>).type = 'connection' // Backwards compatibility

						resolve(parsedManifest)
					} catch (e) {
						reject(e instanceof Error ? e : new Error(stringifyError(e)))
					}

					extract.destroy()

					next() // ready for next entry
				})

				stream.on('data', (data) => {
					dataBuffers.push(data as Buffer)
				})
			} else {
				// Skip the irrelevant files

				stream.on('end', () => {
					next() // ready for next entry
				})

				stream.resume() // just auto drain the stream
			}
		})

		extract.on('finish', () => {
			// all entries read, if a value hasn't been resolved then the manifest wasn't found
			resolve(null)
		})

		extract.on('error', (err) => {
			reject(err)

			extract.destroy()
		})

		Readable.from(tarData).pipe(extract)
	})
}

interface ListModuleDirsInfo {
	subDir: string
	manifestJson: SomeModuleManifest
}
async function listModuleDirsInTar(tarData: Buffer): Promise<ListModuleDirsInfo[]> {
	return new Promise<ListModuleDirsInfo[]>((resolve, reject) => {
		const extract = ts.extract()

		const moduleInfos: ListModuleDirsInfo[] = []

		let rootDir = '' // Determine the root directory of the tarball

		extract.on('entry', (header, stream, next) => {
			if (!rootDir) {
				// The first entry must be the root directory, we can use that to know what to trim off the other filenames
				// if (header.type !== 'directory') throw new Error('expected first entry to be a directory')
				// TODO: throwing here is BAD, and goes uncaught, we need to make sure that doesn't happen

				rootDir = header.type === 'directory' ? header.name : ''
			}

			const filename = rootDir && header.name.startsWith(rootDir) ? header.name.slice(rootDir.length) : header.name

			const suffix = '/companion/manifest.json'
			if (filename.endsWith(suffix)) {
				// collect the module names
				const moduleDirName = filename.slice(0, -suffix.length)
				if (!moduleDirName.includes('/')) {
					const dataBuffers: Buffer[] = []

					stream.on('end', () => {
						// The file we need has been found
						const manifestStr = Buffer.concat(dataBuffers).toString('utf8')

						try {
							const parsedManifest = JSON.parse(manifestStr) as SomeModuleManifest
							if (!parsedManifest.type) (parsedManifest as Partial<SomeModuleManifest>).type = 'connection' // Backwards compatibility

							moduleInfos.push({
								subDir: moduleDirName,
								manifestJson: parsedManifest,
							})
						} catch (_e) {
							// Ignore
							// reject(e)
						}

						next() // ready for next entry
					})

					stream.on('data', (data) => {
						dataBuffers.push(data as Buffer)
					})

					return
				}
			}

			// Skip the content
			stream.on('end', () => {
				next() // ready for next entry
			})

			stream.resume() // just auto drain the stream
		})

		extract.on('finish', () => {
			// all files read
			resolve(moduleInfos)

			extract.destroy()
		})

		extract.on('error', (err) => {
			reject(err)

			extract.destroy()
		})

		Readable.from(tarData).pipe(extract)
	})
}
