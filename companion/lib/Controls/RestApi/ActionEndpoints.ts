import z from 'zod'
import { ParseControlId } from '@companion-app/shared/ControlId.js'
import type { ClientEntityDefinition } from '@companion-app/shared/Model/EntityDefinitionModel.js'
import {
	EntityModelType,
	type RawStoreResult,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { isValidExpression, validateOptionValues } from '@companion-app/shared/ValidateOptionValues.js'
import type { InstanceDefinitions } from '../../Instance/Definitions.js'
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
	type ActionResponse,
} from './ButtonResponse.js'
import {
	actionParams,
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
	prefixErrors,
	unprocessableResponse,
	type ButtonsRestContext,
} from './ButtonsContext.js'

const ActionCreateBodySchema = z
	.object({
		connectionId: z
			.string()
			.describe('Id of the connection to run the action, or "internal" for a built-in action.')
			.meta({ example: 'KJA1isEECHRDBTFjx-7tf' }),
		definitionId: z.string().describe('Action definition id.').meta({ example: 'program' }),
		options: OptionValuesSchema.default({})
			.describe('Option values. Options that are left out get their default.')
			.meta({ example: { input: { isExpression: false, value: 2 } } }),
		enabled: z.boolean().default(true).describe('Set false to skip the action when the button is pressed.'),
		headline: z.string().default('').describe('Custom name of the action. Empty for none.'),
		storeResult: StoreResultSchema.nullable()
			.default(null)
			.describe('For an action which gives a result, where to write the result. Null to not write it.'),
		outputTargets: z
			.record(z.string(), StoreResultSchema)
			.default({})
			.describe('For an action which runs a custom action, where to write each of its outputs, by output id.'),
	})
	.strict()

type ActionCreateBody = z.infer<typeof ActionCreateBodySchema>

/** A sanity bound on one replace. Far above any real action set, but stops a malformed request */
const MAX_REPLACE_ACTIONS = 1000

const ActionsReplaceBodySchema = z
	.object({
		actions: z
			.array(ActionCreateBodySchema)
			.max(MAX_REPLACE_ACTIONS)
			.describe('The new actions of the set, in the order they run. An empty list removes every action.'),
	})
	.strict()

const ActionPatchBodySchema = z
	.object({
		options: OptionValuesSchema.optional()
			.describe('Option values to change. Options that are left out keep their value.')
			.meta({ example: { input: { isExpression: false, value: 3 } } }),
		enabled: z.boolean().optional().describe('Set false to skip the action when the button is pressed.'),
		headline: z.string().optional().describe('Custom name of the action. An empty string removes it.'),
		storeResult: StoreResultSchema.nullable()
			.optional()
			.describe('For an action which gives a result, where to write the result. Null to stop writing it.'),
		outputTargets: z
			.record(z.string(), StoreResultSchema.nullable())
			.optional()
			.describe(
				'For an action which runs a custom action, where to write its outputs, by output id. Null to stop writing one. Outputs that are left out are not changed.'
			),
	})
	.strict()
	.refine((body) => Object.values(body).some((value) => value !== undefined), 'At least one field is required')

type ActionPatchBody = z.infer<typeof ActionPatchBodySchema>

const ProgramActionPatchedExample: ActionResponse = {
	...ProgramActionExample,
	options: { input: { isExpression: false, value: 3 } },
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

function findAction(pool: EditableEntityListPool, listId: SomeSocketEntityLocation, id: string): ControlEntityInstance {
	const action = pool.findEntityInList(listId, id)
	if (!action) throw RestApiError.notFound('Action not found')
	return action
}

/** The expressions a target is written to are checked, keyed by its field */
function checkStoreResult(target: RawStoreResult): Record<string, string> {
	const values: Record<string, ExpressionOrValue<string>> = {}
	switch (target.type) {
		case 'custom-variable':
			values.variableName = target.variableName
			break
		case 'local-variable':
			values.location = target.location
			values.variableName = target.variableName
			break
		case 'page-variable':
			values.page = target.page
			values.variableName = target.variableName
			break
		default:
			assertNever(target)
			return { type: 'Unknown target' }
	}

	const errors: Record<string, string> = {}
	for (const [key, value] of Object.entries(values)) {
		if (value.isExpression && !isValidExpression(value.value)) errors[key] = 'Not a valid expression'
	}
	return errors
}

/** Check where the result and outputs of an action are written, against its definition. Keyed by field */
function checkActionTargets(
	definition: ClientEntityDefinition,
	storeResult: RawStoreResult | null | undefined,
	outputTargets: Record<string, RawStoreResult | null> | undefined
): Record<string, string> {
	const errors: Record<string, string> = {}

	if (storeResult) {
		if (definition.entityType !== EntityModelType.Action || !definition.actionHasResult) {
			errors.storeResult = 'This action does not give a result'
		} else {
			Object.assign(errors, prefixErrors('storeResult.', checkStoreResult(storeResult)))
		}
	}

	for (const [outputId, target] of Object.entries(outputTargets ?? {})) {
		const outputs = definition.entityType === EntityModelType.Action ? definition.actionOutputs : null
		if (!outputs?.some((output) => output.id === outputId)) {
			errors[`outputTargets.${outputId}`] = `Unknown output "${outputId}"`
		} else if (target) {
			Object.assign(errors, prefixErrors(`outputTargets.${outputId}.`, checkStoreResult(target)))
		}
	}

	return errors
}

/** Check an action to be created against its definition, keyed by field. Empty when it is valid */
function checkNewAction(definitions: InstanceDefinitions, body: ActionCreateBody): Record<string, string> {
	const definition = definitions.getEntityDefinition(EntityModelType.Action, body.connectionId, body.definitionId)
	if (!definition || definition.hiddenFromPicker) {
		return {
			definitionId: `Unknown action "${body.definitionId}" for connection "${body.connectionId}". The connection must be running.`,
		}
	}
	return {
		...prefixErrors('options.', validateOptionValues(definition.options, asOptionValues(body.options))),
		...checkActionTargets(definition, body.storeResult, body.outputTargets),
	}
}

/** Build the model of a checked action, as the web UI does when one is added, with the given values applied */
function createNewAction(
	definitions: InstanceDefinitions,
	control: SomeControl,
	body: ActionCreateBody
): SomeEntityModel {
	const newAction = definitions.createEntityItem(
		body.connectionId,
		EntityModelType.Action,
		body.definitionId,
		ParseControlId(control.controlId)?.type ?? null,
		null
	)
	if (!newAction || newAction.type !== EntityModelType.Action) throw new Error('Action could not be created')

	Object.assign(newAction.options, asOptionValues(body.options))
	if (!body.enabled) newAction.disabled = true
	if (body.headline) newAction.headline = body.headline
	if (body.storeResult) newAction.storeResult = body.storeResult
	if (Object.keys(body.outputTargets).length > 0) newAction.outputTargets = body.outputTargets

	return newAction
}

/** Check and apply a change to an action, or a condition inside one. Nothing is changed if any of it is invalid */
function applyActionPatch(
	definitions: InstanceDefinitions,
	pool: EditableEntityListPool,
	listId: SomeSocketEntityLocation,
	action: ControlEntityInstance,
	body: ActionPatchBody
): void {
	const values = body.options ? asOptionValues(body.options) : {}
	const changesDefinitionFields =
		Object.keys(values).length > 0 || body.storeResult !== undefined || body.outputTargets !== undefined
	if (changesDefinitionFields) {
		// A condition inside an action is a feedback, so its definition is found by the entity's own type
		const definition = definitions.getEntityDefinition(action.type, action.connectionId, action.definitionId)
		if (!definition) {
			throw RestApiError.conflict(
				`Definition of ${action.type} "${action.definitionId}" is not available. The connection must be running.`
			)
		}

		const errors = {
			...prefixErrors('options.', validateOptionValues(definition.options, values)),
			...checkActionTargets(definition, body.storeResult, body.outputTargets),
		}
		if (Object.keys(errors).length > 0) throw RestApiError.unprocessable('Invalid action', errors)
	}

	// Everything is checked, so apply it all
	for (const [key, value] of Object.entries(values)) {
		pool.entitySetOption(listId, action.id, key, value)
	}
	if (body.enabled !== undefined) pool.entityEnabled(listId, action.id, body.enabled)
	if (body.headline !== undefined) pool.entityHeadline(listId, action.id, body.headline)
	if (body.storeResult !== undefined) pool.entitySetRawStoreResult(listId, action.id, body.storeResult ?? undefined)
	for (const [outputId, target] of Object.entries(body.outputTargets ?? {})) {
		pool.entitySetRawOutputTarget(listId, action.id, outputId, target)
	}
}

export const actionEndpointSpecs: RestEndpointSpec<ButtonsRestContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/steps/:stepId/action-sets/:setId/actions',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Add an action',
			description:
				'Adds an action to the end of an action set. Options that are not given get the default of the action definition.',
			request: { params: actionSetParams, body: ActionCreateBodySchema },
			response: {
				status: 201,
				description: 'Action added',
				schema: createSuccessSchema(EntityResponseSchema),
			},
			examples: {
				body: {
					connectionId: 'KJA1isEECHRDBTFjx-7tf',
					definitionId: 'program',
					options: { input: { isExpression: false, value: 1 } },
				},
				response: successResponse(ProgramActionExample),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, body, basePath }) => {
				const { control, pool, listId } = getEditableActionSet(controls, params)

				const errors = checkNewAction(definitions, body)
				if (Object.keys(errors).length > 0) throw RestApiError.unprocessable('Invalid action', errors)

				const newAction = createNewAction(definitions, control, body)
				if (!pool.entityAdd(listId, null, newAction)) throw RestApiError.notFound('Action set not found')

				// Adding it can fill in more, such as the child groups of an internal action
				const added = findAction(pool, listId, newAction.id)

				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${control.controlId}/steps/${params.stepId}/action-sets/${params.setId}/actions/${newAction.id}`,
					body: successResponse(buildEntityResponse(added.asEntityModel())),
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'put',
			path: '/:controlId/steps/:stepId/action-sets/:setId/actions',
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
				body: {
					actions: [
						{
							connectionId: 'KJA1isEECHRDBTFjx-7tf',
							definitionId: 'program',
							options: { input: { isExpression: false, value: 1 } },
						},
					],
				},
				response: successResponse([ProgramActionExample]),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, body }) => {
				const { control, pool, listId } = getEditableActionSet(controls, params)

				const errors: Record<string, string> = {}
				body.actions.forEach((action, index) => {
					Object.assign(errors, prefixErrors(`actions.${index}.`, checkNewAction(definitions, action)))
				})
				if (Object.keys(errors).length > 0) throw RestApiError.unprocessable('Invalid actions', errors)

				const newActions = body.actions.map((action) => createNewAction(definitions, control, action))

				// The same call the action recorder makes when it replaces the actions of a button
				if (!pool.entityReplaceAll(listId, newActions)) throw RestApiError.notFound('Action set not found')

				const actions = pool.getAllEntitiesInList(listId).map((action) => buildEntityResponse(action.asEntityModel()))
				return { body: successResponse(actions) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/steps/:stepId/action-sets/:setId/actions/:actionId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update an action',
			description:
				'Changes an action, or a condition inside one such as in the "When True" group of "Logic: If statement". Only send what changes.',
			request: { params: actionParams, body: ActionPatchBodySchema },
			response: {
				status: 200,
				description: 'Updated action',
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
				const action = findAction(pool, listId, params.actionId)

				applyActionPatch(definitions, pool, listId, action, body)

				return { body: successResponse(buildEntityResponse(action.asEntityModel())) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId/steps/:stepId/action-sets/:setId/actions/:actionId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Remove an action',
			description: 'Removes an action, or a condition inside one, from an action set.',
			request: { params: actionParams },
			response: { status: 204, description: 'Action removed' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params }) => {
				const { pool, listId } = getEditableActionSet(controls, params)
				findAction(pool, listId, params.actionId)

				if (!pool.entityRemove(listId, params.actionId)) throw RestApiError.notFound('Action not found')
				return { status: 204 }
			}
		}
	),
]
