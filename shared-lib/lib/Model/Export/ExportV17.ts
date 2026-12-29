import z from 'zod'
import { ControlEventsActionSetIdSchema } from '../ActionModel.js'
import {
	ButtonReferenceButtonModelSchema,
	LayeredButtonModelSchema,
	LinkButtonModelSchema,
	PageDownButtonModelSchema,
	PageNumberButtonModelSchema,
	PageUpButtonModelSchema,
	PresetReferenceButtonModelSchema,
} from '../ButtonModel.js'
import { EmptyCollectionSchema, EnabledCollectionSchema } from '../Collections.js'
import { CustomActionModelSchema } from '../CustomActionModel.js'
import { CustomFeedbackModelSchema } from '../CustomFeedbackModel.js'
import { CustomVariableDefinitionSchema } from '../CustomVariableModel.js'
import { SomeEntityModelSchema } from '../EntityModel.js'
import { ExpressionVariableModelSchema } from '../ExpressionVariableModel.js'
import { ImageLibraryInfoSchema } from '../ImageLibraryModel.js'
import { InstanceVersionUpdatePolicy, ModuleInstanceType } from '../Instance.js'
import { JsonObjectSchema } from '../Options.js'
import {
	OutboundSurfaceInfoSchema,
	SurfaceConfigSchema,
	SurfaceGroupConfigSchema,
	SurfacePanelConfigSchema,
} from '../Surfaces.js'
import { TriggerModelSchema } from '../TriggerModel.js'
import { withoutDefaults } from './WithoutDefaults.js'

// Version 17 of the export format. The first version described by a schema; older exports are upgraded to it by the
// legacy upgrade steps. Once released a version is append-only: it may gain optional properties, but anything else
// needs a new version, with a migration from this one.
// A section may reuse the db schema for it. If that schema changes in a way that isn't an optional addition, this
// version keeps a frozen copy of the old shape, and the new version migrates from it.

export const EXPORT_V17 = 17

/**
 * A step of a button, with its actions checked by the given schema. Frozen, as v18 moves the properties of its sets into
 * the sets. The db upgrade also reads the steps it stores with this, leaving their actions for the control store to check
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createV17ButtonStepSchema<TAction extends z.ZodType>(action: TAction) {
	const actionsSchema = z.array(action)

	return z.object({
		action_sets: z
			.object({
				down: actionsSchema.default(() => []),
				up: actionsSchema.default(() => []),
				rotate_left: actionsSchema.optional().transform((set) => set),
				rotate_right: actionsSchema.optional().transform((set) => set),
			})
			.catchall(actionsSchema.optional())
			.default(() => ({ down: [], up: [], rotate_left: undefined, rotate_right: undefined })),
		options: z
			.object({
				// A malformed property is dropped, rather than losing the step
				runWhileHeld: z
					.array(z.number())
					.default(() => [])
					.catch(() => []),
				// Action sets whose control events are turned off
				controlEventsDisabledSets: z
					.array(ControlEventsActionSetIdSchema)
					.default(() => [])
					.catch(() => []),
				name: z.string().optional().catch(undefined),
			})
			.default(() => ({ runWhileHeld: [], controlEventsDisabledSets: [] })),
	})
}
export type V17ButtonStep<TAction> = z.output<ReturnType<typeof createV17ButtonStepSchema<z.ZodType<TAction>>>>

export const ExportV17ButtonStepSchema = createV17ButtonStepSchema(SomeEntityModelSchema).meta({
	id: 'ExportV17ButtonStep',
})

const ExportV17ButtonStepsSchema = z
	.record(z.string(), ExportV17ButtonStepSchema)
	.default(() => ({ '0': ExportV17ButtonStepSchema.parse({}) }))

/** A control on a page */
const ExportV17ControlSchema = z.discriminatedUnion('type', [
	PageNumberButtonModelSchema,
	PageUpButtonModelSchema,
	PageDownButtonModelSchema,
	LayeredButtonModelSchema.extend({ steps: ExportV17ButtonStepsSchema }),
	// Without the fields added since v17 was sealed
	PresetReferenceButtonModelSchema.omit({ localVariableInputs: true }).extend({ steps: ExportV17ButtonStepsSchema }),
	ButtonReferenceButtonModelSchema,
	LinkButtonModelSchema,
])
// A copy of the options as v17 was sealed, so that later changes to the trigger options don't change it
const ExportV17TriggerOptionsSchema = z.object({
	name: z.string().default('New Trigger'),
	enabled: z.boolean().default(false),
	sortOrder: z.number().default(0),
	collectionId: z.string().optional(),
	notes: z.string().default(''),
})
/** A trigger */
export const ExportV17TriggerContentSchema = TriggerModelSchema.extend({
	options: ExportV17TriggerOptionsSchema.default(() => ExportV17TriggerOptionsSchema.parse({})),
}).meta({ id: 'ExportV17Trigger' })

// A copy of the options as v17 was sealed, so that later changes to the custom action options don't change it
const ExportV17CustomActionOptionsSchema = z.object({
	name: z.string().default('New custom action'),
	description: z.string().default(''),
	sortOrder: z.number().default(0),
	collectionId: z.string().optional(),
	notes: z.string().default(''),
})
/** A custom action */
export const ExportV17CustomActionSchema = CustomActionModelSchema.extend({
	options: ExportV17CustomActionOptionsSchema.default(() => ExportV17CustomActionOptionsSchema.parse({})),
})
/**
 * A connection or surface instance. A page or trigger export has only the minimal fields, without the config, which
 * the import tells apart by whether `config` is present, so the full fields have no defaults
 */
export const ExportV17InstanceSchema = z
	.object({
		moduleId: z.string(),
		label: z.string(),
		/** -1 runs every upgrade script */
		lastUpgradeIndex: z.number().default(-1),
		moduleVersionId: z.string().nullable().optional(),
		updatePolicy: z.enum(InstanceVersionUpdatePolicy).default(InstanceVersionUpdatePolicy.Stable),
		sortOrder: z.number().optional(),
		collectionId: z.string().optional(),

		// Only in a full export
		moduleInstanceType: z.enum(ModuleInstanceType).optional(),
		/** Null, like a missing one, means the module's default */
		config: JsonObjectSchema.nullable().optional(),
		secrets: JsonObjectSchema.nullable().optional(),
		isFirstInit: z.boolean().optional(),
		enabled: z.boolean().optional(),
	})
	.meta({ id: 'ExportV17Instance' })
export const ExportV17InstancesSchema = z.record(z.string(), ExportV17InstanceSchema)
export const ExportV17EnabledCollectionsSchema = z.array(EnabledCollectionSchema)
export const ExportV17EmptyCollectionsSchema = z.array(EmptyCollectionSchema)
/** An image of the library */
const ExportV17ImageSchema = z
	.object({
		info: ImageLibraryInfoSchema,
		/** A base64 data url */
		originalImage: z.string(),
		/** A base64 data url */
		previewImage: z.string(),
	})
	.meta({ id: 'ExportV17Image' })
export const ExportV17ImageLibrarySchema = z.array(ExportV17ImageSchema)

/**
 * The config of a surface group. The import applies it field by field, over any existing group. Its pages are by
 * number as well as by id, so that they can be matched to the pages of the import
 */
export const ExportV17SurfaceGroupConfigSchema = withoutDefaults(SurfaceGroupConfigSchema)
	.extend({
		last_page: z.number().optional(),
		startup_page: z.number().optional(),
		allowed_pages: z.array(z.number()).optional(),
	})
	.meta({ id: 'ExportV17SurfaceGroupConfig' })

/** A surface. Its group config is only used when it is in its own automatic group */
export const ExportV17SurfaceSchema = withoutDefaults(SurfaceConfigSchema.out).extend({
	config: withoutDefaults(SurfacePanelConfigSchema).catchall(z.any()).optional(),
	groupConfig: ExportV17SurfaceGroupConfigSchema.optional(),
})

/** A remote surface */
export const ExportV17RemoteSurfaceSchema = OutboundSurfaceInfoSchema

const ExportV17GridSizeSchema = z.object({
	minColumn: z.number(),
	maxColumn: z.number(),
	minRow: z.number(),
	maxRow: z.number(),
})

export const ExportV17PageContentSchema = z
	.object({
		id: z.string().optional(),
		name: z.string().default(''),
		/** The controls of the page, by row then column */
		controls: z.record(z.number(), z.record(z.number(), ExportV17ControlSchema)).default(() => ({})),
		/** The page's local variables, the entities of its `page:<id>` control */
		pageVariables: z.array(SomeEntityModelSchema).optional(),
		/** Older exports don't have one, so the smallest grid that fits the controls is used */
		gridSize: ExportV17GridSizeSchema.optional(),
	})
	.meta({ id: 'ExportV17PageContent' })

const exportV17Base = {
	version: z.literal(EXPORT_V17),
	/** The build of Companion that made the export */
	companionBuild: z.string().optional(),
	/** Free-text notes written by the user when exporting, shown when importing */
	notes: z.string().optional(),
}

export const ExportV17FullSchema = z.object({
	...exportV17Base,
	type: z.literal('full'),
	pages: z.record(z.number(), ExportV17PageContentSchema).optional(),
	triggers: z.record(z.string(), ExportV17TriggerContentSchema).optional(),
	triggerCollections: ExportV17EnabledCollectionsSchema.optional(),
	custom_variables: z.record(z.string(), CustomVariableDefinitionSchema).optional(),
	customVariablesCollections: ExportV17EmptyCollectionsSchema.optional(),
	expressionVariables: z.record(z.string(), ExpressionVariableModelSchema).optional(),
	expressionVariablesCollections: ExportV17EmptyCollectionsSchema.optional(),
	customActions: z.record(z.string(), ExportV17CustomActionSchema).optional(),
	customActionCollections: ExportV17EmptyCollectionsSchema.optional(),
	customFeedbacks: z.record(z.string(), CustomFeedbackModelSchema).optional(),
	customFeedbackCollections: ExportV17EmptyCollectionsSchema.optional(),
	instances: ExportV17InstancesSchema.optional(),
	connectionCollections: ExportV17EnabledCollectionsSchema.optional(),
	surfaces: z.record(z.string(), ExportV17SurfaceSchema).optional(),
	surfaceGroups: z.record(z.string(), ExportV17SurfaceGroupConfigSchema).optional(),
	surfacesRemote: z.record(z.string(), ExportV17RemoteSurfaceSchema).optional(),
	surfaceInstances: ExportV17InstancesSchema.optional(),
	surfaceInstanceCollections: ExportV17EnabledCollectionsSchema.optional(),
	imageLibrary: ExportV17ImageLibrarySchema.optional(),
	imageLibraryCollections: ExportV17EmptyCollectionsSchema.optional(),
})

export const ExportV17PageModelSchema = z.object({
	...exportV17Base,
	type: z.literal('page'),
	page: ExportV17PageContentSchema,
	instances: ExportV17InstancesSchema.optional(),
	connectionCollections: ExportV17EnabledCollectionsSchema.optional(),
	/** The number of the page it was exported from */
	oldPageNumber: z.number().optional(),
	imageLibrary: ExportV17ImageLibrarySchema.optional(),
	imageLibraryCollections: ExportV17EmptyCollectionsSchema.optional(),
})

export const ExportV17TriggersListSchema = z.object({
	...exportV17Base,
	type: z.literal('trigger_list'),
	triggers: z.record(z.string(), ExportV17TriggerContentSchema).default(() => ({})),
	triggerCollections: ExportV17EnabledCollectionsSchema.optional(),
	instances: ExportV17InstancesSchema.optional(),
	connectionCollections: ExportV17EnabledCollectionsSchema.optional(),
	imageLibrary: ExportV17ImageLibrarySchema.optional(),
	imageLibraryCollections: ExportV17EmptyCollectionsSchema.optional(),
})

export const SomeExportV17Schema = z.discriminatedUnion('type', [
	ExportV17FullSchema,
	ExportV17PageModelSchema,
	ExportV17TriggersListSchema,
])
