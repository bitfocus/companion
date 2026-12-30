import { isInternalConnectionId } from '@companion-app/shared/ConnectionId.js'
import { validateActionSetId } from '@companion-app/shared/ControlId.js'
import {
	createEmptyActionSets,
	setActionSet,
	type SomeActionSetModel,
} from '@companion-app/shared/Model/ActionModel.js'
import {
	parseLinkButtonOptions,
	type ButtonModelBase,
	type ButtonReferenceButtonModel,
	type LayeredButtonModel,
	type LinkButtonModel,
	type PresetReferenceButtonModel,
} from '@companion-app/shared/Model/ButtonModel.js'
import type { CustomActionModel } from '@companion-app/shared/Model/CustomActionModel.js'
import type { CustomElementModel } from '@companion-app/shared/Model/CustomElementModel.js'
import type { CustomFeedbackModel } from '@companion-app/shared/Model/CustomFeedbackModel.js'
import type { CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import type { SomeEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import type { ExportTriggerContent } from '@companion-app/shared/Model/Export/Latest.js'
import type { ExpressionVariableModel } from '@companion-app/shared/Model/ExpressionVariableModel.js'
import { isExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type { TriggerModel } from '@companion-app/shared/Model/TriggerModel.js'
import { withoutCanvases } from '../Controls/ControlTypes/Button/LayerUtils.js'
import type { InternalController } from '../Internal/Controller.js'
import type { Logger } from '../Log/Controller.js'
import { VisitorReferencesUpdater } from '../Resources/Visitors/ReferencesUpdater.js'

export type InstanceAppliedRemappings = Record<
	string,
	{ id: string; label: string; lastUpgradeIndex?: number; oldLabel?: string }
>

/**
 * The references updater for an import, shared by every control it fixes up
 */
export class ImportReferencesUpdater extends VisitorReferencesUpdater {
	readonly instanceIdMap: InstanceAppliedRemappings

	constructor(
		internalModule: InternalController,
		instanceIdMap: InstanceAppliedRemappings,
		outboundSurfaceIdRemap: Record<string, string> | undefined
	) {
		const connectionLabelRemap: Record<string, string> = {}
		const connectionIdRemap: Record<string, string> = {}
		for (const [oldId, info] of Object.entries(instanceIdMap)) {
			if (info.oldLabel && info.label !== info.oldLabel) {
				connectionLabelRemap[info.oldLabel] = info.label
			}
			if (info.id && info.id !== oldId) {
				connectionIdRemap[oldId] = info.id
			}
		}

		super(internalModule, connectionLabelRemap, connectionIdRemap, outboundSurfaceIdRemap)

		this.instanceIdMap = instanceIdMap
	}
}

export function fixupTriggerControl(
	control: ExportTriggerContent,
	referencesUpdater: ImportReferencesUpdater
): TriggerModel {
	// Future: this does not feel durable

	const result: TriggerModel = {
		type: 'trigger',
		options: structuredClone(control.options),
		actions: [],
		condition: [],
		events: control.events ? structuredClone(control.events) : [],
		localVariables: [],
	}

	if (control.condition) {
		result.condition = fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(control.condition))
	}

	if (control.actions) {
		result.actions = fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(control.actions))
	}

	if (control.localVariables) {
		result.localVariables = fixupEntitiesRecursive(
			referencesUpdater.instanceIdMap,
			structuredClone(control.localVariables)
		)
	}

	referencesUpdater
		.visitEntityModels([...result.localVariables, ...result.condition, ...result.actions])
		.visitEvents(result.events || [])

	return result
}

export function fixupExpressionVariableControl(
	control: ExpressionVariableModel,
	referencesUpdater: ImportReferencesUpdater
): ExpressionVariableModel {
	// Future: this does not feel durable

	const result: ExpressionVariableModel = {
		type: 'expression-variable',
		options: structuredClone(control.options),
		entity: null,
		localVariables: [],
	}

	if (control.entity) {
		result.entity = fixupEntitiesRecursive(referencesUpdater.instanceIdMap, [structuredClone(control.entity)])[0]
	}

	if (control.localVariables) {
		result.localVariables = fixupEntitiesRecursive(
			referencesUpdater.instanceIdMap,
			structuredClone(control.localVariables)
		)
	}

	referencesUpdater.visitEntityModels(result.localVariables)
	if (result.entity) referencesUpdater.visitEntityModels([result.entity])

	return result
}

export function fixupCustomActionControl(
	control: CustomActionModel,
	referencesUpdater: ImportReferencesUpdater
): CustomActionModel {
	// Future: this does not feel durable

	const result: CustomActionModel = {
		type: 'custom-action',
		options: structuredClone(control.options),
		// Inputs of the same id would share one value from each caller, so only the first is kept
		inputs: structuredClone(
			(control.inputs || []).filter(
				(input, index, inputs) => inputs.findIndex((other) => other.id === input.id) === index
			)
		),
		actions: fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(control.actions || [])),
		localVariables: fixupEntitiesRecursive(
			referencesUpdater.instanceIdMap,
			structuredClone(control.localVariables || [])
		),
		outputs: structuredClone(control.outputs),
	}

	referencesUpdater
		.visitEntityModels([...result.localVariables, ...result.actions])
		.visitInputFieldDefaults(result.inputs)

	return result
}

export function fixupCustomFeedbackControl(
	control: CustomFeedbackModel,
	referencesUpdater: ImportReferencesUpdater
): CustomFeedbackModel {
	// Future: this does not feel durable

	const result: CustomFeedbackModel = {
		type: 'custom-feedback',
		options: structuredClone(control.options),
		// Inputs of the same id would share one value from each caller, so only the first is kept
		inputs: structuredClone(
			(control.inputs || []).filter(
				(input, index, inputs) => inputs.findIndex((other) => other.id === input.id) === index
			)
		),
		feedbacks: fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(control.feedbacks || [])),
		localVariables: fixupEntitiesRecursive(
			referencesUpdater.instanceIdMap,
			structuredClone(control.localVariables || [])
		),
	}

	referencesUpdater
		.visitEntityModels([...result.localVariables, ...result.feedbacks])
		.visitInputFieldDefaults(result.inputs)

	return result
}

export function fixupCustomElementControl(
	control: CustomElementModel,
	referencesUpdater: ImportReferencesUpdater
): CustomElementModel {
	const result: CustomElementModel = {
		type: 'custom-element',
		options: structuredClone(control.options),
		// Inputs of the same id would share one value from each use, so only the first is kept
		inputs: structuredClone(
			(control.inputs || []).filter(
				(input, index, inputs) => inputs.findIndex((other) => other.id === input.id) === index
			)
		),
		// It is drawn inside the bounds of its use, so never has a canvas
		elements: structuredClone(withoutCanvases(control.elements || [])),
	}

	referencesUpdater.visitDrawElements(result.elements).visitInputFieldDefaults(result.inputs)

	return result
}

export function fixupPageVariables(
	localVariables: SomeEntityModel[] | undefined,
	referencesUpdater: ImportReferencesUpdater
): SomeEntityModel[] {
	// Future: this does not feel durable

	const result = localVariables
		? fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(localVariables))
		: []

	referencesUpdater.visitEntityModels(result)

	return result
}

export function fixupLayeredButtonControl(
	logger: Logger,
	control: LayeredButtonModel,
	referencesUpdater: ImportReferencesUpdater
): LayeredButtonModel {
	const result: LayeredButtonModel = {
		type: 'button-layered',
		options: structuredClone(control.options),
		style: structuredClone(control.style),
		...fixupButtonControlBase(logger, control, referencesUpdater),
	}

	referencesUpdater.visitDrawElements(result.style.layers)

	return result
}

export function fixupCustomPresetControl(
	logger: Logger,
	control: CustomPresetModel,
	referencesUpdater: ImportReferencesUpdater
): CustomPresetModel {
	const result: CustomPresetModel = {
		type: 'custom-preset',
		options: structuredClone(control.options),
		// Inputs of the same id would be one local variable of the placed button, so only the first is kept
		inputs: structuredClone(
			(control.inputs || []).filter(
				(input, index, inputs) => inputs.findIndex((other) => other.id === input.id) === index
			)
		),
		style: structuredClone(control.style),
		...fixupButtonControlBase(logger, control, referencesUpdater),
	}

	referencesUpdater.visitDrawElements(result.style.layers).visitInputFieldDefaults(result.inputs)

	return result
}

export function fixupPresetReferenceControl(
	logger: Logger,
	control: PresetReferenceButtonModel,
	referencesUpdater: ImportReferencesUpdater
): PresetReferenceButtonModel {
	const oldConnectionId: string = control.presetRef?.connectionId
	// Remap the referenced connection id the same way entity references are remapped, so the imported button
	// stays a live reference to the (re-created) connection rather than a detached copy.
	const newConnectionId = referencesUpdater.instanceIdMap[oldConnectionId]?.id ?? oldConnectionId

	const result: PresetReferenceButtonModel = {
		type: 'preset-reference',
		options: structuredClone(control.options),
		style: structuredClone(control.style),
		...fixupButtonControlBase(logger, control, referencesUpdater),
		presetRef: {
			connectionId: newConnectionId,
			moduleId: control.presetRef?.moduleId,
			presetId: control.presetRef?.presetId,
			variableValues: control.presetRef?.variableValues ?? null,
		},
		localVariableInputs: structuredClone(control.localVariableInputs ?? {}),
	}

	referencesUpdater.visitDrawElements(result.style.layers)

	return result
}

export function fixupButtonReferenceControl(
	control: ButtonReferenceButtonModel,
	referencesUpdater: VisitorReferencesUpdater
): ButtonReferenceButtonModel {
	const options = structuredClone(control.options) ?? {}

	if (!isExpressionOrValue(options.location)) options.location = { value: '', isExpression: false }

	// Remap connection labels used in the location the same way other element expressions are remapped.
	// Note: an absolute location (e.g. "3/0/0") is NOT page-remapped, so it may point at the wrong page after a
	// partial import that renumbers pages; expression/relative locations are offset-safe.
	referencesUpdater.visitExpressionOrValue(options.location, true)

	return {
		type: 'button-reference',
		options,
	}
}

export function fixupLinkButtonControl(
	control: LinkButtonModel,
	referencesUpdater: VisitorReferencesUpdater
): LinkButtonModel {
	// Anything not valid is replaced by its default, rather than refusing the whole button
	const { options } = parseLinkButtonOptions(structuredClone(control.options))

	// The peer is identified by its Link id, which is global so needs no remapping. Connection labels used in the
	// location are remapped like for a button-reference
	referencesUpdater.visitExpressionOrValue(options.location, true)

	return {
		type: 'link-button',
		options,
	}
}

function fixupButtonControlBase(
	logger: Logger,
	control: ButtonModelBase,
	referencesUpdater: ImportReferencesUpdater
): ButtonModelBase {
	// Future: this does not feel durable

	const result: ButtonModelBase = {
		feedbacks: [],
		steps: {},
		localVariables: [],
	}

	if (control.feedbacks) {
		result.feedbacks = fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(control.feedbacks))
	}

	if (control.localVariables) {
		result.localVariables = fixupEntitiesRecursive(
			referencesUpdater.instanceIdMap,
			structuredClone(control.localVariables)
		)
	}

	const allEntities: SomeEntityModel[] = [...result.feedbacks, ...result.localVariables]
	if (control.steps) {
		for (const [stepId, step] of Object.entries<any>(control.steps)) {
			const newStepSets = createEmptyActionSets()
			result.steps[stepId] = {
				action_sets: newStepSets,
				options: structuredClone(step.options),
			}

			for (const [setId, actionSet] of Object.entries<SomeActionSetModel | undefined>(step.action_sets)) {
				const setIdSafe = validateActionSetId(setId as any)
				if (setIdSafe === undefined) {
					logger.warn(`Invalid set id: ${setId}`)
					continue
				}
				if (!actionSet) continue

				const newActions = fixupEntitiesRecursive(referencesUpdater.instanceIdMap, structuredClone(actionSet.actions))

				if (!setActionSet(newStepSets, setIdSafe, { ...structuredClone(actionSet), actions: newActions })) {
					logger.warn(`Invalid set type "${actionSet.type}" for set id: ${setId}`)
					continue
				}
				allEntities.push(...newActions)
			}
		}
	}

	referencesUpdater.visitEntityModels(allEntities)

	return result
}

export function fixupEntitiesRecursive(
	instanceIdMap: InstanceAppliedRemappings,
	entities: SomeEntityModel[]
): SomeEntityModel[] {
	const newEntities: SomeEntityModel[] = []
	for (const entity of entities) {
		if (!entity) continue

		const instanceInfo = instanceIdMap[entity.connectionId]
		if (!instanceInfo) continue

		let newChildren: Record<string, SomeEntityModel[]> | undefined
		if (isInternalConnectionId(entity.connectionId) && entity.children) {
			newChildren = {}
			for (const [group, childEntities] of Object.entries(entity.children)) {
				if (!childEntities) continue

				newChildren[group] = fixupEntitiesRecursive(instanceIdMap, childEntities)
			}
		}

		newEntities.push({
			...entity,
			connectionId: instanceInfo.id,
			upgradeIndex: instanceInfo.lastUpgradeIndex,
			children: newChildren,
		})
	}
	return newEntities
}
