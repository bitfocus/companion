import z from 'zod'
import { elementSchemas } from '@companion-app/shared/Graphics/ElementPropertiesSchemas.js'
import {
	getActionSetsInOrder,
	type ActionSetId,
	type SomeActionSetModel,
} from '@companion-app/shared/Model/ActionModel.js'
import type { LayeredButtonOptions, NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import {
	EntityModelType,
	zodRawStoreResult,
	type ActionEntityModel,
	type FeedbackEntityModel,
	type RawStoreResult,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionableOptionsObject } from '@companion-app/shared/Model/Options.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import { ButtonGraphicsElementUsage, parseCompositeElementOptionKey } from '@companion-app/shared/Model/StyleModel.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { IPageStore } from '../../Page/Store.js'
import type { EditableEntityListPool } from '../Entities/EntityListPoolEditingMixin.js'
import type { SomeControl } from '../IControlFragments.js'
import {
	ACTION_SET_ID_DESCRIPTION,
	ExpressionOrValueSchema,
	getEditableButtonOptions,
	getEditableElementTree,
	getEditableEntities,
	getEditableSteps,
	toApiActionSetId,
	type ExpressionOrValueResponse,
} from './ButtonsContext.js'
import { getRestApiButtonType, RestApiButtonTypeSchema } from './ButtonType.js'

export const ButtonLocationSchema = z
	.object({
		pageId: z.string().describe('Unique page id.').meta({ example: 'ggmHXCUQ0RRXUwEr8HHtQ' }),
		row: z.number().describe('Row of the button on the page.').meta({ example: 0 }),
		column: z.number().describe('Column of the button on the page.').meta({ example: 1 }),
	})
	.meta({ id: 'ButtonLocation' })

const OptionValuesResponseSchema = z
	.record(z.string(), ExpressionOrValueSchema)
	.describe('Option values, keyed by option id, as listed by the definitions endpoints.')
	.meta({ example: { input: { isExpression: false, value: 1 } } })

export const StoreResultSchema = zodRawStoreResult
	.describe(
		'A variable to write a value to: a "custom-variable" by name, a "local-variable" of the button at a location, or a "page-variable" of a page.'
	)
	.meta({ id: 'ActionStoreResult' })

interface EntityResponseBase {
	id: string
	connectionId: string
	definitionId: string
	enabled: boolean
	headline: string | null
	options: Record<string, ExpressionOrValueResponse>
	children: Record<string, EntityResponse[]> | null
}

export interface ActionResponse extends EntityResponseBase {
	type: 'action'
	storeResult: RawStoreResult | null
	outputTargets: Record<string, RawStoreResult> | null
}

export interface FeedbackResponse extends EntityResponseBase {
	type: 'feedback'
	isInverted: ExpressionOrValueResponse | null
	variableName: string | null
	styleOverrides: StyleOverrideResponse[]
}

export type EntityResponse = ActionResponse | FeedbackResponse

const entityResponseBaseShape = {
	id: z.string().describe('Unique id within the button.').meta({ example: 'Ys0bqVZ1kKUlH2hSmmT6m' }),
	connectionId: z
		.string()
		.describe('Id of the connection it belongs to, or "internal" for a built-in one.')
		.meta({ example: 'KJA1isEECHRDBTFjx-7tf' }),
	definitionId: z
		.string()
		.describe('Definition id, as listed by the definitions endpoints.')
		.meta({ example: 'program' }),
	enabled: z.boolean().describe('Whether it is used. A disabled action is skipped.').meta({ example: true }),
	headline: z.string().nullable().describe('Custom name, shown in place of its definition label.'),
	options: OptionValuesResponseSchema,
	children: z
		.record(z.string(), z.array(z.lazy((): z.ZodType<EntityResponse> => EntityResponseSchema)))
		.nullable()
		.describe('Children by group, for the internal actions which contain others, such as "Logic: If statement".'),
}

export const ActionResponseSchema: z.ZodType<ActionResponse> = z
	.object({
		type: z.literal('action'),
		...entityResponseBaseShape,
		storeResult: StoreResultSchema.nullable().describe(
			'For an action which gives a result, where the result is written. Null when it is not written.'
		),
		outputTargets: z
			.record(z.string(), StoreResultSchema)
			.nullable()
			.describe('For an action which runs a custom action, where each of its outputs is written, by output id.'),
	})
	.meta({ id: 'ButtonAction' })

export const StyleOverrideSchema = z
	.object({
		id: z.string().describe('Id of the override within the feedback.').meta({ example: 'kE3pVq0Jb1Xc8sLm2NwRt' }),
		elementId: z.string().describe('Id of the style element it changes.').meta({ example: 'text0' }),
		property: z.string().describe('Property of the element it changes.').meta({ example: 'color' }),
		value: ExpressionOrValueSchema.describe('The value the property has while the feedback is active.').meta({
			example: { isExpression: false, value: 'rgba(255, 0, 0, 1)' },
		}),
	})
	.meta({ id: 'ButtonFeedbackStyleOverride' })

export type StyleOverrideResponse = z.infer<typeof StyleOverrideSchema>

export const FeedbackResponseSchema: z.ZodType<FeedbackResponse> = z
	.object({
		type: z.literal('feedback'),
		...entityResponseBaseShape,
		isInverted: ExpressionOrValueSchema.nullable().describe(
			'For a boolean feedback, whether its value is inverted. Null when it is not set.'
		),
		variableName: z
			.string()
			.nullable()
			.describe('For a local variable, the name its value is given as. Null when it has none.')
			.meta({ example: null }),
		styleOverrides: z
			.array(StyleOverrideSchema)
			.describe('For a feedback of a button, how it changes the style of the button while it is active.'),
	})
	.meta({ id: 'ButtonFeedback' })

export const EntityResponseSchema: z.ZodType<EntityResponse> = z
	.union([ActionResponseSchema, FeedbackResponseSchema])
	.describe(
		'An action, or a feedback, such as a condition inside an action like the "When True" group of "Logic: If statement".'
	)
	.meta({ id: 'ButtonEntity' })

type StyleElementType = keyof typeof elementSchemas

const StyleElementTypeSchema = z
	.enum(Object.keys(elementSchemas) as [StyleElementType, ...StyleElementType[]])
	.describe('Element type. More types may be added in future.')
	.meta({ id: 'ButtonStyleElementType', example: 'text' })

const StyleElementUsageSchema = z
	.enum(ButtonGraphicsElementUsage)
	.describe('What the element is used for when a legacy style is applied.')
	.meta({ id: 'ButtonStyleElementUsage', example: ButtonGraphicsElementUsage.Automatic })

export interface StyleElementResponse {
	id: string
	type: StyleElementType
	name: string
	usage: ButtonGraphicsElementUsage
	connectionId: string | null
	elementId: string | null
	options: Record<string, unknown>
	children: StyleElementResponse[] | null
}

export const StyleElementResponseSchema: z.ZodType<StyleElementResponse> = z
	.object({
		id: z.string().describe('Unique element id within the button.').meta({ example: 'text0' }),
		type: StyleElementTypeSchema,
		name: z.string().describe('Display name of the element.').meta({ example: 'Text' }),
		usage: StyleElementUsageSchema,
		connectionId: z
			.string()
			.nullable()
			.describe('For a composite element, the id of the connection that provides it. Null for the other types.')
			.meta({ example: null }),
		elementId: z
			.string()
			.nullable()
			.describe('For a composite element, its id within the connection. Null for the other types.')
			.meta({ example: null }),
		options: z
			.record(z.string(), z.unknown())
			.describe(
				'Properties of the element, keyed by property id. Most are an ExpressionOrValue. The properties of each type are listed by `GET /definitions/v1/elements/internal/{type}`, and those of a composite element by `GET /definitions/v1/elements/{connectionId}/{elementId}`.'
			)
			.meta({ example: { text: { isExpression: false, value: 'CAM 1' } } }),
		children: z
			.array(z.lazy(() => StyleElementResponseSchema))
			.nullable()
			.describe('Elements inside this one, for a group.'),
	})
	.meta({ id: 'ButtonStyleElement' })

export const ActionSetResponseSchema = z
	.object({
		id: z
			.union([
				z.enum(['down', 'up', 'rotate-left', 'rotate-right']),
				// How a number of milliseconds is written in JSON
				z.string().regex(/^-?\d+(\.\d+)?(e[+-]\d+)?$/),
			])
			.describe(ACTION_SET_ID_DESCRIPTION)
			.meta({ id: 'ButtonActionSetId', example: 'down' }),
		runWhileHeld: z
			.boolean()
			.nullable()
			.describe(
				'For a held set, whether it runs as soon as the button has been held long enough, rather than on release. Null for other sets.'
			),
		controlEvents: z
			.boolean()
			.nullable()
			.describe('Whether a surface pressing the button is told about the set running. Null for the rotation sets.'),
		actions: z.array(EntityResponseSchema).describe('Actions in the set, in the order they run.'),
	})
	.meta({ id: 'ButtonActionSet' })

export type ActionSetResponse = z.infer<typeof ActionSetResponseSchema>

export const StepResponseSchema = z
	.object({
		id: z
			.string()
			.describe('Step id: a whole number, as a string. A button starts with step "0".')
			.meta({ example: '0' }),
		name: z.string().nullable().describe('Name of the step, or null if it has none.').meta({ example: 'Live' }),
		actionSets: z
			.array(ActionSetResponseSchema)
			.describe('Action sets of the step: press, release, rotation when it is enabled, then the held sets.'),
	})
	.meta({ id: 'ButtonStep' })

export type StepResponse = z.infer<typeof StepResponseSchema>

export const PressSetExample: ActionSetResponse = { id: 'down', runWhileHeld: null, controlEvents: true, actions: [] }
export const ReleaseSetExample: ActionSetResponse = { id: 'up', runWhileHeld: null, controlEvents: true, actions: [] }
export const HeldSetExample: ActionSetResponse = { id: '1000', runWhileHeld: false, controlEvents: true, actions: [] }

export const EmptyStepExample: StepResponse = {
	id: '0',
	name: null,
	actionSets: [PressSetExample, ReleaseSetExample],
}

export const ProgramActionExample: ActionResponse = {
	type: 'action',
	id: 'Ys0bqVZ1kKUlH2hSmmT6m',
	connectionId: 'KJA1isEECHRDBTFjx-7tf',
	definitionId: 'program',
	enabled: true,
	headline: null,
	options: { input: { isExpression: false, value: 1 } },
	storeResult: null,
	outputTargets: null,
	children: null,
}

export const TextElementExample: StyleElementResponse = {
	id: 'text0',
	type: 'text',
	name: 'Text',
	usage: ButtonGraphicsElementUsage.Automatic,
	connectionId: null,
	elementId: null,
	options: { text: { isExpression: false, value: 'CAM 1' } },
	children: null,
}

export const ButtonOptionsSchema = z
	.object({
		stepProgression: z
			.enum(['auto', 'manual', 'expression'])
			.describe(
				'How the button moves between its steps: "auto" to the next on each press, "manual" only by actions, "expression" to the step `stepExpression` gives.'
			),
		stepExpression: z
			.string()
			.describe('For "expression" progression, an expression giving the number of the step to run, from 1.'),
		rotaryActions: z.boolean().describe('Whether the button has rotation action sets, run by an encoder.'),
		notes: z.string().describe('Notes about the button, shown in the editor.'),
	})
	.meta({ id: 'ButtonOptions' })

export type ButtonOptionsResponse = z.infer<typeof ButtonOptionsSchema>

export const ButtonResponseExample: ButtonResponse = {
	id: 'bank:4kZ3cS6pXyIb2xUuDqQvH',
	type: 'button',
	location: { pageId: 'ggmHXCUQ0RRXUwEr8HHtQ', row: 0, column: 1 },
	options: { stepProgression: 'auto', stepExpression: '', rotaryActions: false, notes: '' },
	style: {
		elements: [
			{
				id: 'canvas',
				type: 'canvas',
				name: 'Canvas',
				usage: ButtonGraphicsElementUsage.Automatic,
				connectionId: null,
				elementId: null,
				options: { decoration: { isExpression: false, value: 'default' } },
				children: null,
			},
			TextElementExample,
		],
	},
	steps: [
		{
			...EmptyStepExample,
			actionSets: [{ ...PressSetExample, actions: [ProgramActionExample] }, ReleaseSetExample],
		},
	],
	feedbacks: [],
	localVariables: [],
}

export const ButtonResponseSchema = z
	.object({
		id: z.string().describe('Unique control id of the button.').meta({ example: 'bank:4kZ3cS6pXyIb2xUuDqQvH' }),
		type: RestApiButtonTypeSchema,
		location: ButtonLocationSchema.nullable().describe('Where the button is placed, or null if it is not on a page.'),
		options: ButtonOptionsSchema.nullable().describe(
			'Options of the button, or null for a type of button without them.'
		),
		style: z
			.object({
				elements: z.array(StyleElementResponseSchema).describe('Style elements, from the bottom layer up.'),
			})
			.nullable()
			.describe('Style of the button, or null for a type of button whose style can not be edited.'),
		steps: z
			.array(StepResponseSchema)
			.nullable()
			.describe(
				'Steps of the button with their actions, or null for a type of button whose actions can not be edited.'
			),
		feedbacks: z
			.array(FeedbackResponseSchema)
			.nullable()
			.describe('Feedbacks of the button, or null for a type of button whose feedbacks can not be edited.'),
		localVariables: z
			.array(FeedbackResponseSchema)
			.nullable()
			.describe(
				'Local variables of the button, which are feedbacks with a name, or null for a type of button whose local variables can not be edited.'
			),
	})
	.meta({ id: 'Button' })

export type ButtonResponse = z.infer<typeof ButtonResponseSchema>

function buildOptionsResponse(options: ExpressionableOptionsObject): Record<string, ExpressionOrValueResponse> {
	const result: Record<string, ExpressionOrValueResponse> = {}
	for (const [key, value] of Object.entries(options)) {
		if (value) result[key] = value
	}
	return result
}

function buildChildrenResponse(entity: SomeEntityModel): Record<string, EntityResponse[]> | null {
	// A stored entity has an empty object where a new one has none, so both read as null
	if (!entity.children || Object.keys(entity.children).length === 0) return null

	const children: Record<string, EntityResponse[]> = {}
	for (const [group, groupChildren] of Object.entries(entity.children)) {
		children[group] = (groupChildren ?? []).map(buildEntityResponse)
	}
	return children
}

function buildActionResponse(action: ActionEntityModel): ActionResponse {
	return {
		type: 'action',
		id: action.id,
		connectionId: action.connectionId,
		definitionId: action.definitionId,
		enabled: !action.disabled,
		headline: action.headline || null,
		options: buildOptionsResponse(action.options),
		storeResult: action.storeResult ?? null,
		outputTargets: action.outputTargets && Object.keys(action.outputTargets).length > 0 ? action.outputTargets : null,
		children: buildChildrenResponse(action),
	}
}

function buildFeedbackResponse(feedback: FeedbackEntityModel): FeedbackResponse {
	return {
		type: 'feedback',
		id: feedback.id,
		connectionId: feedback.connectionId,
		definitionId: feedback.definitionId,
		enabled: !feedback.disabled,
		headline: feedback.headline || null,
		options: buildOptionsResponse(feedback.options),
		isInverted: feedback.isInverted ?? null,
		variableName: feedback.variableName || null,
		styleOverrides: (feedback.styleOverrides ?? []).map((override) => ({
			id: override.overrideId,
			elementId: override.elementId,
			property: override.elementProperty,
			value: override.override,
		})),
		children: buildChildrenResponse(feedback),
	}
}

export function buildEntityResponse(entity: SomeEntityModel): EntityResponse {
	switch (entity.type) {
		case EntityModelType.Action:
			return buildActionResponse(entity)
		case EntityModelType.Feedback:
			return buildFeedbackResponse(entity)
		default:
			assertNever(entity)
			throw new Error(`Unknown entity type: ${(entity as SomeEntityModel).type}`)
	}
}

/** The properties of an element which the web UI edits: the fields of its type, and those of a composite element */
function getStyleElementOptions(element: SomeButtonGraphicsElement): Record<string, unknown> {
	const properties = element as unknown as Record<string, unknown>
	const options: Record<string, unknown> = {}
	for (const section of elementSchemas[element.type]) {
		for (const field of section.fields) {
			if (Object.hasOwn(properties, field.id)) options[field.id] = properties[field.id]
		}
	}
	if (element.type === 'composite') {
		for (const [key, value] of Object.entries(element)) {
			if (parseCompositeElementOptionKey(key) !== null) options[key] = value
		}
	}
	return options
}

export function buildStyleElementResponse(element: SomeButtonGraphicsElement): StyleElementResponse {
	return {
		id: element.id,
		type: element.type,
		name: element.name,
		usage: element.usage,
		connectionId: element.type === 'composite' ? element.connectionId : null,
		elementId: element.type === 'composite' ? element.elementId : null,
		options: getStyleElementOptions(element),
		children: element.type === 'group' ? element.children.map(buildStyleElementResponse) : null,
	}
}

export function buildActionSetResponse(setId: ActionSetId, set: SomeActionSetModel): ActionSetResponse {
	return {
		id: toApiActionSetId(setId),
		runWhileHeld: set.type === 'duration' ? set.runWhileHeld : null,
		controlEvents: set.type === 'rotate' ? null : set.controlEvents,
		actions: set.actions.map(buildEntityResponse),
	}
}

export function buildStepResponse(stepId: string, step: NormalButtonSteps[string]): StepResponse {
	return {
		id: stepId,
		name: step.options.name || null,
		actionSets: getActionSetsInOrder(step.action_sets).map(([setId, set]) => buildActionSetResponse(setId, set)),
	}
}

function buildButtonOptionsResponse(options: LayeredButtonOptions): ButtonOptionsResponse {
	return {
		stepProgression: options.stepProgression,
		stepExpression: options.stepExpression,
		rotaryActions: options.rotaryActions,
		notes: options.notes,
	}
}

/** The feedbacks of a list of a button, or null if it does not have the list */
function buildFeedbackListResponse(
	pool: EditableEntityListPool | null,
	listId: 'feedbacks' | 'local-variables'
): FeedbackResponse[] | null {
	if (!pool?.hasEntityList(listId)) return null
	return pool
		.getAllEntitiesInList(listId)
		.map((entity) => entity.asEntityModel())
		.filter((entity) => entity.type === EntityModelType.Feedback)
		.map(buildFeedbackResponse)
}

export function buildButtonResponse(control: SomeControl, pageStore: IPageStore): ButtonResponse {
	const location = pageStore.getLocationOfControlId(control.controlId)
	const pageId = location ? pageStore.getPageId(location.pageNumber) : undefined

	const style = getEditableElementTree(control)
	const options = getEditableButtonOptions(control)
	const stepsEditor = getEditableSteps(control)
	const entities = getEditableEntities(control)

	return ButtonResponseSchema.parse({
		id: control.controlId,
		type: getRestApiButtonType(control),
		location: location && pageId ? { pageId, row: location.row, column: location.column } : null,
		options: options ? buildButtonOptionsResponse(options.options) : null,
		style: style ? { elements: style.control.layeredStyleGetElements().map(buildStyleElementResponse) } : null,
		steps: stepsEditor
			? Object.entries(stepsEditor.asNormalButtonSteps()).map(([stepId, step]) => buildStepResponse(stepId, step))
			: null,
		feedbacks: buildFeedbackListResponse(entities, 'feedbacks'),
		localVariables: buildFeedbackListResponse(entities, 'local-variables'),
	} satisfies ButtonResponse)
}
