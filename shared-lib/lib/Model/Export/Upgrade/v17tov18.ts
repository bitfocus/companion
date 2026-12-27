import type z from 'zod'
import { assertNever } from '../../../Util.js'
import type {
	ActionStepOptions,
	ControlEventsActionSetId,
	DurationActionSetModel,
	PressActionSetModel,
	ReleaseActionSetModel,
	RotateActionSetModel,
	SomeActionSetModel,
} from '../../ActionModel.js'
import type { NormalButtonSteps } from '../../ButtonModel.js'
import type { CustomActionModel } from '../../CustomActionModel.js'
import type {
	ExportV17CustomActionSchema,
	ExportV17InstanceSchema,
	ExportV17PageContentSchema,
	ExportV17TriggerContentSchema,
	SomeExportV17Schema,
	V17ButtonStep,
} from '../ExportV17.js'
import {
	EXPORT_V18,
	type ExportV18FullSchema,
	type ExportV18InstanceSchema,
	type ExportV18PageContentSchema,
	type ExportV18TriggerContentSchema,
	type SomeExportV18Schema,
} from '../ExportV18.js'

// The upgrade of an export from v17 to v18. See the top of ExportV18.ts for what changed

type SomeExportV17 = z.output<typeof SomeExportV17Schema>
type SomeExportV18 = z.output<typeof SomeExportV18Schema>
type SomeExportV18Full = z.output<typeof ExportV18FullSchema>
type ExportV17PageContent = z.output<typeof ExportV17PageContentSchema>
type ExportV18PageContent = z.output<typeof ExportV18PageContentSchema>
type ExportV18Control = ExportV18PageContent['controls'][number][number]
type ExportV17Trigger = z.output<typeof ExportV17TriggerContentSchema>
type ExportV18Trigger = z.output<typeof ExportV18TriggerContentSchema>
type ExportV17CustomAction = z.output<typeof ExportV17CustomActionSchema>

type WithActions<TSet extends SomeActionSetModel, TAction> = Omit<TSet, 'actions'> & { actions: TAction[] }

/** A v18 step, with actions of any type, as the db upgrade leaves its actions for the control store to check */
type V18ButtonStep<TAction> = {
	action_sets: {
		down: WithActions<PressActionSetModel, TAction>
		up: WithActions<ReleaseActionSetModel, TAction>
		rotate_left: WithActions<RotateActionSetModel, TAction> | undefined
		rotate_right: WithActions<RotateActionSetModel, TAction> | undefined
		[durationMs: number]: WithActions<DurationActionSetModel, TAction> | undefined
	}
	options: ActionStepOptions
}

/**
 * Move the properties of each action set from the lists on the step options into the set
 */
export function convertV17ButtonStep<TAction>(step: V17ButtonStep<TAction>): V18ButtonStep<TAction> {
	const { runWhileHeld, controlEventsDisabledSets, ...options } = step.options
	const sets = step.action_sets

	const controlEvents = (setId: ControlEventsActionSetId) => !controlEventsDisabledSets.includes(setId)

	// v17 always ran the actions of a set concurrently
	const executionMode = 'concurrent'

	const actionSets: V18ButtonStep<TAction>['action_sets'] = {
		down: { type: 'press', executionMode, controlEvents: controlEvents('down'), actions: sets.down },
		up: { type: 'release', executionMode, controlEvents: controlEvents('up'), actions: sets.up },
		rotate_left: sets.rotate_left ? { type: 'rotate', executionMode, actions: sets.rotate_left } : undefined,
		rotate_right: sets.rotate_right ? { type: 'rotate', executionMode, actions: sets.rotate_right } : undefined,
	}

	for (const [setId, actions] of Object.entries(sets)) {
		const durationMs = Number(setId)
		if (!actions || setId === '' || isNaN(durationMs)) continue

		actionSets[durationMs] = {
			type: 'duration',
			executionMode,
			runWhileHeld: runWhileHeld.includes(durationMs),
			controlEvents: controlEvents(durationMs),
			actions,
		}
	}

	return { action_sets: actionSets, options }
}

function convertV17Page(page: ExportV17PageContent): ExportV18PageContent {
	const controls: ExportV18PageContent['controls'] = {}
	for (const [row, rowControls] of Object.entries(page.controls)) {
		const newRow: Record<number, ExportV18Control> = {}
		for (const [column, control] of Object.entries(rowControls)) {
			switch (control.type) {
				case 'button-layered':
				case 'preset-reference': {
					const steps: NormalButtonSteps = {}
					for (const [stepId, step] of Object.entries(control.steps)) steps[stepId] = convertV17ButtonStep(step)
					newRow[Number(column)] =
						control.type === 'preset-reference'
							? // v17 has no local variable inputs. They are filled in from the preset once it is reported
								{ ...control, steps, localVariableInputs: {} }
							: { ...control, steps }
					break
				}
				case 'pagenum':
				case 'pageup':
				case 'pagedown':
				case 'button-reference':
				case 'link-button':
					newRow[Number(column)] = control
					break
				default:
					assertNever(control)
					break
			}
		}
		controls[Number(row)] = newRow
	}

	return { ...page, controls }
}

/**
 * A section of a v17 export, from its items and its collections, which were separate properties. Either may be left
 * out, collections from an older export as there were none to keep, so the section is kept if either is present
 */
function convertV17Section<TItems, TCollection>(
	items: TItems | undefined,
	collections: TCollection[] | undefined,
	emptyItems: () => TItems
): { items: TItems; collections: TCollection[] } | undefined {
	if (items === undefined && collections === undefined) return undefined
	return { items: items ?? emptyItems(), collections: collections ?? [] }
}

type ExportV17Instance = z.output<typeof ExportV17InstanceSchema>
type ExportV18Instance = z.output<typeof ExportV18InstanceSchema>

/**
 * Say what an instance of a v17 export holds, from which of its fields are present. Its secrets were left out when it
 * has none, but not whether it had any to leave out, so it is taken to have had some
 */
function convertV17Instance(instance: ExportV17Instance): ExportV18Instance {
	if (instance.secrets !== undefined) return { ...instance, exported: 'complete' }

	const { secrets: _secrets, ...withoutSecrets } = instance
	if (instance.config !== undefined || instance.enabled !== undefined) {
		return { ...withoutSecrets, exported: 'withoutSecrets' }
	}

	return {
		exported: 'reference',
		moduleId: instance.moduleId,
		label: instance.label,
		lastUpgradeIndex: instance.lastUpgradeIndex,
		moduleVersionId: instance.moduleVersionId,
		updatePolicy: instance.updatePolicy,
		sortOrder: instance.sortOrder,
		collectionId: instance.collectionId,
	}
}

function convertV17Instances(
	instances: Record<string, ExportV17Instance> | undefined
): Record<string, ExportV18Instance> | undefined {
	if (!instances) return undefined
	return Object.fromEntries(Object.entries(instances).map(([id, instance]) => [id, convertV17Instance(instance)]))
}

// v17 always ran the actions of a trigger or custom action concurrently

function convertV17Triggers(
	triggers: Record<string, ExportV17Trigger> | undefined
): Record<string, ExportV18Trigger> | undefined {
	if (!triggers) return undefined
	return Object.fromEntries(
		Object.entries(triggers).map(([id, trigger]) => [
			id,
			{ ...trigger, options: { ...trigger.options, executionMode: 'concurrent' } },
		])
	)
}

function convertV17CustomActions(
	customActions: Record<string, ExportV17CustomAction> | undefined
): Record<string, CustomActionModel> | undefined {
	if (!customActions) return undefined
	return Object.fromEntries(
		Object.entries(customActions).map(([id, customAction]) => [
			id,
			{ ...customAction, options: { ...customAction.options, executionMode: 'concurrent' } },
		])
	)
}

/** Migrate a v17 export to v18 */
export function convertExportV17ToV18(obj: SomeExportV17): SomeExportV18 {
	const base = { version: EXPORT_V18, companionBuild: obj.companionBuild, notes: obj.notes }
	const connections = convertV17Section(convertV17Instances(obj.instances), obj.connectionCollections, () => ({}))
	const imageLibrary = convertV17Section(obj.imageLibrary, obj.imageLibraryCollections, () => [])

	switch (obj.type) {
		case 'full': {
			let pages: SomeExportV18Full['pages']
			if (obj.pages) {
				pages = {}
				for (const [pageNumber, page] of Object.entries(obj.pages)) pages[Number(pageNumber)] = convertV17Page(page)
			}

			return {
				...base,
				type: 'full',
				pages,
				triggers: convertV17Section(convertV17Triggers(obj.triggers), obj.triggerCollections, () => ({})),
				customVariables: convertV17Section(obj.custom_variables, obj.customVariablesCollections, () => ({})),
				expressionVariables: convertV17Section(obj.expressionVariables, obj.expressionVariablesCollections, () => ({})),
				customActions: convertV17Section(
					convertV17CustomActions(obj.customActions),
					obj.customActionCollections,
					() => ({})
				),
				customFeedbacks: convertV17Section(obj.customFeedbacks, obj.customFeedbackCollections, () => ({})),
				connections,
				surfaces: obj.surfaces,
				surfaceGroups: obj.surfaceGroups,
				remoteSurfaces: obj.surfacesRemote,
				surfaceInstances: convertV17Section(
					convertV17Instances(obj.surfaceInstances),
					obj.surfaceInstanceCollections,
					() => ({})
				),
				imageLibrary,
			}
		}
		case 'page':
			return {
				...base,
				type: 'page',
				page: convertV17Page(obj.page),
				connections,
				oldPageNumber: obj.oldPageNumber,
				imageLibrary,
			}
		case 'trigger_list':
			return {
				...base,
				type: 'trigger_list',
				triggers: { items: convertV17Triggers(obj.triggers) ?? {}, collections: obj.triggerCollections ?? [] },
				connections,
				imageLibrary,
			}
		default:
			assertNever(obj)
			throw new Error('Unknown export type')
	}
}
