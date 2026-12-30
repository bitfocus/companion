import z from 'zod'
import { ParseControlId } from '@companion-app/shared/ControlId.js'
import {
	EntityModelType,
	type EntityOwner,
	type RawStoreResult,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import { ExpressionOrBooleanSchema, type ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { prefixErrors, validateEntityValues } from '@companion-app/shared/ValidateEntityValues.js'
import type { InstanceDefinitions, NewEntity } from '../../Instance/Definitions.js'
import { InvalidValuesError } from '../../Resources/UserError.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { createSuccessSchema, errorResponses, successResponse } from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { ControlEntityInstance } from '../Entities/EntityInstance.js'
import type { EditableEntityListPool } from '../Entities/EntityListPoolEditingMixin.js'
import type { EntityInsertPosition } from '../Entities/Types.js'
import type { SomeControl } from '../IControlFragments.js'
import {
	buildEntityResponse,
	EntityResponseSchema,
	ProgramActionExample,
	StoreResultSchema,
	type ActionResponse,
} from './ButtonResponse.js'
import {
	actionSetEntityParams,
	actionSetParams,
	asOptionValues,
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	conflictResponse,
	defineButtonsEndpointSpec,
	fromApiActionSetId,
	getButton,
	getEditableEntities,
	getEditableSteps,
	OptionValuesSchema,
	unprocessableResponse,
	type ButtonsRestContext,
	type ExpressionOrValueResponse,
} from './ButtonsContext.js'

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
}

type EntityCreateBody = ActionCreateBody | FeedbackCreateBody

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
			'Children to create in its groups, by group id. Only some internal actions have groups, such as "Logic: If statement", as listed by the definitions endpoints.'
		),
}

const ActionCreateBodySchema: z.ZodType<ActionCreateBody> = z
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

const FeedbackCreateBodySchema: z.ZodType<FeedbackCreateBody> = z
	.object({
		type: z.literal('feedback'),
		...entityCreateBodyBaseShape,
		isInverted: ExpressionOrBooleanSchema.nullable()
			.optional()
			.describe('For a boolean feedback, whether to invert its value. Defaults to not inverted.'),
	})
	.strict()
	.meta({ id: 'ButtonFeedbackCreate' })

const EntityCreateBodySchema: z.ZodType<EntityCreateBody> = z
	.union([ActionCreateBodySchema, FeedbackCreateBodySchema])
	.describe('An action, or a feedback, which is only allowed in a group of an action which takes conditions.')
	.meta({ id: 'ButtonEntityCreate' })

const entityCreateQuery = z.object({
	parentId: z
		.string()
		.optional()
		.describe('To add it to a group of another entity: the id of that entity. Needs `childGroup`.'),
	childGroup: z.string().optional().describe('The id of the group of `parentId` to add it to.'),
	afterId: z
		.string()
		.optional()
		.describe('Add it right after this entity, which must be in the same group. Not with `beforeId`.'),
	beforeId: z
		.string()
		.optional()
		.describe(
			'Add it right before this entity, which must be in the same group, such as the first to add it at the start. Not with `afterId`. With neither, it is added at the end.'
		),
})

/** A sanity bound on how many entities one request creates. Far above any real action set */
const MAX_NEW_ENTITIES = 1000

const ActionsReplaceBodySchema = z
	.object({
		entities: z
			.array(ActionCreateBodySchema)
			.describe('The new actions of the set, in the order they run. An empty list removes every action.'),
	})
	.strict()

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
	})
	.strict()
	.refine((body) => Object.values(body).some((value) => value !== undefined), 'At least one field is required')

type EntityPatchBody = z.infer<typeof EntityPatchBodySchema>

const ProgramActionPatchedExample: ActionResponse = {
	...ProgramActionExample,
	options: { input: { isExpression: false, value: 3 } },
}

const ProgramActionCreateExample: ActionCreateBody = {
	type: 'action',
	connectionId: 'KJA1isEECHRDBTFjx-7tf',
	definitionId: 'program',
	options: { input: { isExpression: false, value: 1 } },
}

/** Resolve a button whose actions can be changed, and the action set addressed by the path */
function getEditableActionSet(
	controls: ButtonsRestContext['controls'],
	params: z.infer<typeof actionSetParams>
): { control: SomeControl; pool: EditableEntityListPool; listId: SomeSocketEntityLocation } {
	const control = getButton(controls, params.controlId)

	const pool = getEditableEntities(control)
	if (!pool || !getEditableSteps(control)) throw RestApiError.conflict('Button actions can not be edited')

	const setId = fromApiActionSetId(params.setId)
	const listId = setId !== null ? { stepId: params.stepId, setId } : null
	if (!listId || !pool.hasEntityList(listId)) throw RestApiError.notFound('Action set not found')

	return { control, pool, listId }
}

function findEntity(pool: EditableEntityListPool, listId: SomeSocketEntityLocation, id: string): ControlEntityInstance {
	const entity = pool.findEntityInList(listId, id)
	if (!entity) throw RestApiError.notFound('Entity not found')
	return entity
}

function countEntities(bodies: EntityCreateBody[]): number {
	return bodies.reduce((count, body) => count + 1 + countEntities(Object.values(body.children ?? {}).flat()), 0)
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
			return { ...base, type: EntityModelType.Feedback, isInverted: body.isInverted ?? undefined }
		default:
			assertNever(body)
			throw new Error('Unknown entity type')
	}
}

/** Create the model of a new entity for a button. Its values are checked against its definition, and those of its children */
function createEntity(definitions: InstanceDefinitions, control: SomeControl, body: EntityCreateBody): SomeEntityModel {
	const entity = definitions.createEntityItem(toNewEntity(body), ParseControlId(control.controlId)?.type ?? null, null)
	if (!entity) {
		throw new InvalidValuesError(`Invalid ${body.type}`, {
			definitionId: `Unknown ${body.type} "${body.definitionId}" for connection "${body.connectionId}". The connection must be running.`,
		})
	}
	return entity
}

/** The entity of a group of another one, from the query, or null for the top of the set */
function getOwner(query: z.infer<typeof entityCreateQuery>): EntityOwner | null {
	if (query.parentId === undefined && query.childGroup === undefined) return null
	if (query.parentId === undefined || query.childGroup === undefined) {
		throw RestApiError.badRequest('`parentId` and `childGroup` must be given together')
	}
	return { parentId: query.parentId, childGroup: query.childGroup }
}

/** Where in its group to add an entity, from the query */
function getInsertPosition(query: z.infer<typeof entityCreateQuery>): EntityInsertPosition {
	if (query.afterId !== undefined && query.beforeId !== undefined) {
		throw RestApiError.badRequest('Only one of `afterId` and `beforeId` can be given')
	}
	if (query.afterId !== undefined) return { afterId: query.afterId }
	if (query.beforeId !== undefined) return { beforeId: query.beforeId }
	return null
}

/** Check and apply a change to an action, or a condition inside one. Nothing is changed if any of it is invalid */
function applyEntityPatch(
	definitions: InstanceDefinitions,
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

	const options = body.options ? asOptionValues(body.options) : {}
	const errors = validateEntityValues(definition, {
		options,
		storeResult: body.storeResult,
		outputTargets: body.outputTargets,
		isInverted: body.isInverted,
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
}

export const actionSetEntityEndpointSpecs: RestEndpointSpec<ButtonsRestContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/steps/:stepId/action-sets/:setId/entities',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Add an action',
			description:
				'Adds an action to an action set, or an action or condition to a group of an action which has them, with any children. Options that are not given get the default of the definition.',
			request: { params: actionSetParams, query: entityCreateQuery, body: EntityCreateBodySchema },
			response: {
				status: 201,
				description: 'Added',
				schema: createSuccessSchema(EntityResponseSchema),
			},
			examples: {
				body: ProgramActionCreateExample,
				response: successResponse(ProgramActionExample),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, query, body, basePath }) => {
				const { control, pool, listId } = getEditableActionSet(controls, params)
				const owner = getOwner(query)
				const position = getInsertPosition(query)

				if (countEntities([body]) > MAX_NEW_ENTITIES) {
					throw RestApiError.unprocessable(`At most ${MAX_NEW_ENTITIES} can be added at once`)
				}

				const newEntity = createEntity(definitions, control, body)
				if (!pool.entityInsert(listId, owner, position, newEntity)) {
					throw RestApiError.notFound('Action set not found')
				}

				// Adding it can fill in more, such as the child groups of an internal action
				const added = findEntity(pool, listId, newEntity.id)

				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${control.controlId}/steps/${params.stepId}/action-sets/${params.setId}/entities/${newEntity.id}`,
					body: successResponse(buildEntityResponse(added.asEntityModel())),
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'put',
			path: '/:controlId/steps/:stepId/action-sets/:setId/entities',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Replace the actions of a set',
			description:
				'Replaces every action of an action set in one change, such as to reorder them. Each action is created new, with a new id. If any action is invalid, nothing is changed.',
			request: { params: actionSetParams, body: ActionsReplaceBodySchema },
			response: {
				status: 200,
				description: 'The new actions of the set',
				schema: createSuccessSchema(z.array(EntityResponseSchema)),
			},
			examples: {
				body: { entities: [ProgramActionCreateExample] },
				response: successResponse([ProgramActionExample]),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, body }) => {
				const { control, pool, listId } = getEditableActionSet(controls, params)

				if (countEntities(body.entities) > MAX_NEW_ENTITIES) {
					throw RestApiError.unprocessable(`At most ${MAX_NEW_ENTITIES} can be added at once`)
				}

				// Check them all before changing anything
				const errors: Record<string, string> = {}
				const newEntities: SomeEntityModel[] = []
				body.entities.forEach((entity, index) => {
					try {
						newEntities.push(createEntity(definitions, control, entity))
					} catch (e) {
						if (!(e instanceof InvalidValuesError)) throw e
						Object.assign(errors, prefixErrors(`entities.${index}.`, e.details))
					}
				})
				if (Object.keys(errors).length > 0) throw RestApiError.unprocessable('Invalid actions', errors)

				// The same call the action recorder makes when it replaces the actions of a button
				if (!pool.entityReplaceAll(listId, newEntities)) throw RestApiError.notFound('Action set not found')

				const entities = pool.getAllEntitiesInList(listId).map((entity) => buildEntityResponse(entity.asEntityModel()))
				return { body: successResponse(entities) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/steps/:stepId/action-sets/:setId/entities/:entityId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update an action',
			description:
				'Changes an action, or a condition inside one such as in the "When True" group of "Logic: If statement". Only send what changes.',
			request: { params: actionSetEntityParams, body: EntityPatchBodySchema },
			response: {
				status: 200,
				description: 'Updated',
				schema: createSuccessSchema(EntityResponseSchema),
			},
			examples: {
				body: { options: { input: { isExpression: false, value: 3 } } },
				response: successResponse(ProgramActionPatchedExample),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, body }) => {
				const { pool, listId } = getEditableActionSet(controls, params)
				const entity = findEntity(pool, listId, params.entityId)

				applyEntityPatch(definitions, pool, listId, entity, body)

				return { body: successResponse(buildEntityResponse(entity.asEntityModel())) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId/steps/:stepId/action-sets/:setId/entities/:entityId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Remove an action',
			description: 'Removes an action, or a condition inside one, with any children.',
			request: { params: actionSetEntityParams },
			response: { status: 204, description: 'Removed' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params }) => {
				const { pool, listId } = getEditableActionSet(controls, params)
				findEntity(pool, listId, params.entityId)

				if (!pool.entityRemove(listId, params.entityId)) throw RestApiError.notFound('Entity not found')
				return { status: 204 }
			}
		}
	),
]
