import { nanoid } from 'nanoid'
import type z from 'zod'
import { isLabelValid, makeLabelSafe } from '@companion-app/shared/Label.js'
import type { ClientConnectionConfig } from '@companion-app/shared/Model/Connections.js'
import type { ExportInstance } from '@companion-app/shared/Model/Export/Latest.js'
import {
	InstanceConfigSchema,
	ModuleInstanceType,
	type InstanceConfig,
	type InstanceVersionUpdatePolicy,
} from '@companion-app/shared/Model/Instance.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataDatabase } from '../Data/Database.js'
import type { DataStoreSchemaTableView } from '../Data/Tables/SchemaTableView.js'
import LogController from '../Log/Controller.js'
import { exportInstanceConfig } from './ExportInstance.js'

export interface AddInstanceProps {
	versionId: string | null
	updatePolicy: InstanceVersionUpdatePolicy
	disabled: boolean
	collectionId?: string
	sortOrder?: number
}

export interface MoveInstanceOperation {
	connectionId: string
	collectionId: string | null
	position: number
}

export type MoveInstancesResult =
	{ ok: true } | { ok: false; operationIndex: number; reason: 'not_found' | 'invalid_position'; message: string }

/** A config or secrets that isn't a JSON object is reset, rather than losing the whole instance */
function repairInstanceConfig(
	row: unknown,
	issues: readonly z.core.$ZodIssue[]
): { row: unknown; repairs: string[] } | null {
	if (!row || typeof row !== 'object') return null

	const repaired: Record<string, unknown> = { ...row }
	const resetKeys = new Set<string>()
	for (const issue of issues) {
		const key = issue.path[0]
		if (key !== 'config' && key !== 'secrets') return null
		resetKeys.add(key)
	}

	for (const key of resetKeys) repaired[key] = {}
	return { row: repaired, repairs: [...resetKeys].map((key) => `Reset the ${key}, which wasn't a JSON object`) }
}

export class InstanceConfigStore {
	readonly #logger = LogController.createLogger('Instance/ConfigStore')

	readonly #dbTable: DataStoreSchemaTableView<typeof InstanceConfigSchema, string>
	readonly #afterSave: (instanceIds: string[], updateProcessManager: boolean) => void

	#store: Map<string, InstanceConfig>

	constructor(db: DataDatabase, afterSave: (instanceIds: string[], updateProcessManager: boolean) => void) {
		this.#dbTable = db.getSchemaTableView('instances', InstanceConfigSchema, { repair: repairInstanceConfig })
		this.#afterSave = afterSave

		this.#store = new Map(Object.entries(this.#dbTable.all()))
	}

	/**
	 * Write the changes to the database, and perform any post-save hooks
	 */
	commitChanges(instanceIds: string[], updateProcessManager: boolean): void {
		for (const instanceId of instanceIds) {
			const entry = this.#store.get(instanceId)
			if (entry) {
				try {
					this.#dbTable.set(instanceId, entry)
				} catch (e) {
					// Discard the change, so the instance matches what is saved, rather than abandon saving the rest
					this.#logger.error(`Discarding an invalid change to instance "${instanceId}": ${stringifyError(e)}`)

					const saved = this.#dbTable.get(instanceId)
					if (saved) {
						this.#store.set(instanceId, saved)
					} else {
						this.#store.delete(instanceId)
					}
				}
			} else {
				this.#dbTable.delete(instanceId)
			}
		}

		this.#afterSave(instanceIds, updateProcessManager)
	}

	/**
	 * Get all connection IDs
	 */
	getAllInstanceIdsOfType(type: ModuleInstanceType | null): string[] {
		if (!type) return this.#store.keys().toArray()

		const ids: string[] = []
		for (const [id, conf] of this.#store) {
			if (conf.moduleInstanceType === type) {
				ids.push(id)
			}
		}
		return ids
	}

	getIdFromLabel(moduleType: ModuleInstanceType, label: string): string | undefined {
		for (const [id, conf] of this.#store) {
			if (conf && conf.moduleInstanceType === moduleType && conf.label === label) {
				return id
			}
		}
		return undefined
	}

	getConfigOfTypeForId(instanceId: string, instanceType: ModuleInstanceType | null): InstanceConfig | undefined {
		const config = this.#store.get(instanceId)
		if (!config) return undefined

		if (instanceType && config.moduleInstanceType !== instanceType) return undefined

		return config
	}

	/**
	 * Add a new connection
	 * Note: this does not persist the changes
	 */
	addConnection(
		moduleId: string,
		label: string,
		product: string | undefined,
		props: AddInstanceProps
	): [id: string, config: InstanceConfig] {
		// Find the highest rank given to an instance
		const highestRank =
			Math.max(
				0,
				...this.#store
					.values()
					.map((c) => c?.sortOrder)
					.filter((n) => typeof n === 'number')
			) || 0

		const id = nanoid()

		// const collectionIdIsValid = this.#store

		const newConfig: InstanceConfig = {
			moduleInstanceType: ModuleInstanceType.Connection,
			moduleId: moduleId,
			moduleVersionId: props.versionId,
			updatePolicy: props.updatePolicy,
			sortOrder: props.sortOrder ?? highestRank + 1,
			collectionId: props.collectionId ?? undefined,
			label: label,
			isFirstInit: true,
			config: {
				product: product,
			},
			secrets: {},
			lastUpgradeIndex: -1,
			enabled: !props.disabled,
		}

		this.#store.set(id, newConfig)

		return [id, newConfig]
	}

	/**
	 * Add a new surface
	 * Note: this does not persist the changes
	 */
	addSurface(moduleId: string, label: string, props: AddInstanceProps): [id: string, config: InstanceConfig] {
		// Find the highest rank given to an instance
		const highestRank =
			Math.max(
				0,
				...this.#store
					.values()
					.map((c) => c?.sortOrder)
					.filter((n) => typeof n === 'number')
			) || 0

		const id = nanoid()

		const newConfig: InstanceConfig = {
			moduleInstanceType: ModuleInstanceType.Surface,
			moduleId: moduleId,
			moduleVersionId: props.versionId,
			updatePolicy: props.updatePolicy,
			sortOrder: props.sortOrder ?? highestRank + 1,
			collectionId: props.collectionId ?? undefined,
			label: label,
			isFirstInit: true,
			config: {},
			secrets: {},
			lastUpgradeIndex: -1,
			enabled: !props.disabled,
		}

		this.#store.set(id, newConfig)

		return [id, newConfig]
	}

	/**
	 * Get all instance configurations
	 */
	getAllInstanceConfigs(): Map<string, InstanceConfig> {
		return this.#store
	}

	forgetInstance(id: string): void {
		this.#store.delete(id)

		this.commitChanges([id], true)
	}

	exportAllConnections(includeSecrets: boolean): Record<string, ExportInstance> {
		const result: Record<string, ExportInstance> = {}

		for (const [id, config] of this.#store) {
			if (config.moduleInstanceType === ModuleInstanceType.Connection) {
				result[id] = structuredClone(exportInstanceConfig(config, includeSecrets))
			}
		}

		return result
	}

	exportAllSurfaceInstances(): Record<string, ExportInstance> {
		const result: Record<string, ExportInstance> = {}

		for (const [id, config] of this.#store) {
			if (config.moduleInstanceType === ModuleInstanceType.Surface) {
				result[id] = structuredClone(exportInstanceConfig(config, true))
			}
		}

		return result
	}

	getPartialClientConnectionsJson(): Record<string, ClientConnectionConfig> {
		const result: Record<string, ClientConnectionConfig> = {}

		for (const [id, config] of this.#store) {
			if (config.moduleInstanceType !== ModuleInstanceType.Connection) continue

			result[id] = {
				id: id,
				moduleType: config.moduleInstanceType,
				moduleId: config.moduleId,
				moduleVersionId: config.moduleVersionId,
				updatePolicy: config.updatePolicy,
				label: config.label,
				enabled: config.enabled,
				sortOrder: config.sortOrder,
				collectionId: config.collectionId ?? null,

				// Runtime properties
				hasRecordActionsHandler: false, // Filled in later
			}
		}

		return result
	}

	getModuleVersionsMetrics(moduleType: ModuleInstanceType): Record<string, Record<string, number>> {
		const moduleVersionCounts: Record<string, Record<string, number>> = {}

		for (const moduleConfig of this.#store.values()) {
			if (
				moduleConfig.moduleInstanceType === moduleType &&
				moduleConfig.moduleId !== 'bitfocus-companion' &&
				!!moduleConfig.enabled
			) {
				const moduleId = moduleConfig.moduleId
				const versionId = moduleConfig.moduleVersionId ?? ''

				if (moduleVersionCounts[moduleId]?.[versionId]) {
					moduleVersionCounts[moduleId][versionId]++
				} else if (moduleVersionCounts[moduleId]) {
					moduleVersionCounts[moduleId][versionId] = 1
				} else {
					moduleVersionCounts[moduleId] = { [versionId]: 1 }
				}
			}
		}

		return moduleVersionCounts
	}

	/**
	 *
	 */
	makeLabelUnique(moduleType: ModuleInstanceType, prefix: string, ignoreId?: string): string {
		const knownLabels = new Set()
		for (const [id, obj] of this.#store) {
			if (id !== ignoreId && obj && obj.label && obj.moduleInstanceType === moduleType) {
				knownLabels.add(obj.label)
			}
		}

		prefix = makeLabelSafe(prefix)
		// A reserved word is never given out, so it doesn't have to be renamed once it is in use
		if (prefix && !isLabelValid(prefix)) prefix = `${prefix}_1`

		let label = prefix
		let i = 1
		while (knownLabels.has(label)) {
			// Try the next
			label = `${prefix}_${++i}`
		}

		return label
	}

	/**
	 * Make a label valid according to the current rules, without changing it if it is already valid.
	 * A label which is a reserved word is given a suffix, made unique against the other labels
	 */
	makeLabelValid(moduleType: ModuleInstanceType, label: string, ignoreId: string): string {
		const safeLabel = makeLabelSafe(label)
		if (!safeLabel || isLabelValid(safeLabel)) return safeLabel

		return this.makeLabelUnique(moduleType, safeLabel, ignoreId)
	}

	moveInstance(
		collectionId: string | null,
		moduleType: ModuleInstanceType,
		instanceId: string,
		dropIndex: number
	): boolean {
		const thisInstance = this.#store.get(instanceId)
		if (!thisInstance || thisInstance.moduleInstanceType !== moduleType) return false

		const changedIds: string[] = []

		// find all the other instances with the matching collectionId
		const sortedInstanceIds = this.#store
			.entries()
			.filter(
				([id, config]) =>
					config &&
					((!config.collectionId && !collectionId) || config.collectionId === collectionId) &&
					id !== instanceId &&
					config.moduleInstanceType === moduleType
			)
			.toArray()
			.sort(([, a], [, b]) => (a?.sortOrder || 0) - (b?.sortOrder || 0))
			.map(([id]) => id)

		if (dropIndex < 0) {
			// Push the instance to the end of the array
			sortedInstanceIds.push(instanceId)
		} else {
			// Insert the instance at the drop index
			sortedInstanceIds.splice(dropIndex, 0, instanceId)
		}

		// update the sort order of the instances in the store, tracking which ones changed
		sortedInstanceIds.forEach((id, index) => {
			const entry = this.#store.get(id)
			if (entry && entry.sortOrder !== index) {
				entry.sortOrder = index
				changedIds.push(id)
			}
		})

		// Also update the collectionId of the instance being moved if needed
		if (thisInstance.collectionId !== collectionId) {
			thisInstance.collectionId = collectionId ?? undefined
			if (!changedIds.includes(instanceId)) {
				changedIds.push(instanceId)
			}
		}

		// persist the changes
		if (changedIds.length > 0) {
			this.commitChanges(changedIds, true)
		}

		return true
	}

	/**
	 * Atomically move multiple instances. Each operation is evaluated against the
	 * arrangement produced by the preceding operations, but no changes are applied
	 * until the complete batch has been validated.
	 */
	moveInstances(moduleType: ModuleInstanceType, operations: MoveInstanceOperation[]): MoveInstancesResult {
		const arrangements = new Map<string | null, string[]>()
		const collectionByInstanceId = new Map<string, string | null>()

		for (const [id, config] of this.#store) {
			if (config.moduleInstanceType !== moduleType) continue

			const collectionId = config.collectionId ?? null
			let arrangement = arrangements.get(collectionId)
			if (!arrangement) {
				arrangement = []
				arrangements.set(collectionId, arrangement)
			}
			arrangement.push(id)
			collectionByInstanceId.set(id, collectionId)
		}

		for (const arrangement of arrangements.values()) {
			arrangement.sort((aId, bId) => {
				const a = this.#store.get(aId)
				const b = this.#store.get(bId)
				return (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0) || aId.localeCompare(bId)
			})
		}

		for (const [operationIndex, operation] of operations.entries()) {
			const sourceCollectionId = collectionByInstanceId.get(operation.connectionId)
			if (sourceCollectionId === undefined) {
				return {
					ok: false,
					operationIndex,
					reason: 'not_found',
					message: `Connection ${operation.connectionId} not found`,
				}
			}

			const sourceArrangement = arrangements.get(sourceCollectionId)
			const sourceIndex = sourceArrangement?.indexOf(operation.connectionId) ?? -1
			if (!sourceArrangement || sourceIndex === -1) {
				return {
					ok: false,
					operationIndex,
					reason: 'not_found',
					message: `Connection ${operation.connectionId} not found in its source collection`,
				}
			}

			sourceArrangement.splice(sourceIndex, 1)

			let destinationArrangement = arrangements.get(operation.collectionId)
			if (!destinationArrangement) {
				destinationArrangement = []
				arrangements.set(operation.collectionId, destinationArrangement)
			}

			if (
				!Number.isInteger(operation.position) ||
				operation.position < 0 ||
				operation.position > destinationArrangement.length
			) {
				return {
					ok: false,
					operationIndex,
					reason: 'invalid_position',
					message: `Position ${operation.position} is outside destination collection bounds (0 to ${destinationArrangement.length})`,
				}
			}

			destinationArrangement.splice(operation.position, 0, operation.connectionId)
			collectionByInstanceId.set(operation.connectionId, operation.collectionId)
		}

		const changedIds: string[] = []
		for (const [collectionId, arrangement] of arrangements) {
			for (const [sortOrder, id] of arrangement.entries()) {
				const config = this.#store.get(id)
				if (!config) continue

				const currentCollectionId = config.collectionId ?? null
				if (currentCollectionId !== collectionId || config.sortOrder !== sortOrder) {
					config.collectionId = collectionId ?? undefined
					config.sortOrder = sortOrder
					changedIds.push(id)
				}
			}
		}

		if (changedIds.length > 0) this.commitChanges(changedIds, true)

		return { ok: true }
	}

	cleanUnknownCollectionIds(moduleType: ModuleInstanceType, validCollectionIds: Set<string>): void {
		const changedIds: string[] = []

		// Figure out the first sort order
		let nextSortOrder = 0
		for (const config of this.#store.values()) {
			if (config && !config?.collectionId && config.moduleInstanceType === moduleType) {
				nextSortOrder = Math.max(nextSortOrder, config.sortOrder + 1)
			}
		}

		// Validate the collectionIds, and do something sensible with the sort order
		// Future: maybe this could try to preserve the order in some way?
		for (const [id, config] of this.#store) {
			if (
				config &&
				config.moduleInstanceType === moduleType &&
				config.collectionId &&
				!validCollectionIds.has(config.collectionId)
			) {
				config.collectionId = undefined
				config.sortOrder = nextSortOrder++
				changedIds.push(id)
			}
		}

		this.commitChanges(changedIds, true)
	}

	findActiveUsagesOfModule(
		moduleType: ModuleInstanceType,
		moduleId: string,
		versionId?: string
	): { instanceIds: string[]; labels: string[] } {
		const instanceIds: string[] = []
		const labels: string[] = []

		for (const [id, config] of this.#store) {
			if (
				config &&
				config.moduleInstanceType === moduleType &&
				config.moduleId === moduleId &&
				config.enabled &&
				(versionId === undefined || config.moduleVersionId === versionId)
			) {
				instanceIds.push(id)
				labels.push(config.label)
			}
		}

		return { instanceIds, labels }
	}
}
