import { nanoid } from 'nanoid'
import z from 'zod'
import { ParseControlId } from '@companion-app/shared/ControlId.js'
import {
	EntityModelType,
	FeedbackEntitySubType,
	type EntityOwner,
	type FeedbackEntityStyleOverride,
	type RawStoreResult,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import { ExpressionOrBooleanSchema, type ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { prefixErrors, validateEntityValues } from '@companion-app/shared/ValidateEntityValues.js'
import { validateStyleElementValues } from '@companion-app/shared/ValidateOptionValues.js'
import type { InstanceDefinitions, NewEntity } from '../../Instance/Definitions.js'
import { InvalidValuesError } from '../../Resources/UserError.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { createSuccessSchema, errorResponses, successResponse } from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { ControlEntityInstance } from '../Entities/EntityInstance.js'
import type { EditableEntityListPool } from '../Entities/EntityListPoolEditingMixin.js'
import type { SomeControl } from '../IControlFragments.js'
import {
	buildEntityResponse,
	EntityResponseSchema,
	ProgramActionExample,
	StoreResultSchema,
	type EntityResponse,
} from './ButtonResponse.js'
import {
	actionSetParams,
	asExpressionOrValue,
	asOptionValues,
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	conflictResponse,
	controlIdParam,
	defineButtonsEndpointSpec,
	ExpressionOrValueSchema,
	fromApiActionSetId,
	getButton,
	getEditableElementTree,
	getEditableEntities,
	getEditableSteps,
	getInsertPosition,
	insertPositionQueryShape,
	OptionValuesSchema,
	unprocessableResponse,
	type ButtonsEndpointContext,
	type ExpressionOrValueResponse,
} from './ButtonsContext.js'

interface StyleOverrideBody {
	id?: string
	elementId: string
	property: string
	value: ExpressionOrValueResponse
}

interface EntityCreateBodyBase {
	connectionId: string
	definitionId: string
	options?: Record<string, ExpressionOrValueResponse>
	enabled?: boolean
	headline?: string
	children?: Record<string, EntityCreateBody[]>
}

interface ActionCreateBody extends EntityCreateBodyBase {
	type: 'action'
	storeResult?: RawStoreResult | null
	outputTargets?: Record<string, RawStoreResult>
}

interface FeedbackCreateBody extends EntityCreateBodyBase {
	type: 'feedback'
	isInverted?: ExpressionOrValue<boolean> | null
	variableName?: string
	styleOverrides?: StyleOverrideBody[]
}

type EntityCreateBody = ActionCreateBody | FeedbackCreateBody

const StyleOverrideBodySchema: z.ZodType<StyleOverrideBody> = z
	.object({
		id: z.string().optional().describe('Id of an override to change. Left out for a new one.'),
		elementId: z.string().describe('Id of the style element to change.').meta({ example: 'text0' }),
		property: z.string().describe('Property of the element to change.').meta({ example: 'color' }),
		value: ExpressionOrValueSchema.describe('The value the property has while the feedback is active.').meta({
			example: { isExpression: false, value: 'rgba(255, 0, 0, 1)' },
		}),
	})
	.strict()
	.meta({ id: 'ButtonFeedbackStyleOverrideBody' })

const STYLE_OVERRIDES_DESCRIPTION =
	'For a boolean feedback of a button, how it changes the style of the button while it is active. Defaults to the style of its definition, on the elements used for text and colour.'

/** The fields of a new action or feedback, as it is read back without its id */
const entityCreateBodyBaseShape = {
	connectionId: z
		.string()
		.describe('Id of the connection it belongs to, or "internal" for a built-in one.')
		.meta({ example: 'KJA1isEECHRDBTFjx-7tf' }),
	definitionId: z
		.string()
		.describe('Definition id, as listed by the definitions endpoints.')
		.meta({ example: 'program' }),
	options: OptionValuesSchema.optional()
		.describe('Option values. Options that are left out get their default.')
		.meta({ example: { input: { isExpression: false, value: 2 } } }),
	enabled: z.boolean().optional().describe('Set false to skip it. Defaults to true.'),
	headline: z.string().optional().describe('Custom name, shown in place of its definition label. Defaults to none.'),
	children: z
		.record(z.string(), z.array(z.lazy((): z.ZodType<EntityCreateBody> => EntityCreateBodySchema)))
		.optional()
		.describe(
			'Children to create in its groups, by group id. Only some internal entities have groups, such as "Logic: If statement", as listed by the definitions endpoints.'
		),
}

const ActionCreateBodySchema = z
	.object({
		type: z.literal('action'),
		...entityCreateBodyBaseShape,
		storeResult: StoreResultSchema.nullable()
			.optional()
			.describe('For an action which gives a result, where to write the result. Defaults to not writing it.'),
		outputTargets: z
			.record(z.string(), StoreResultSchema)
			.optional()
			.describe('For an action which runs a custom action, where to write each of its outputs, by output id.'),
	})
	.strict()
	.meta({ id: 'ButtonActionCreate' })

const FeedbackCreateBodySchema = z
	.object({
		type: z.literal('feedback'),
		...entityCreateBodyBaseShape,
		isInverted: ExpressionOrBooleanSchema.nullable()
			.optional()
			.describe('For a boolean feedback, whether to invert its value. Defaults to not inverted.'),
		variableName: z
			.string()
			.optional()
			.describe('For a local variable, the name to give its value. Defaults to none.')
			.meta({ example: 'level' }),
		styleOverrides: z.array(StyleOverrideBodySchema).optional().describe(STYLE_OVERRIDES_DESCRIPTION),
	})
	.strict()
	.meta({ id: 'ButtonFeedbackCreate' })

const EntityCreateBodySchema: z.ZodType<EntityCreateBody> = z
	.discriminatedUnion('type', [ActionCreateBodySchema, FeedbackCreateBodySchema])
	.describe('An action or feedback. Which are allowed depends on the list, and the group of the entity it is in.')
	.meta({ id: 'ButtonEntityCreate' })

const entityPlacementQuery = z.object({
	parentId: z
		.string()
		.optional()
		.describe('To place it in a group of another entity: the id of that entity. Needs `childGroup`.'),
	childGroup: z.string().optional().describe('The id of the group of `parentId` to place it in.'),
	...insertPositionQueryShape('entity', 'at the start', 'at the end'),
})

/** A sanity bound on how many entities one request creates. Far above any real list */
const MAX_NEW_ENTITIES = 1000

const EntityPatchBodySchema = z
	.object({
		options: OptionValuesSchema.optional()
			.describe('Option values to change. Options that are left out keep their value.')
			.meta({ example: { input: { isExpression: false, value: 3 } } }),
		enabled: z.boolean().optional().describe('Set false to skip it.'),
		headline: z.string().optional().describe('Custom name. An empty string removes it.'),
		storeResult: StoreResultSchema.nullable()
			.optional()
			.describe('For an action which gives a result, where to write the result. Null to stop writing it.'),
		outputTargets: z
			.record(z.string(), StoreResultSchema.nullable())
			.optional()
			.describe(
				'For an action which runs a custom action, where to write its outputs, by output id. Null to stop writing one. Outputs that are left out are not changed.'
			),
		isInverted: ExpressionOrBooleanSchema.optional().describe('For a boolean feedback, whether to invert its value.'),
		variableName: z.string().optional().describe('For a local variable, its name. An empty string removes it.'),
		styleOverrides: z
			.array(StyleOverrideBodySchema)
			.optional()
			.describe(
				'For a boolean feedback of a button, every way it changes the style of the button. Overrides which are left out are removed.'
			),
	})
	.strict()
	.refine((body) => Object.values(body).some((value) => value !== undefined), 'At least one field is required')

type EntityPatchBody = z.infer<typeof EntityPatchBodySchema>

const ProgramActionCreateExample: ActionCreateBody = {
	type: 'action',
	connectionId: 'KJA1isEECHRDBTFjx-7tf',
	definitionId: 'program',
	options: { input: { isExpression: false, value: 1 } },
}

/** A list of the entities of a button, which is edited through the same endpoints as the others */
interface EntityList<TParams extends z.ZodObject> {
	/** What it holds, for docs and errors, eg "action" */
	readonly noun: string
	readonly plural: string
	/** The path of the list, eg `/:controlId/feedbacks` */
	readonly path: string
	readonly params: TParams
	readonly entityParams: z.ZodObject
	/** What the top of the list holds, which replacing it takes */
	readonly entityBodySchema: z.ZodType<EntityCreateBody>
	readonly createExample: EntityCreateBody
	readonly entityExample: EntityResponse
	/** Whether its top level entities have a name, as variables */
	readonly hasVariableNames: boolean
	/** Whether its top level entities change the style of the button */
	readonly hasStyleOverrides: boolean
	/** The path of the list for a request */
	getPath(params: z.infer<TParams>): string
	/** The pool of the button and the list of it which the request is for */
	getList(
		control: SomeControl,
		params: z.infer<TParams>
	): { pool: EditableEntityListPool; listId: SomeSocketEntityLocation }
}

const entityIdParam = {
	entityId: z
		.string()
		.describe('Id of the entity, or of one inside another such as a condition of an action.')
		.meta({ example: 'Ys0bqVZ1kKUlH2hSmmT6m' }),
}

/** A list which a button may or may not have, such as its feedbacks */
function getNamedList(control: SomeControl, listId: 'feedbacks' | 'local-variables', plural: string) {
	const pool = getEditableEntities(control)
	if (!pool?.hasEntityList(listId)) throw RestApiError.conflict(`Button ${plural} can not be edited`)
	return { pool, listId }
}

const actionSetList: EntityList<typeof actionSetParams> = {
	noun: 'action',
	plural: 'actions',
	path: '/:controlId/steps/:stepId/action-sets/:setId/entities',
	params: actionSetParams,
	entityParams: actionSetParams.extend(entityIdParam),
	entityBodySchema: ActionCreateBodySchema,
	createExample: ProgramActionCreateExample,
	entityExample: ProgramActionExample,
	hasVariableNames: false,
	hasStyleOverrides: false,
	getPath: (params) => `/${params.controlId}/steps/${params.stepId}/action-sets/${params.setId}/entities`,
	getList: (control, params) => {
		const pool = getEditableEntities(control)
		if (!pool || !getEditableSteps(control)) throw RestApiError.conflict('Button actions can not be edited')

		const setId = fromApiActionSetId(params.setId)
		const listId = setId !== null ? { stepId: params.stepId, setId } : null
		if (!listId || !pool.hasEntityList(listId)) throw RestApiError.notFound('Action set not found')

		return { pool, listId }
	},
}

const TallyFeedbackCreateExample: FeedbackCreateBody = {
	type: 'feedback',
	connectionId: 'KJA1isEECHRDBTFjx-7tf',
	definitionId: 'tally',
	options: { input: { isExpression: false, value: 1 } },
}

const TallyFeedbackExample: EntityResponse = {
	type: 'feedback',
	id: 'Hq3Ns8kWm0cPz1VtR6yXb',
	connectionId: 'KJA1isEECHRDBTFjx-7tf',
	definitionId: 'tally',
	enabled: true,
	headline: null,
	options: { input: { isExpression: false, value: 1 } },
	isInverted: { isExpression: false, value: false },
	variableName: null,
	styleOverrides: [
		{
			id: 'kE3pVq0Jb1Xc8sLm2NwRt',
			elementId: 'box0',
			property: 'color',
			value: { isExpression: false, value: 'rgba(255, 0, 0, 1)' },
		},
	],
	children: null,
}

const feedbackList: EntityList<typeof controlIdParam> = {
	noun: 'feedback',
	plural: 'feedbacks',
	path: '/:controlId/feedbacks',
	params: controlIdParam,
	entityParams: controlIdParam.extend(entityIdParam),
	entityBodySchema: FeedbackCreateBodySchema,
	createExample: TallyFeedbackCreateExample,
	entityExample: TallyFeedbackExample,
	hasVariableNames: false,
	hasStyleOverrides: true,
	getPath: (params) => `/${params.controlId}/feedbacks`,
	getList: (control) => getNamedList(control, 'feedbacks', 'feedbacks'),
}

const localVariableList: EntityList<typeof controlIdParam> = {
	noun: 'local variable',
	plural: 'local variables',
	path: '/:controlId/local-variables',
	params: controlIdParam,
	entityParams: controlIdParam.extend(entityIdParam),
	entityBodySchema: FeedbackCreateBodySchema,
	createExample: { ...TallyFeedbackCreateExample, definitionId: 'level', variableName: 'level' },
	entityExample: { ...TallyFeedbackExample, definitionId: 'level', variableName: 'level', styleOverrides: [] },
	hasVariableNames: true,
	hasStyleOverrides: false,
	getPath: (params) => `/${params.controlId}/local-variables`,
	getList: (control) => getNamedList(control, 'local-variables', 'local variables'),
}

function findEntity(pool: EditableEntityListPool, listId: SomeSocketEntityLocation, id: string): ControlEntityInstance {
	const entity = pool.findEntityInList(listId, id)
	if (!entity) throw RestApiError.notFound('Entity not found')
	return entity
}

function countEntities(bodies: EntityCreateBody[]): number {
	return bodies.reduce((count, body) => count + 1 + countEntities(Object.values(body.children ?? {}).flat()), 0)
}

function toStyleOverride(override: StyleOverrideBody): FeedbackEntityStyleOverride {
	return {
		overrideId: override.id ?? nanoid(),
		elementId: override.elementId,
		elementProperty: override.property,
		override: asExpressionOrValue(override.value),
	}
}

function toNewEntity(body: EntityCreateBody): NewEntity {
	const base = {
		connectionId: body.connectionId,
		definitionId: body.definitionId,
		options: body.options && asOptionValues(body.options),
		disabled: body.enabled === false,
		headline: body.headline,
		children:
			body.children &&
			Object.fromEntries(
				Object.entries(body.children).map(([groupId, children]) => [groupId, children.map(toNewEntity)])
			),
	}

	switch (body.type) {
		case 'action':
			return {
				...base,
				type: EntityModelType.Action,
				storeResult: body.storeResult ?? undefined,
				outputTargets: body.outputTargets,
			}
		case 'feedback':
			return {
				...base,
				type: EntityModelType.Feedback,
				isInverted: body.isInverted ?? undefined,
				variableName: body.variableName,
				styleOverrides: body.styleOverrides?.map(toStyleOverride),
			}
		default:
			assertNever(body)
			throw new Error('Unknown entity type')
	}
}

/**
 * Check the fields which only the top of some lists have, such as the style overrides of a feedback of a button.
 * Errors are keyed by the field
 */
function checkListFields(
	definitions: InstanceDefinitions,
	control: SomeControl,
	list: EntityList<z.ZodObject>,
	atTop: boolean,
	entity: { type: EntityModelType; connectionId: string; definitionId: string },
	values: { variableName?: string; styleOverrides?: StyleOverrideBody[] }
): Record<string, string> {
	const errors: Record<string, string> = {}
	if (values.variableName !== undefined && !(atTop && list.hasVariableNames)) {
		errors.variableName = 'Only a local variable has a name'
	}
	if (values.styleOverrides !== undefined) {
		if (!(atTop && list.hasStyleOverrides)) {
			errors.styleOverrides = 'Only a feedback of a button can change its style'
		} else {
			Object.assign(errors, checkStyleOverrides(definitions, control, entity, values.styleOverrides))
		}
	}
	return errors
}

/** Check how a feedback changes the style of a button, against its definition and the elements of the button */
function checkStyleOverrides(
	definitions: InstanceDefinitions,
	control: SomeControl,
	entity: { type: EntityModelType; connectionId: string; definitionId: string },
	overrides: StyleOverrideBody[]
): Record<string, string> {
	const definition = definitions.getEntityDefinition(entity.type, entity.connectionId, entity.definitionId)
	// The overrides of other feedbacks name the values of the feedback, not of the style, so are not offered
	if (
		definition?.entityType !== EntityModelType.Feedback ||
		definition.feedbackType !== FeedbackEntitySubType.Boolean ||
		definition.feedbackDisableStyleOverrides ||
		definition.feedbackStyleOverridesUnsupported
	) {
		return { styleOverrides: 'Only a boolean feedback can change the style here' }
	}

	const elementTree = getEditableElementTree(control)?.elementTree
	const errors: Record<string, string> = {}
	const ids = new Set<string>()
	overrides.forEach((override, index) => {
		if (override.id !== undefined) {
			if (ids.has(override.id)) errors[`styleOverrides.${index}.id`] = `Repeats the id "${override.id}"`
			ids.add(override.id)
		}

		const element = elementTree?.getElementById(override.elementId)
		if (!element) {
			errors[`styleOverrides.${index}.elementId`] = `Unknown style element "${override.elementId}"`
			return
		}

		let compositeOptions = null
		if (element.type === 'composite') {
			compositeOptions =
				definitions.getCompositeElementDefinition(element.connectionId, element.elementId)?.options ?? null
			if (!compositeOptions) {
				errors[`styleOverrides.${index}.elementId`] =
					`Definition of composite element "${element.elementId}" is not available. The connection must be running.`
				return
			}
		}

		const valueErrors = validateStyleElementValues(element, compositeOptions, {
			[override.property]: asExpressionOrValue(override.value),
		})
		Object.assign(errors, prefixErrors(`styleOverrides.${index}.`, valueErrors))
	})
	return errors
}

/** Check the fields of a new entity and its children which only some lists have. Errors are keyed by the field */
function checkNewListFields(
	definitions: InstanceDefinitions,
	control: SomeControl,
	list: EntityList<z.ZodObject>,
	atTop: boolean,
	body: EntityCreateBody
): Record<string, string> {
	const errors =
		body.type === 'feedback' ? checkListFields(definitions, control, list, atTop, toEntityRef(body), body) : {}
	for (const [groupId, children] of Object.entries(body.children ?? {})) {
		children.forEach((child, index) => {
			const childErrors = checkNewListFields(definitions, control, list, false, child)
			Object.assign(errors, prefixErrors(`children.${groupId}.${index}.`, childErrors))
		})
	}
	return errors
}

function toEntityRef(body: EntityCreateBody) {
	return {
		type: body.type === 'action' ? EntityModelType.Action : EntityModelType.Feedback,
		connectionId: body.connectionId,
		definitionId: body.definitionId,
	}
}

/**
 * Create the model of a new entity for a button. Its values are checked against its definition, and those of its
 * children
 * @param atTop Whether it goes at the top of the list, rather than in a group of another entity
 */
function createEntity(
	definitions: InstanceDefinitions,
	control: SomeControl,
	list: EntityList<z.ZodObject>,
	listId: SomeSocketEntityLocation,
	atTop: boolean,
	body: EntityCreateBody
): SomeEntityModel {
	const listErrors = checkNewListFields(definitions, control, list, atTop, body)
	if (Object.keys(listErrors).length > 0) throw new InvalidValuesError(`Invalid ${body.type}`, listErrors)

	// A new feedback of a layered button changes its style as the definition says, as one added in the web UI does
	const selectedElementIds =
		atTop && listId === 'feedbacks' && control.supportsLayeredStyle ? control.layeredStyleSelectedElementIds() : null

	const entity = definitions.createEntityItem(
		toNewEntity(body),
		ParseControlId(control.controlId)?.type ?? null,
		selectedElementIds
	)
	if (!entity) {
		throw new InvalidValuesError(`Invalid ${body.type}`, {
			definitionId: `Unknown ${body.type} "${body.definitionId}" for connection "${body.connectionId}". The connection must be running.`,
		})
	}
	return entity
}

/** The entity of a group of another one, from the query, or null for the top of the list */
function getOwner(query: z.infer<typeof entityPlacementQuery>): EntityOwner | null {
	if (query.parentId === undefined && query.childGroup === undefined) return null
	if (query.parentId === undefined || query.childGroup === undefined) {
		throw RestApiError.badRequest('`parentId` and `childGroup` must be given together')
	}
	return { parentId: query.parentId, childGroup: query.childGroup }
}

/** Check and apply a change to an entity, or one inside another. Nothing is changed if any of it is invalid */
function applyEntityPatch(
	definitions: InstanceDefinitions,
	control: SomeControl,
	list: EntityList<z.ZodObject>,
	pool: EditableEntityListPool,
	listId: SomeSocketEntityLocation,
	entity: ControlEntityInstance,
	body: EntityPatchBody
): void {
	// A condition inside an action is a feedback, so its definition is found by the entity's own type
	const definition = definitions.getEntityDefinition(entity.type, entity.connectionId, entity.definitionId)
	if (!definition) {
		throw RestApiError.conflict(
			`Definition of ${entity.type} "${entity.definitionId}" is not available. The connection must be running.`
		)
	}

	const atTop = pool.getAllEntitiesInList(listId).some((topEntity) => topEntity.id === entity.id)
	const options = body.options ? asOptionValues(body.options) : {}
	const errors = {
		...validateEntityValues(definition, {
			options,
			storeResult: body.storeResult,
			outputTargets: body.outputTargets,
			isInverted: body.isInverted,
			variableName: body.variableName,
		}),
		...checkListFields(definitions, control, list, atTop, entity, body),
	}
	const existingOverrideIds = new Set(entity.styleOverrides?.map((override) => override.overrideId))
	body.styleOverrides?.forEach((override, index) => {
		if (override.id !== undefined && !existingOverrideIds.has(override.id)) {
			errors[`styleOverrides.${index}.id`] = `Unknown override "${override.id}"`
		}
	})
	if (Object.keys(errors).length > 0) throw RestApiError.unprocessable(`Invalid ${entity.type}`, errors)

	// Everything is checked, so apply it all
	for (const [key, value] of Object.entries(options)) {
		pool.entitySetOption(listId, entity.id, key, value)
	}
	if (body.enabled !== undefined) pool.entityEnabled(listId, entity.id, body.enabled)
	if (body.headline !== undefined) pool.entityHeadline(listId, entity.id, body.headline)
	if (body.storeResult !== undefined) pool.entitySetRawStoreResult(listId, entity.id, body.storeResult ?? undefined)
	for (const [outputId, target] of Object.entries(body.outputTargets ?? {})) {
		pool.entitySetRawOutputTarget(listId, entity.id, outputId, target)
	}
	if (body.isInverted !== undefined) pool.entitySetInverted(listId, entity.id, body.isInverted)
	if (body.variableName !== undefined) pool.entitySetVariableName(listId, entity.id, body.variableName)
	if (body.styleOverrides !== undefined) {
		pool.entitySetStyleOverrides(listId, entity.id, body.styleOverrides.map(toStyleOverride))
	}
}

function articleFor(noun: string): string {
	return /^[aeiou]/.test(noun) ? 'an' : 'a'
}

function createEntityListEndpointSpecs<TParams extends z.ZodObject>(
	list: EntityList<TParams>
): RestEndpointSpec<ButtonsEndpointContext>[] {
	const anyList = list as unknown as EntityList<z.ZodObject>
	const getList = (control: SomeControl, params: unknown) => list.getList(control, params as z.infer<TParams>)
	const getPath = (params: unknown) => list.getPath(params as z.infer<TParams>)
	const a = articleFor(list.noun)

	const ReplaceBodySchema = z
		.object({
			entities: z
				.array(list.entityBodySchema)
				.describe(`The new ${list.plural}, in order. An empty list removes them all.`),
		})
		.strict()

	return [
		defineButtonsEndpointSpec(
			{
				method: 'post',
				path: list.path,
				scopes: ['write'],
				tags: BUTTONS_API_TAGS,
				summary: `Add ${a} ${list.noun}`,
				description: `Adds ${a} ${list.noun}, or an entity to a group of an entity which has them, with any children. Options that are not given get the default of the definition.`,
				request: { params: list.params, query: entityPlacementQuery, body: EntityCreateBodySchema },
				response: {
					status: 201,
					description: 'Added',
					schema: createSuccessSchema(EntityResponseSchema),
				},
				examples: {
					body: list.createExample,
					response: successResponse(list.entityExample),
				},
				extraResponses: { ...conflictResponse, ...unprocessableResponse },
				errorResponses,
			},
			({ controls, definitions }) => {
				return ({ params, query, body, basePath }) => {
					const control = getButton(controls, (params as { controlId: string }).controlId)
					const { pool, listId } = getList(control, params)
					const owner = getOwner(query)
					const position = getInsertPosition(query)

					if (countEntities([body]) > MAX_NEW_ENTITIES) {
						throw RestApiError.unprocessable(`At most ${MAX_NEW_ENTITIES} can be added at once`)
					}

					const newEntity = createEntity(definitions, control, anyList, listId, owner === null, body)
					if (!pool.entityInsert(listId, owner, position, newEntity)) {
						throw RestApiError.notFound('List not found')
					}

					// Adding it can fill in more, such as the child groups of an internal action
					const added = findEntity(pool, listId, newEntity.id)

					return {
						status: 201,
						location: `${basePath}${BUTTONS_API_BASE_PATH}${getPath(params)}/${newEntity.id}`,
						body: successResponse(buildEntityResponse(added.asEntityModel())),
					}
				}
			}
		),

		defineButtonsEndpointSpec(
			{
				method: 'put',
				path: list.path,
				scopes: ['write'],
				tags: BUTTONS_API_TAGS,
				summary: `Replace the ${list.plural}`,
				description: `Replaces every ${list.noun} in one change, such as to reorder them. Each is created new, with a new id. If any is invalid, nothing is changed.`,
				request: { params: list.params, body: ReplaceBodySchema },
				response: {
					status: 200,
					description: `The new ${list.plural}`,
					schema: createSuccessSchema(z.array(EntityResponseSchema)),
				},
				examples: {
					body: { entities: [list.createExample] },
					response: successResponse([list.entityExample]),
				},
				extraResponses: { ...conflictResponse, ...unprocessableResponse },
				errorResponses,
			},
			({ controls, definitions }) => {
				return ({ params, body }) => {
					const control = getButton(controls, (params as { controlId: string }).controlId)
					const { pool, listId } = getList(control, params)

					if (countEntities(body.entities) > MAX_NEW_ENTITIES) {
						throw RestApiError.unprocessable(`At most ${MAX_NEW_ENTITIES} can be added at once`)
					}

					// Check them all before changing anything
					const errors: Record<string, string> = {}
					const newEntities: SomeEntityModel[] = []
					body.entities.forEach((entity, index) => {
						try {
							newEntities.push(createEntity(definitions, control, anyList, listId, true, entity))
						} catch (e) {
							if (!(e instanceof InvalidValuesError)) throw e
							Object.assign(errors, prefixErrors(`entities.${index}.`, e.details))
						}
					})
					if (Object.keys(errors).length > 0) throw RestApiError.unprocessable(`Invalid ${list.plural}`, errors)

					// The same call the action recorder makes when it replaces the actions of a button
					if (!pool.entityReplaceAll(listId, newEntities)) throw RestApiError.notFound('List not found')

					const entities = pool
						.getAllEntitiesInList(listId)
						.map((entity) => buildEntityResponse(entity.asEntityModel()))
					return { body: successResponse(entities) }
				}
			}
		),

		defineButtonsEndpointSpec(
			{
				method: 'patch',
				path: `${list.path}/:entityId`,
				scopes: ['write'],
				tags: BUTTONS_API_TAGS,
				summary: `Update ${a} ${list.noun}`,
				description: `Changes ${a} ${list.noun}, or an entity inside one such as a condition in the "When True" group of "Logic: If statement". Only send what changes.`,
				request: { params: list.entityParams, body: EntityPatchBodySchema },
				response: {
					status: 200,
					description: 'Updated',
					schema: createSuccessSchema(EntityResponseSchema),
				},
				examples: {
					body: { options: { input: { isExpression: false, value: 3 } } },
					response: successResponse({
						...list.entityExample,
						options: { input: { isExpression: false, value: 3 } },
					} satisfies EntityResponse),
				},
				extraResponses: { ...conflictResponse, ...unprocessableResponse },
				errorResponses,
			},
			({ controls, definitions }) => {
				return ({ params, body }) => {
					const { controlId, entityId } = params as { controlId: string; entityId: string }
					const control = getButton(controls, controlId)
					const { pool, listId } = getList(control, params)
					const entity = findEntity(pool, listId, entityId)

					applyEntityPatch(definitions, control, anyList, pool, listId, entity, body)

					return { body: successResponse(buildEntityResponse(entity.asEntityModel())) }
				}
			}
		),

		defineButtonsEndpointSpec(
			{
				method: 'post',
				path: `${list.path}/:entityId/move`,
				scopes: ['write'],
				tags: BUTTONS_API_TAGS,
				summary: `Move ${a} ${list.noun}`,
				description: `Moves ${a} ${list.noun}, or an entity inside one, with any children, to another place among the ${list.plural}. With no query, it goes to the end of the top level.`,
				request: { params: list.entityParams, query: entityPlacementQuery },
				response: { status: 204, description: 'Moved' },
				extraResponses: conflictResponse,
				errorResponses,
			},
			({ controls }) => {
				return ({ params, query }) => {
					const { controlId, entityId } = params as { controlId: string; entityId: string }
					const { pool, listId } = getList(getButton(controls, controlId), params)

					pool.entityMove(listId, entityId, getOwner(query), getInsertPosition(query))
					return { status: 204 }
				}
			}
		),

		defineButtonsEndpointSpec(
			{
				method: 'delete',
				path: `${list.path}/:entityId`,
				scopes: ['write'],
				tags: BUTTONS_API_TAGS,
				summary: `Remove ${a} ${list.noun}`,
				description: `Removes ${a} ${list.noun}, or an entity inside one, with any children.`,
				request: { params: list.entityParams },
				response: { status: 204, description: 'Removed' },
				extraResponses: conflictResponse,
				errorResponses,
			},
			({ controls }) => {
				return ({ params }) => {
					const { controlId, entityId } = params as { controlId: string; entityId: string }
					const { pool, listId } = getList(getButton(controls, controlId), params)
					findEntity(pool, listId, entityId)

					if (!pool.entityRemove(listId, entityId)) throw RestApiError.notFound('Entity not found')
					return { status: 204 }
				}
			}
		),
	]
}

export const entityListEndpointSpecs: RestEndpointSpec<ButtonsEndpointContext>[] = [
	...createEntityListEndpointSpecs(actionSetList),
	...createEntityListEndpointSpecs(feedbackList),
	...createEntityListEndpointSpecs(localVariableList),
]
