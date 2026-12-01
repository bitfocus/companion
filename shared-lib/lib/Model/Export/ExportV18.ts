import z from 'zod'
import { assertNever } from '../../Util.js'
import type { ActionSetsModel, ControlEventsActionSetId } from '../ActionModel.js'
import { SomeButtonModelSchema, type NormalButtonSteps } from '../ButtonModel.js'
import { CustomActionModelSchema } from '../CustomActionModel.js'
import { CustomFeedbackModelSchema } from '../CustomFeedbackModel.js'
import { CustomVariableDefinitionSchema } from '../CustomVariableModel.js'
import { ExpressionVariableModelSchema } from '../ExpressionVariableModel.js'
import {
	ExportV17EmptyCollectionsSchema,
	ExportV17EnabledCollectionsSchema,
	ExportV17ImageLibrarySchema,
	ExportV17InstanceSchema,
	ExportV17PageContentSchema,
	ExportV17RemoteSurfaceSchema,
	ExportV17SurfaceGroupConfigSchema,
	ExportV17SurfaceSchema,
	ExportV17TriggerContentSchema,
	type ExportV17ButtonStep,
	type SomeExportV17Schema,
} from './ExportV17.js'

// Version 18 of the export format:
// - Each action set of a button step is an object of its properties and its actions, where v17 kept the properties of
//   the sets in lists on the step options
// - Each section with collections holds its items and its collections together, as `{ items, collections }`
// - The sections are named consistently: `connections` (was `instances`), `customVariables` (was `custom_variables`)
//   and `remoteSurfaces` (was `surfacesRemote`)
// - Each connection and surface instance says what it holds, in `exported`, where v17 left the import to tell from
//   which fields are present

export const EXPORT_V18 = 18 as const

/** A section of an export: its items, and the collections they are sorted into */
function exportV18Section<TItems extends z.ZodType, TCollections extends z.ZodType>(
	items: TItems,
	collections: TCollections
) {
	return z.object({ items, collections })
}

/**
 * A connection or surface instance, by what it holds:
 * - `reference`: only what is needed to create it again, for a part of the export which uses it
 * - `withoutSecrets`: its config, but not its secrets, which were left out of the export. Only an instance which had
 *   any secrets is exported this way, so it is the one whose secrets need entering again
 * - `complete`: its config and its secrets
 */
export const ExportV18InstanceSchema = z
	.discriminatedUnion('exported', [
		ExportV17InstanceSchema.pick({
			moduleId: true,
			label: true,
			lastUpgradeIndex: true,
			moduleVersionId: true,
			updatePolicy: true,
			sortOrder: true,
			collectionId: true,
		}).extend({ exported: z.literal('reference') }),
		ExportV17InstanceSchema.omit({ secrets: true }).extend({ exported: z.literal('withoutSecrets') }),
		ExportV17InstanceSchema.extend({ exported: z.literal('complete') }),
	])
	.meta({ id: 'ExportV18Instance' })
const ExportV18InstancesSchema = z.record(z.string(), ExportV18InstanceSchema)

const ExportV18TriggersSchema = exportV18Section(
	z.record(z.string(), ExportV17TriggerContentSchema).default(() => ({})),
	ExportV17EnabledCollectionsSchema.default(() => [])
)
const ExportV18ConnectionsSchema = exportV18Section(
	ExportV18InstancesSchema.default(() => ({})),
	ExportV17EnabledCollectionsSchema.default(() => [])
)
const ExportV18ImageLibrarySchema = exportV18Section(
	ExportV17ImageLibrarySchema.default(() => []),
	ExportV17EmptyCollectionsSchema.default(() => [])
)

/** A control on a page */
const ExportV18ControlSchema = SomeButtonModelSchema

export const ExportV18PageContentSchema = ExportV17PageContentSchema.extend({
	/** The controls of the page, by row then column */
	controls: z.record(z.number(), z.record(z.number(), ExportV18ControlSchema)).default(() => ({})),
}).meta({ id: 'ExportV18PageContent' })

const exportV18Base = {
	version: z.literal(EXPORT_V18),
	/** The build of Companion that made the export */
	companionBuild: z.string().optional(),
	/** Free-text notes written by the user when exporting, shown when importing */
	notes: z.string().optional(),
}

export const ExportV18FullSchema = z.object({
	...exportV18Base,
	type: z.literal('full'),
	pages: z.record(z.number(), ExportV18PageContentSchema).optional(),
	triggers: ExportV18TriggersSchema.optional(),
	customVariables: exportV18Section(
		z.record(z.string(), CustomVariableDefinitionSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	expressionVariables: exportV18Section(
		z.record(z.string(), ExpressionVariableModelSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	customActions: exportV18Section(
		z.record(z.string(), CustomActionModelSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	customFeedbacks: exportV18Section(
		z.record(z.string(), CustomFeedbackModelSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	connections: ExportV18ConnectionsSchema.optional(),
	surfaces: z.record(z.string(), ExportV17SurfaceSchema).optional(),
	surfaceGroups: z.record(z.string(), ExportV17SurfaceGroupConfigSchema).optional(),
	remoteSurfaces: z.record(z.string(), ExportV17RemoteSurfaceSchema).optional(),
	surfaceInstances: exportV18Section(
		ExportV18InstancesSchema.default(() => ({})),
		ExportV17EnabledCollectionsSchema.default(() => [])
	).optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const ExportV18PageModelSchema = z.object({
	...exportV18Base,
	type: z.literal('page'),
	page: ExportV18PageContentSchema,
	connections: ExportV18ConnectionsSchema.optional(),
	/** The number of the page it was exported from */
	oldPageNumber: z.number().optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const ExportV18TriggersListSchema = z.object({
	...exportV18Base,
	type: z.literal('trigger_list'),
	triggers: ExportV18TriggersSchema.default(() => ({ items: {}, collections: [] })),
	connections: ExportV18ConnectionsSchema.optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const SomeExportV18Schema = z.discriminatedUnion('type', [
	ExportV18FullSchema,
	ExportV18PageModelSchema,
	ExportV18TriggersListSchema,
])

type SomeExportV17 = z.output<typeof SomeExportV17Schema>
type SomeExportV18 = z.output<typeof SomeExportV18Schema>
type SomeExportV18Full = z.output<typeof ExportV18FullSchema>
type ExportV17PageContent = z.output<typeof ExportV17PageContentSchema>
type ExportV18PageContent = z.output<typeof ExportV18PageContentSchema>
type ExportV18Control = z.output<typeof ExportV18ControlSchema>

/**
 * Move the properties of each action set from the lists on the step options into the set.
 * Also used by the db upgrade, so it tolerates a step missing any of its fields
 */
export function convertV17ButtonStep(step: ExportV17ButtonStep): NormalButtonSteps[string] {
	const { runWhileHeld = [], controlEventsDisabledSets = [], ...options } = step.options ?? {}
	const sets = step.action_sets ?? {}

	const controlEvents = (setId: ControlEventsActionSetId) => !controlEventsDisabledSets.includes(setId)

	const actionSets: ActionSetsModel = {
		down: { type: 'press', controlEvents: controlEvents('down'), actions: sets.down ?? [] },
		up: { type: 'release', controlEvents: controlEvents('up'), actions: sets.up ?? [] },
		rotate_left: sets.rotate_left ? { type: 'rotate', actions: sets.rotate_left } : undefined,
		rotate_right: sets.rotate_right ? { type: 'rotate', actions: sets.rotate_right } : undefined,
	}

	for (const [setId, actions] of Object.entries(sets)) {
		const durationMs = Number(setId)
		if (!actions || setId === '' || isNaN(durationMs)) continue

		actionSets[durationMs] = {
			type: 'duration',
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
					newRow[Number(column)] = { ...control, steps }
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
 * A section of a v17 export, from its items and its collections, which were separate properties. Collections are left
 * out of an older export, as there were none to keep
 */
function convertV17Section<TItems, TCollection>(
	items: TItems | undefined,
	collections: TCollection[] | undefined
): { items: TItems; collections: TCollection[] } | undefined {
	return items === undefined ? undefined : { items, collections: collections ?? [] }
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

/** Migrate a v17 export to v18 */
export function convertExportV17ToV18(obj: SomeExportV17): SomeExportV18 {
	const base = { version: EXPORT_V18, companionBuild: obj.companionBuild, notes: obj.notes }
	const connections = convertV17Section(convertV17Instances(obj.instances), obj.connectionCollections)
	const imageLibrary = convertV17Section(obj.imageLibrary, obj.imageLibraryCollections)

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
				triggers: convertV17Section(obj.triggers, obj.triggerCollections),
				customVariables: convertV17Section(obj.custom_variables, obj.customVariablesCollections),
				expressionVariables: convertV17Section(obj.expressionVariables, obj.expressionVariablesCollections),
				customActions: convertV17Section(obj.customActions, obj.customActionCollections),
				customFeedbacks: convertV17Section(obj.customFeedbacks, obj.customFeedbackCollections),
				connections,
				surfaces: obj.surfaces,
				surfaceGroups: obj.surfaceGroups,
				remoteSurfaces: obj.surfacesRemote,
				surfaceInstances: convertV17Section(convertV17Instances(obj.surfaceInstances), obj.surfaceInstanceCollections),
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
				triggers: { items: obj.triggers, collections: obj.triggerCollections ?? [] },
				connections,
				imageLibrary,
			}
		default:
			assertNever(obj)
			throw new Error('Unknown export type')
	}
}
