import z from 'zod'
import { SomeButtonModelSchema } from '../ButtonModel.js'
import { CustomActionModelSchema } from '../CustomActionModel.js'
import { CustomElementModelSchema } from '../CustomElementModel.js'
import { CustomFeedbackModelSchema } from '../CustomFeedbackModel.js'
import { CustomPresetModelSchema } from '../CustomPresetModel.js'
import { CustomVariableDefinitionSchema } from '../CustomVariableModel.js'
import { ExpressionVariableModelSchema } from '../ExpressionVariableModel.js'
import { TriggerModelSchema } from '../TriggerModel.js'
import {
	ExportV17EmptyCollectionsSchema,
	ExportV17EnabledCollectionsSchema,
	ExportV17ImageLibrarySchema,
	ExportV17InstanceSchema,
	ExportV17PageContentSchema,
	ExportV17RemoteSurfaceSchema,
	ExportV17SurfaceGroupConfigSchema,
	ExportV17SurfaceSchema,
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

/** A trigger */
export const ExportV18TriggerContentSchema = TriggerModelSchema.meta({ id: 'ExportV18Trigger' })

const ExportV18TriggersSchema = exportV18Section(
	z.record(z.string(), ExportV18TriggerContentSchema).default(() => ({})),
	ExportV17EnabledCollectionsSchema.default(() => [])
).meta({ id: 'ExportV18Triggers' })
/** The connections, or the surface instances */
const ExportV18InstancesSectionSchema = exportV18Section(
	ExportV18InstancesSchema.default(() => ({})),
	ExportV17EnabledCollectionsSchema.default(() => [])
).meta({ id: 'ExportV18InstancesSection' })
const ExportV18ImageLibrarySchema = exportV18Section(
	ExportV17ImageLibrarySchema.default(() => []),
	ExportV17EmptyCollectionsSchema.default(() => [])
).meta({ id: 'ExportV18ImageLibrary' })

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
	customElements: exportV18Section(
		z.record(z.string(), CustomElementModelSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	customPresets: exportV18Section(
		z.record(z.string(), CustomPresetModelSchema).default(() => ({})),
		ExportV17EmptyCollectionsSchema.default(() => [])
	).optional(),
	connections: ExportV18InstancesSectionSchema.optional(),
	surfaces: z.record(z.string(), ExportV17SurfaceSchema).optional(),
	surfaceGroups: z.record(z.string(), ExportV17SurfaceGroupConfigSchema).optional(),
	remoteSurfaces: z.record(z.string(), ExportV17RemoteSurfaceSchema).optional(),
	surfaceInstances: ExportV18InstancesSectionSchema.optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const ExportV18PageModelSchema = z.object({
	...exportV18Base,
	type: z.literal('page'),
	page: ExportV18PageContentSchema,
	connections: ExportV18InstancesSectionSchema.optional(),
	/** The number of the page it was exported from */
	oldPageNumber: z.number().optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const ExportV18TriggersListSchema = z.object({
	...exportV18Base,
	type: z.literal('trigger_list'),
	triggers: ExportV18TriggersSchema.default(() => ({ items: {}, collections: [] })),
	connections: ExportV18InstancesSectionSchema.optional(),
	imageLibrary: ExportV18ImageLibrarySchema.optional(),
})

export const SomeExportV18Schema = z.discriminatedUnion('type', [
	ExportV18FullSchema,
	ExportV18PageModelSchema,
	ExportV18TriggersListSchema,
])
