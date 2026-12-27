import { EventEmitter } from 'node:events'
import isEqual from 'fast-deep-equal'
import { nanoid } from 'nanoid'
import z from 'zod'
import { ParseExpression, ResolveExpression } from '@companion-app/shared/Expressions.js'
import { JsonObjectSchema } from '@companion-app/shared/Model/Options.js'
import {
	OutboundSurfaceInfoSchema,
	type CompanionSurfaceConfigField,
	type OutboundSurfaceInfo,
	type OutboundSurfacesUpdate,
} from '@companion-app/shared/Model/Surfaces.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataDatabase } from '../Data/Database.js'
import type { DataStoreSchemaTableView } from '../Data/Tables/SchemaTableView.js'
import LogController from '../Log/Controller.js'
import { UserError } from '../Resources/UserError.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { ServiceSurfaceDiscovery } from './Discovery.js'
import { OutboundSurfaceCollections } from './OutboundCollections.js'

export interface SurfaceOutboundControllerEvents {
	clientInfo: [update: OutboundSurfacesUpdate]
	[id: `startStop:${string}`]: [info: OutboundSurfaceInfo]
}
export class SurfaceOutboundController {
	/**
	 * The logger for this class
	 */
	readonly #logger = LogController.createLogger('SurfaceOutboundController')

	readonly #collections: OutboundSurfaceCollections

	readonly #discoveryController = new ServiceSurfaceDiscovery()

	/**
	 * The core database library
	 */
	readonly #dbTable: DataStoreSchemaTableView<typeof OutboundSurfaceInfoSchema, string>

	#storage = new Map<string, OutboundSurfaceInfo>()

	readonly #surfaceInstancesInfo = new Map<
		string,
		{
			moduleId: string
			defaultConfig: Record<string, any>
			configMatchExpression: string | null
		}
	>()

	readonly events = new EventEmitter<SurfaceOutboundControllerEvents>()
	readonly #enabledConnectionIds = new Set<string>()

	get discovery(): ServiceSurfaceDiscovery {
		return this.#discoveryController
	}

	constructor(db: DataDatabase) {
		this.#dbTable = db.getSchemaTableView('surfaces_remote', OutboundSurfaceInfoSchema)

		this.events.setMaxListeners(0)

		this.#collections = new OutboundSurfaceCollections(
			db,
			(validCollectionIds) => this.#cleanUnknownCollectionIds(validCollectionIds),
			() => this.#startStopAllConnections()
		)
	}

	#cleanUnknownCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		// Figure out the first sort order
		let nextSortOrder = 0
		for (const config of this.#storage.values()) {
			if (config && !config?.collectionId) {
				nextSortOrder = Math.max(nextSortOrder, config.sortOrder + 1)
			}
		}

		// Validate the collectionIds, and do something sensible with the sort order
		// Future: maybe this could try to preserve the order in some way?
		for (const [id, config] of this.#storage) {
			if (config && config.collectionId && !validCollectionIds.has(config.collectionId)) {
				config.collectionId = null
				config.sortOrder = nextSortOrder++

				this.events.emit('clientInfo', {
					type: 'add',
					itemId: id,
					info: config,
				})
				this.#startStopConnection(config)
			}
		}
	}

	/**
	 * Initialize the module, loading the configuration from the db
	 * @access public
	 */
	init(): void {
		this.#storage = new Map(Object.entries(this.#dbTable.all()))

		for (const surfaceInfo of this.#storage.values()) {
			if (!surfaceInfo.enabled) {
				this.#logger.info(`Skipping disabled remote surface: ${surfaceInfo.displayName || surfaceInfo.id}`)
				continue
			}

			try {
				this.#startStopConnection(surfaceInfo)
			} catch (e) {
				this.#logger.error(
					`Unable to setup remote surface: ${surfaceInfo.displayName || surfaceInfo.id}: ${stringifyError(e)}`
				)
			}
		}
	}

	exportAll(): Record<string, OutboundSurfaceInfo> {
		return Object.fromEntries(this.#storage)
	}

	updateDefaultConfigForSurfaceInstance(
		instanceId: string,
		moduleId: string,
		info: {
			configFields: CompanionSurfaceConfigField[]
			configMatchesExpression: string | null
		} | null
	): void {
		if (info) {
			// Compute default config for the instance
			const config: Record<string, any> = {}
			for (const fieldDef of info.configFields) {
				// Handle different field types that have default values
				if ('default' in fieldDef && fieldDef.default !== undefined) {
					config[fieldDef.id] = fieldDef.default
				}
			}

			this.#surfaceInstancesInfo.set(instanceId, {
				moduleId: moduleId,
				defaultConfig: config,
				configMatchExpression: info.configMatchesExpression,
			})
		} else {
			this.#surfaceInstancesInfo.delete(instanceId)
		}
	}

	#startStopAllConnections(): void {
		for (const surfaceInfo of this.#storage.values()) {
			this.#startStopConnection(surfaceInfo)
		}
	}

	#startStopConnection(connectionInfo: OutboundSurfaceInfo): void {
		const enabled = connectionInfo.enabled && this.#collections.isCollectionEnabled(connectionInfo.collectionId)
		if (enabled === this.#enabledConnectionIds.has(connectionInfo.id)) {
			// No change
			return
		}

		if (enabled) {
			this.#enabledConnectionIds.add(connectionInfo.id)
		} else {
			this.#enabledConnectionIds.delete(connectionInfo.id)
		}

		this.events.emit(`startStop:${connectionInfo.instanceId}`, { ...connectionInfo, enabled })
	}

	createTrpcRouter() {
		const self = this
		return router({
			discovery: this.#discoveryController.createTrpcRouter(),

			collections: this.#collections.createTrpcRouter(),

			watch: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(self.events, 'clientInfo', signal)

				// Initial data
				yield { type: 'init', items: Object.fromEntries(self.#storage) } satisfies OutboundSurfacesUpdate

				for await (const [data] of changes) {
					yield data
				}
			}),

			add: publicProcedure
				.input(
					z.object({
						instanceId: z.string(),
						connectionId: z.string().optional(),
					})
				)
				.mutation(async ({ input }) => {
					this.#logger.info(`Adding new Remote Surface Connection for ${input.instanceId} (${input.connectionId})`)

					const instanceInfo = this.#surfaceInstancesInfo.get(input.instanceId)
					if (!instanceInfo)
						throw new UserError('bad_request', 'Surface integration does not support remote connections')

					let displayName = 'New Remote Surface'
					let config = instanceInfo.defaultConfig
					if (input.connectionId) {
						const connectionInfo = this.discovery.getInfoForConnectionId(input.instanceId, input.connectionId)
						if (!connectionInfo) {
							this.#logger.warn(`Unknown connection ID ${input.connectionId} for instance ${input.instanceId}`)
							throw new UserError('not_found', 'Unknown connection')
						}

						displayName = connectionInfo.displayName
						config = connectionInfo.config

						// Check if an existing surface matches this config
						if (this.#doesExistingSurfaceMatchNewConfig(input.instanceId, config)) {
							throw new UserError('conflict', 'A connection with matching configuration already exists')
						}
					}

					const highestRank =
						Math.max(
							0,
							...this.#storage
								.values()
								// The new surface goes in the root, so sort after the others there
								.map((c) => (c.collectionId ? null : c.sortOrder))
								.filter((n) => typeof n === 'number')
						) || 0

					const id = nanoid()
					const newInfo: OutboundSurfaceInfo = {
						id,
						type: 'plugin',
						enabled: true,
						displayName: displayName,
						moduleId: instanceInfo.moduleId,
						instanceId: input.instanceId,
						config: structuredClone(config ?? {}),
						sortOrder: highestRank + 1,
						collectionId: null,
					}

					this.addOutboundConnection(newInfo)

					return id
				}),

			remove: publicProcedure
				.input(
					z.object({
						id: z.string(),
					})
				)
				.mutation(async ({ input }) => {
					const { id } = input

					const surfaceInfo = this.#storage.get(id)
					if (!surfaceInfo) return // Not found, pretend all was ok

					this.#storage.delete(id)
					this.#dbTable.delete(id)

					this.events.emit('clientInfo', {
						type: 'remove',
						itemId: id,
					})

					this.#startStopConnection({ ...surfaceInfo, enabled: false }) // Stop the connection
				}),

			setEnabled: publicProcedure
				.input(
					z.object({
						id: z.string(),
						enabled: z.boolean(),
					})
				)
				.mutation(async ({ input }) => {
					const { id, enabled } = input

					const success = this.setOutboundEnabled(id, enabled)
					if (!success) throw new Error('Surface not found')
				}),

			saveConfig: publicProcedure
				.input(
					z.object({
						id: z.string(),
						name: z.string(),
						config: JsonObjectSchema,
					})
				)
				.mutation(async ({ input }) => {
					const existing = this.#storage.get(input.id)
					if (!existing) throw new Error('Remote Surface not found')

					// Stop the connection with the old config
					const shouldRestart = existing.enabled && !isEqual(existing.config, input.config)
					if (shouldRestart) {
						this.#startStopConnection({ ...existing, enabled: false })
					}

					existing.displayName = input.name
					existing.config = input.config

					this.#dbTable.set(input.id, existing)

					// Start with the new config
					if (shouldRestart) {
						this.#startStopConnection(existing)
					}

					this.events.emit('clientInfo', {
						type: 'add',
						itemId: input.id,
						info: existing,
					})
				}),

			reorder: publicProcedure
				.input(
					z.object({
						collectionId: z.string().nullable(),
						connectionId: z.string(),
						dropIndex: z.number(),
					})
				)
				.mutation(async ({ input }) => {
					const { collectionId, connectionId, dropIndex } = input

					const thisConnection = this.#storage.get(connectionId)
					if (!thisConnection) return false

					if (!this.#collections.doesCollectionIdExist(collectionId)) return false

					// update the collectionId of the connection being moved if needed
					if (thisConnection.collectionId !== (collectionId ?? null)) {
						thisConnection.collectionId = collectionId

						this.#startStopConnection(thisConnection)

						this.#dbTable.set(connectionId, thisConnection)
						this.events.emit('clientInfo', {
							type: 'add',
							itemId: connectionId,
							info: thisConnection,
						})
					}

					// find all the other connections with the matching collectionId
					const sortedConnections = this.#storage
						.values()
						.filter(
							(connection) =>
								connection.id !== connectionId &&
								((!connection.collectionId && !collectionId) || connection.collectionId === collectionId)
						)
						.toArray()
						.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))

					if (dropIndex < 0) {
						// Push the connection to the end of the array
						sortedConnections.push(thisConnection)
					} else {
						// Insert the connection at the drop index
						sortedConnections.splice(dropIndex, 0, thisConnection)
					}

					// update the sort order of the connections in the store, tracking which ones changed
					sortedConnections.forEach((connection, index) => {
						if (connection.sortOrder === index) return // No change

						connection.sortOrder = index
						this.#dbTable.set(connection.id, connection)
						this.events.emit('clientInfo', {
							type: 'add',
							itemId: connection.id,
							info: connection,
						})
					})

					return true
				}),
		})
	}

	getById(id: string): OutboundSurfaceInfo | undefined {
		return this.#storage.get(id)
	}

	setOutboundEnabled(id: string, enabled: boolean): boolean {
		const surfaceInfo = this.#storage.get(id)
		if (!surfaceInfo) return false

		surfaceInfo.enabled = !!enabled
		this.#dbTable.set(id, surfaceInfo)

		this.#startStopConnection(surfaceInfo)

		this.events.emit('clientInfo', {
			type: 'add',
			itemId: id,
			info: surfaceInfo,
		})

		return true
	}

	addOutboundConnection(newInfo: OutboundSurfaceInfo): void {
		if (this.#storage.has(newInfo.id)) throw new Error(`Outbound surface with ID ${newInfo.id} already exists`)

		// Validate before tracking it, so an invalid surface isn't left half added
		const info = this.#dbTable.set(newInfo.id, newInfo)
		this.#storage.set(info.id, info)

		this.events.emit('clientInfo', {
			type: 'add',
			itemId: info.id,

			info: info,
		})

		this.#startStopConnection(info)
	}

	getAllEnabledConnectionsForInstance(instanceId: string): OutboundSurfaceInfo[] {
		return this.#storage
			.values()
			.filter((surfaceInfo) => {
				return (
					surfaceInfo &&
					surfaceInfo.type === 'plugin' &&
					surfaceInfo.instanceId === instanceId &&
					this.#enabledConnectionIds.has(surfaceInfo.id)
				)
			})
			.toArray()
	}

	removeAllForSurfaceInstance(instanceId: string): void {
		for (const [connectionId, connectionInfo] of this.#storage) {
			if (!connectionInfo) continue // Safety check

			if (connectionInfo.type !== 'plugin' || connectionInfo.instanceId !== instanceId) continue

			// Cleanup connection
			this.#storage.delete(connectionId)
			this.#dbTable.delete(connectionId)
			this.#startStopConnection({ ...connectionInfo, enabled: false })

			this.events.emit('clientInfo', {
				type: 'remove',
				itemId: connectionId,
			})
		}
	}

	reset(): void {
		for (const surfaceInfo of this.#storage.values()) {
			this.#startStopConnection({ ...surfaceInfo, enabled: false })
		}

		this.events.emit('clientInfo', {
			type: 'init',
			items: {},
		})

		this.#storage.clear()
		this.#dbTable.clear()
	}

	quit(): void {
		this.#discoveryController.quit()
	}

	#doesExistingSurfaceMatchNewConfig(instanceId: string, config: Record<string, any>): boolean {
		const matchExpression = this.#surfaceInstancesInfo.get(instanceId)?.configMatchExpression
		if (!matchExpression) return false

		try {
			const expression = ParseExpression(matchExpression)
			const doesMatch = (otherConfig: Record<string, any>) => {
				try {
					const val = ResolveExpression(expression, {
						// Config-match expressions should be trivial - keep the budget tight
						maxOperations: 1000,
						maxCallDepth: 16,

						getVariableValue: (props) => {
							if (props.label === 'objA') {
								return config?.[props.name]
							} else if (props.label === 'objB') {
								return otherConfig[props.name]
							} else {
								throw new Error(`Unknown variable "${props.variableId}"`)
							}
						},
						parseVariables: null, // Not supported here
						blink: undefined, // Not supported here
						oscillate: undefined, // Not supported here

						defaultTimezone: undefined, // no timezone context
					})
					return !!val && val !== 'false' && val !== '0'
				} catch (e) {
					console.error('Failed to resolve expression', e)
					return false
				}
			}

			// Find a surface which matches
			for (const surface of this.#storage.values()) {
				if (surface.type === 'plugin' && surface.instanceId === instanceId && doesMatch(surface.config)) {
					return true
				}
			}

			return false
		} catch (e) {
			this.#logger.warn(`Failed to process remoteConfigMatches expression: ${stringifyError(e)}`)
			return false
		}
	}
}
