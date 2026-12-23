import { nanoid } from 'nanoid'
import { getVirtualConnectionIds, INTERNAL_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import {
	CreateCustomActionControlId,
	CreateCustomElementControlId,
	CreateCustomFeedbackControlId,
	CreateCustomPresetControlId,
	CreateExpressionVariableControlId,
	CreateTriggerControlId,
} from '@companion-app/shared/ControlId.js'
import type { SomeButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type {
	ExportFull,
	ExportInstance,
	ExportInstances,
	ExportPageContent,
	ExportSurface,
	ExportSurfaceGroupConfig,
	ExportTriggerContent,
} from '@companion-app/shared/Model/Export/Latest.js'
import type {
	ClientImportOrResetSelection,
	ConnectionRemappings,
	ImportOrResetType,
} from '@companion-app/shared/Model/ImportExport.js'
import { ModuleInstanceType, type InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import type { UserConfigGridSize } from '@companion-app/shared/Model/UserConfigModel.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { ControlsController } from '../Controls/Controller.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { GraphicsController } from '../Graphics/Controller.js'
import type { InstanceController } from '../Instance/Controller.js'
import type { InternalController } from '../Internal/Controller.js'
import LogController from '../Log/Controller.js'
import type { PageController } from '../Page/Controller.js'
import { yieldToEventLoop } from '../Resources/Util.js'
import type { SurfaceController } from '../Surface/Controller.js'
import type { VariablesController } from '../Variables/Controller.js'
import {
	fixupButtonReferenceControl,
	fixupCustomActionControl,
	fixupCustomElementControl,
	fixupCustomFeedbackControl,
	fixupCustomPresetControl,
	fixupExpressionVariableControl,
	fixupLayeredButtonControl,
	fixupLinkButtonControl,
	fixupPageVariables,
	fixupPresetReferenceControl,
	fixupTriggerControl,
	ImportReferencesUpdater,
	type InstanceAppliedRemappings,
} from './ImportFixup.js'
import { find_smallest_grid_for_page } from './Util.js'

export class ImportController {
	readonly #logger = LogController.createLogger('ImportExport/Import')

	readonly #controlsController: ControlsController
	readonly #internalModule: InternalController
	readonly #instancesController: InstanceController
	readonly #graphicsController: GraphicsController
	readonly #pagesController: PageController
	readonly #userConfigController: DataUserConfig
	readonly #surfacesController: SurfaceController
	readonly #variablesController: VariablesController

	constructor(
		controls: ControlsController,
		graphics: GraphicsController,
		instance: InstanceController,
		internalModule: InternalController,
		page: PageController,
		surfaces: SurfaceController,
		userconfig: DataUserConfig,
		variablesController: VariablesController
	) {
		this.#controlsController = controls
		this.#internalModule = internalModule
		this.#instancesController = instance
		this.#graphicsController = graphics
		this.#pagesController = page
		this.#userConfigController = userconfig
		this.#surfacesController = surfaces
		this.#variablesController = variablesController
	}

	async importSinglePage(
		instances: ExportInstances | undefined,
		connectionIdRemapping: Record<string, string | undefined>,
		pageInfo: ExportPageContent,
		topage: number
	): Promise<ConnectionRemappings> {
		// Setup the new instances
		const instanceIdMap = this.#importInstances(instances, connectionIdRemapping)

		// Cleanup the old page
		const discardedControlIds = this.#pagesController.resetPage(topage)
		for (const controlId of discardedControlIds) {
			this.#controlsController.deleteControl(controlId)
		}
		this.#graphicsController.clearAllForPage(topage)

		const referencesUpdater = new ImportReferencesUpdater(this.#internalModule, instanceIdMap, undefined)
		await this.#performPageImport(pageInfo, topage, referencesUpdater)

		// Report the used remap to the ui, for future imports
		const instanceRemap2: ConnectionRemappings = {}
		for (const [id, obj] of Object.entries(instanceIdMap)) {
			instanceRemap2[id] = obj.id
		}

		return instanceRemap2
	}

	importTriggers(
		instances: ExportInstances | undefined,
		connectionIdRemapping: Record<string, string | undefined>,
		triggers: Record<string, ExportTriggerContent>,
		selectedTriggerIds: string[],
		replaceExisting: boolean
	): ConnectionRemappings {
		// Remove existing triggers
		if (replaceExisting) {
			const controls = this.#controlsController.getAllControls()
			for (const [controlId, control] of controls.entries()) {
				if (control.type === 'trigger') {
					this.#controlsController.deleteControl(controlId)
				}
			}
		}

		// Setup the new instances
		const instanceIdMap = this.#importInstances(instances, connectionIdRemapping)

		const referencesUpdater = new ImportReferencesUpdater(this.#internalModule, instanceIdMap, undefined)

		const idsToImport = new Set(selectedTriggerIds)
		for (const id of idsToImport) {
			const trigger = triggers[id]

			let controlId = CreateTriggerControlId(id)
			// If trigger already exists, generate a new id
			if (this.#controlsController.getControl(controlId)) controlId = CreateTriggerControlId(nanoid())

			const fixedControlObj = fixupTriggerControl(trigger, referencesUpdater)
			this.#controlsController.importTrigger(controlId, fixedControlObj)
		}

		// Report the used remap to the ui, for future imports
		const instanceRemap2: ConnectionRemappings = {}
		for (const [id, obj] of Object.entries(instanceIdMap)) {
			instanceRemap2[id] = obj.id
		}

		return instanceRemap2
	}

	async importFull(data: ExportFull, config: ClientImportOrResetSelection): Promise<void> {
		const isImporting = (value: ImportOrResetType): boolean => value === 'reset-and-import'

		const mergeConnections = config.connections === 'unchanged'

		// Import connection collections (replace or merge depending on mode)
		this.#instancesController.connectionCollections.replaceCollections(
			data.connections?.collections ?? [],
			mergeConnections
		)

		// Always Import instances
		const preserveRemap: ConnectionRemappings = mergeConnections
			? this.#createDefaultConnectionRemap(data.connections?.items)
			: {}
		const instanceIdMap = this.#importInstances(data.connections?.items, preserveRemap)

		// Pre-compute outbound surface ID remap so pages and triggers can reference new IDs
		const outboundSurfaceIdRemap: Record<string, string> = {}
		if (isImporting(config.surfaces.remote)) {
			for (const remoteInfo of Object.values(data.remoteSurfaces ?? {})) {
				if (remoteInfo && remoteInfo.id) {
					outboundSurfaceIdRemap[remoteInfo.id] = nanoid()
				}
			}
		}

		const referencesUpdater = new ImportReferencesUpdater(this.#internalModule, instanceIdMap, outboundSurfaceIdRemap)

		// import custom variables
		if (isImporting(config.customVariables)) {
			this.#variablesController.custom.replaceCollections(data.customVariables?.collections ?? [])
			this.#variablesController.custom.replaceDefinitions(data.customVariables?.items ?? {})
		}

		// Import expression variables
		if (isImporting(config.expressionVariables)) {
			this.#controlsController.replaceExpressionVariableCollections(data.expressionVariables?.collections ?? [])

			for (const [id, variableDefinition] of Object.entries(data.expressionVariables?.items ?? {})) {
				const controlId = CreateExpressionVariableControlId(id)
				const fixedControlObj = fixupExpressionVariableControl(variableDefinition, referencesUpdater)

				this.#controlsController.importExpressionVariable(controlId, fixedControlObj)
			}
		}

		// Import custom actions
		if (isImporting(config.customActions)) {
			this.#controlsController.replaceCustomActionCollections(data.customActions?.collections ?? [])

			for (const [id, customActionDefinition] of Object.entries(data.customActions?.items ?? {})) {
				const controlId = CreateCustomActionControlId(id)
				const fixedControlObj = fixupCustomActionControl(customActionDefinition, referencesUpdater)

				this.#controlsController.importCustomAction(controlId, fixedControlObj)
			}
		}

		// Import custom feedbacks
		if (isImporting(config.customFeedbacks)) {
			this.#controlsController.replaceCustomFeedbackCollections(data.customFeedbacks?.collections ?? [])

			for (const [id, customFeedbackDefinition] of Object.entries(data.customFeedbacks?.items ?? {})) {
				const controlId = CreateCustomFeedbackControlId(id)
				const fixedControlObj = fixupCustomFeedbackControl(customFeedbackDefinition, referencesUpdater)

				this.#controlsController.importCustomFeedback(controlId, fixedControlObj)
			}
		}

		// Import custom elements
		if (isImporting(config.customElements)) {
			this.#controlsController.replaceCustomElementCollections(data.customElements?.collections ?? [])

			for (const [id, customElementDefinition] of Object.entries(data.customElements?.items ?? {})) {
				const controlId = CreateCustomElementControlId(id)
				const fixedControlObj = fixupCustomElementControl(customElementDefinition, referencesUpdater)

				this.#controlsController.importCustomElement(controlId, fixedControlObj)
			}
		}

		// Import custom presets
		if (isImporting(config.customPresets)) {
			this.#controlsController.replaceCustomPresetCollections(data.customPresets?.collections ?? [])

			for (const [id, customPresetDefinition] of Object.entries(data.customPresets?.items ?? {})) {
				const controlId = CreateCustomPresetControlId(id)
				const fixedControlObj = fixupCustomPresetControl(this.#logger, customPresetDefinition, referencesUpdater)

				this.#controlsController.importCustomPreset(controlId, fixedControlObj)
			}
		}

		// note data.pages is needed only to satisfy TypeScript, since config.buttons is false if pages is missing.
		if (isImporting(config.buttons)) {
			// Import pages
			for (const [pageNumber0, pageInfo] of Object.entries(data.pages ?? {})) {
				if (!pageInfo) continue

				const pageNumber = Number(pageNumber0)
				if (isNaN(pageNumber)) {
					this.#logger.warn(`Invalid page number: ${pageNumber0}`)
					continue
				}

				// Ensure the page exists
				const insertPageCount = pageNumber - this.#pagesController.store.getPageCount()
				if (insertPageCount > 0) {
					this.#pagesController.insertPages(
						this.#pagesController.store.getPageCount() + 1,
						new Array(insertPageCount).fill('Page')
					)
				}

				await this.#performPageImport(pageInfo, pageNumber, referencesUpdater)

				// Yield between pages so a large import doesn't block the event loop for its whole duration
				await yieldToEventLoop()
			}
		}

		if (isImporting(config.surfaces.known)) {
			const surfaces: Record<string, ExportSurface> = data.surfaces || {}
			const surfaceGroups: Record<string, ExportSurfaceGroupConfig> = data.surfaceGroups || {}
			const getPageId = (val: number) =>
				this.#pagesController.store.getPageId(val) ?? this.#pagesController.store.getFirstPageId()
			const fixPageId = (groupConfig: ExportSurfaceGroupConfig | undefined) => {
				if (!groupConfig) return

				if ('last_page' in groupConfig) {
					groupConfig.last_page_id = getPageId(groupConfig.last_page!)
					delete groupConfig.last_page
				}
				if ('startup_page' in groupConfig) {
					groupConfig.startup_page_id = getPageId(groupConfig.startup_page!)
					delete groupConfig.startup_page
				}
				if (groupConfig.allowed_pages !== undefined) {
					const page_ids = groupConfig.allowed_pages.map((nr) => getPageId(nr))
					groupConfig.allowed_page_ids = page_ids
					delete groupConfig.allowed_pages
				}
			}

			// Convert external page refs, i.e. page numbers, to internal ids.
			for (const surface of Object.values(surfaces)) {
				fixPageId(surface.groupConfig)
			}
			for (const groupConfig of Object.values(surfaceGroups)) {
				fixPageId(groupConfig)
			}
			this.#surfacesController.importSurfaces(surfaceGroups, surfaces)
		}

		const surfaceInstancesMap = new Map<string, string>()

		if (isImporting(config.surfaces.instances)) {
			this.#instancesController.surfaceInstanceCollections.replaceCollections(data.surfaceInstances?.collections ?? [])

			for (const [instanceId, instanceConfig] of Object.entries(data.surfaceInstances?.items ?? {})) {
				// Create a new instance
				const [newId, newConfig] = this.#instancesController.addSurfaceInstanceWithLabel(
					instanceConfig.moduleId,
					instanceConfig.label,
					{
						versionId: instanceConfig.moduleVersionId ?? null,
						updatePolicy: instanceConfig.updatePolicy,
						disabled: true,
						collectionId: instanceConfig.collectionId,
						sortOrder: instanceConfig.sortOrder ?? 0,
					}
				)

				if (newId && newConfig) {
					surfaceInstancesMap.set(instanceId, newId)

					const { enabled, config } = getExportedInstanceConfig(instanceConfig)
					this.#instancesController.setSurfaceInstanceLabelAndConfig(newId, {
						label: null,
						enabled,
						config,
						// secrets,
						updatePolicy: null,
						// upgradeIndex: instanceConfig.lastUpgradeIndex,
					})
				}
			}
		}

		if (isImporting(config.surfaces.remote)) {
			// Compile a map of fallback instance ids by module type
			const fallbackSurfaceInstances = new Map<string, string>()
			const surfaceInstances = this.#instancesController.getSurfaceInstanceClientJson()
			for (const instance of Object.values(surfaceInstances)) {
				if (!fallbackSurfaceInstances.has(instance.moduleId))
					fallbackSurfaceInstances.set(instance.moduleId, instance.id)
			}

			for (const remoteInfo of Object.values(data.remoteSurfaces ?? {})) {
				let instanceId = remoteInfo.instanceId
				if (!surfaceInstances[instanceId]) {
					// Try and remap the instance id, or fallback to using the module type
					instanceId =
						surfaceInstancesMap.get(instanceId) || fallbackSurfaceInstances.get(remoteInfo.moduleId) || instanceId
				}

				// Use the pre-computed new ID to avoid conflicts
				const newId = outboundSurfaceIdRemap[remoteInfo.id] ?? remoteInfo.id

				try {
					this.#surfacesController.outbound.addOutboundConnection({
						...remoteInfo,
						// Translate the instanceId
						instanceId: instanceId,
						id: newId,
					})
				} catch (e) {
					// Skip it, rather than abandon the rest of the import
					this.#logger.warn(`Skipping invalid remote surface "${remoteInfo.id}": ${stringifyError(e)}`)
				}
			}
		}

		if (isImporting(config.triggers)) {
			this.#controlsController.replaceTriggerCollections(data.triggers?.collections ?? [])

			for (const [id, trigger] of Object.entries(data.triggers?.items ?? {})) {
				const controlId = CreateTriggerControlId(id)
				const fixedControlObj = fixupTriggerControl(trigger, referencesUpdater)
				this.#controlsController.importTrigger(controlId, fixedControlObj)
			}
		}

		// Import image library data if present
		if (isImporting(config.imageLibrary)) {
			this.#graphicsController.imageLibrary.importImageLibrary(
				data.imageLibrary?.collections ?? [],
				data.imageLibrary?.items ?? []
			)
		}
	}

	#performPageImport = async (
		pageInfo: ExportPageContent,
		topage: number,
		referencesUpdater: ImportReferencesUpdater
	): Promise<void> => {
		{
			// Ensure the configured grid size is large enough for the import
			const requiredSize = pageInfo.gridSize || find_smallest_grid_for_page(pageInfo)
			const currentSize = this.#userConfigController.getKey('gridSize')
			const updatedSize: Partial<UserConfigGridSize> = {}
			if (currentSize.minColumn > requiredSize.minColumn) updatedSize.minColumn = Number(requiredSize.minColumn)
			if (currentSize.maxColumn < requiredSize.maxColumn) updatedSize.maxColumn = Number(requiredSize.maxColumn)
			if (currentSize.minRow > requiredSize.minRow) updatedSize.minRow = Number(requiredSize.minRow)
			if (currentSize.maxRow < requiredSize.maxRow) updatedSize.maxRow = Number(requiredSize.maxRow)

			if (Object.keys(updatedSize).length > 0) {
				this.#userConfigController.setKey('gridSize', {
					...currentSize,
					...updatedSize,
				})
			}
		}

		// Import the new page
		this.#pagesController.setPageName(topage, pageInfo.name)

		// Import the controls
		for (const [row, rowObj] of Object.entries(pageInfo.controls)) {
			for (const [column, control] of Object.entries(rowObj)) {
				if (control) {
					// Import the control
					let fixedControlObj: SomeButtonModel
					if (control.type === 'pagenum' || control.type === 'pageup' || control.type === 'pagedown') {
						fixedControlObj = {
							type: control.type,
						}
					} else if (control.type === 'button-layered') {
						fixedControlObj = fixupLayeredButtonControl(this.#logger, control, referencesUpdater)
					} else if (control.type === 'preset-reference') {
						// Keep it a live reference: remap the referenced connection id the same way entity references
						// are remapped during import, so it re-links to the re-created connection.
						fixedControlObj = fixupPresetReferenceControl(this.#logger, control, referencesUpdater)
					} else if (control.type === 'button-reference') {
						// Keep it a live mirror: remap any connection labels used in the location expression.
						fixedControlObj = fixupButtonReferenceControl(control, referencesUpdater)
					} else if (control.type === 'link-button') {
						fixedControlObj = fixupLinkButtonControl(control, referencesUpdater)
					} else {
						this.#logger.warn(`Unknown control type: ${(control as { type: string }).type}`)
						continue
					}

					const location: ControlLocation = {
						pageNumber: Number(topage),
						column: Number(column),
						row: Number(row),
					}
					this.#controlsController.importControl(location, fixedControlObj)
				}
			}

			// Yield between rows so importing a densely-populated page doesn't block the event loop
			await yieldToEventLoop()
		}

		// Import the page's local variables into its page control (page:<pageId>), recreated against the
		// TARGET page's stable id (not the exported source id) so it re-links to the right page.
		if (pageInfo.pageVariables) {
			const pageId = this.#pagesController.store.getPageId(Number(topage))
			if (pageId) {
				const localVariables = fixupPageVariables(pageInfo.pageVariables, referencesUpdater)
				this.#controlsController.createPageControl(pageId, { type: 'page', localVariables }, true)
			}
		}
	}

	#importInstances(
		instances: ExportInstances | undefined,
		instanceRemapping: ConnectionRemappings
	): InstanceAppliedRemappings {
		const instanceIdMap: InstanceAppliedRemappings = {}

		if (instances) {
			const instanceEntries = Object.entries(instances).filter((ent) => !!ent[1])

			for (const [oldId, obj] of instanceEntries) {
				if (!obj || !obj.label) continue

				const remapId = instanceRemapping[oldId]
				const remapLabel = remapId ? this.#instancesController.getLabelForConnection(remapId) : undefined
				if (remapId === '_ignore') {
					// Ignore
					instanceIdMap[oldId] = { id: '_ignore', label: 'Ignore' }
				} else if (remapId && remapLabel) {
					// Reuse an existing instance
					instanceIdMap[oldId] = {
						id: remapId,
						label: remapLabel,
						lastUpgradeIndex: obj.lastUpgradeIndex,
						oldLabel: obj.label,
					}
				} else {
					// Create a new instance
					const [newId, newConfig] = this.#instancesController.addConnectionWithLabel(
						{ type: obj.moduleId },
						obj.label,
						{
							versionId: obj.moduleVersionId ?? null,
							updatePolicy: obj.updatePolicy,
							disabled: true,
							collectionId: obj.collectionId,
							sortOrder: obj.sortOrder ?? 0,
						}
					)
					if (newId && newConfig) {
						this.#instancesController.setConnectionLabelAndConfig(newId, {
							label: null,
							...getExportedInstanceConfig(obj),
							updatePolicy: null,
							upgradeIndex: obj.lastUpgradeIndex,
						})

						instanceIdMap[oldId] = {
							id: newId,
							label: newConfig.label,
							lastUpgradeIndex: obj.lastUpgradeIndex,
							oldLabel: obj.label,
						}
					}
				}
			}
		}

		// Force the mappings of the connections provided by Companion itself, such as the internal module
		for (const id of getVirtualConnectionIds()) {
			instanceIdMap[id] = { id, label: id }
		}
		instanceIdMap['bitfocus-companion'] = { id: INTERNAL_CONNECTION_ID, label: INTERNAL_CONNECTION_ID }

		// Ensure any group references are valid
		this.#instancesController.connectionCollections.removeUnknownCollectionReferences()

		return instanceIdMap
	}

	#createDefaultConnectionRemap(instances: ExportInstances | undefined): ConnectionRemappings {
		const remap: ConnectionRemappings = {}
		if (!instances) return remap

		for (const [oldId, obj] of Object.entries(instances)) {
			if (!obj || !obj.label) continue

			// See if there is an existing instance with the same label and type
			const existingId = this.#instancesController.getIdForLabel(ModuleInstanceType.Connection, obj.label)
			if (
				existingId &&
				this.#instancesController.getInstanceConfigOfType(existingId, ModuleInstanceType.Connection)?.moduleId ===
					obj.moduleId
			) {
				remap[oldId] = existingId
			} else {
				remap[oldId] = undefined // Create a new instance
			}
		}

		return remap
	}
}

/** The config of an exported instance. A reference has none, so is given the defaults of its module */
function getExportedInstanceConfig(instance: ExportInstance): {
	enabled: boolean
	config: InstanceConfig['config'] | null
	secrets: InstanceConfig['secrets'] | null
} {
	switch (instance.exported) {
		case 'reference':
			return { enabled: true, config: null, secrets: null }
		case 'withoutSecrets':
			return { enabled: instance.enabled !== false, config: instance.config ?? null, secrets: null }
		case 'complete':
			return {
				enabled: instance.enabled !== false,
				config: instance.config ?? null,
				secrets: instance.secrets ?? null,
			}
		default:
			assertNever(instance)
			return { enabled: true, config: null, secrets: null }
	}
}
