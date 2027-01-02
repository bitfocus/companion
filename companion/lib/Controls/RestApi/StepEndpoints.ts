import z from 'zod'
import { isControlEventsActionSetId, type ActionSetId } from '@companion-app/shared/Model/ActionModel.js'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { createSuccessSchema, errorResponses, successResponse } from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { ControlActionSetAndStepsEditor } from '../Entities/ControlActionSetAndStepsManager.js'
import {
	ActionSetResponseSchema,
	buildActionSetResponse,
	buildStepResponse,
	EmptyStepExample,
	HeldSetExample,
	StepResponseSchema,
	type ActionSetResponse,
	type StepResponse,
} from './ButtonResponse.js'
import {
	actionSetParams,
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	conflictResponse,
	controlIdParam,
	defineButtonsEndpointSpec,
	fromApiActionSetId,
	getButton,
	getEditableSteps,
	stepParams,
	toApiActionSetId,
	unprocessableResponse,
	type ButtonsEndpointContext,
	type ButtonsRestContext,
} from './ButtonsContext.js'

const DurationSchema = z
	.number()
	.int()
	.min(1)
	.describe('How long the button must be held for the set to run, in milliseconds. This is the id of the set.')
	.meta({ example: 1000 })

const StepPatchBodySchema = z
	.object({
		name: z.string().describe('Name of the step. An empty name removes it.').meta({ example: 'Live' }),
	})
	.strict()

const StepSwapBodySchema = z
	.object({
		stepId: z.string().describe('Id of the step to swap places with.').meta({ example: '1' }),
	})
	.strict()

const ActionSetCreateBodySchema = z.object({ durationMs: DurationSchema }).strict()

const ActionSetPatchBodySchema = z
	.object({
		durationMs: DurationSchema.optional(),
		runWhileHeld: z
			.boolean()
			.optional()
			.describe('For a held set, whether it runs as soon as the button has been held long enough, not on release.'),
		controlEvents: z
			.boolean()
			.optional()
			.describe('Whether a surface pressing the button is told about the set running. Not for the rotation sets.'),
	})
	.strict()
	.refine(
		(body) => body.durationMs !== undefined || body.runWhileHeld !== undefined || body.controlEvents !== undefined,
		'At least one field is required'
	)

const SecondStepExample: StepResponse = { ...EmptyStepExample, id: '1' }

function getEditableButtonSteps(
	controls: ButtonsRestContext['controls'],
	controlId: string
): ControlActionSetAndStepsEditor {
	const editor = getEditableSteps(getButton(controls, controlId))
	if (!editor) throw RestApiError.conflict('Steps of this button can not be changed')
	return editor
}

function getStep(editor: ControlActionSetAndStepsEditor, stepId: string): NormalButtonSteps[string] {
	const steps = editor.asNormalButtonSteps()
	const step = Object.hasOwn(steps, stepId) ? steps[stepId] : undefined
	if (!step) throw RestApiError.notFound('Step not found')
	return step
}

function getActionSet(editor: ControlActionSetAndStepsEditor, stepId: string, apiSetId: string) {
	const step = getStep(editor, stepId)
	const setId = fromApiActionSetId(apiSetId)
	const set = setId !== null ? step.action_sets[setId] : undefined
	if (setId === null || !set) throw RestApiError.notFound('Action set not found')
	return { step, setId, set }
}

function buildActionSet(editor: ControlActionSetAndStepsEditor, stepId: string, setId: ActionSetId) {
	const { set } = getActionSet(editor, stepId, toApiActionSetId(setId))
	return buildActionSetResponse(setId, set)
}

export const stepEndpointSpecs: RestEndpointSpec<ButtonsEndpointContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/steps',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Add a step',
			description:
				'Adds an empty step after the last one. How a button moves between its steps is set by its `stepProgression` option.',
			request: { params: controlIdParam },
			response: { status: 201, description: 'Step added', schema: createSuccessSchema(StepResponseSchema) },
			examples: { response: successResponse(SecondStepExample) },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params, basePath }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				const stepId = editor.stepAdd()
				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${params.controlId}/steps/${stepId}`,
					body: successResponse(buildStepResponse(stepId, getStep(editor, stepId))),
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/steps/:stepId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Rename a step',
			request: { params: stepParams, body: StepPatchBodySchema },
			response: { status: 200, description: 'Updated step', schema: createSuccessSchema(StepResponseSchema) },
			examples: { body: { name: 'Live' }, response: successResponse({ ...EmptyStepExample, name: 'Live' }) },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params, body }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				getStep(editor, params.stepId)

				editor.stepRename(params.stepId, body.name)
				return { body: successResponse(buildStepResponse(params.stepId, getStep(editor, params.stepId))) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/steps/:stepId/swap',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Swap two steps',
			description: 'Swaps the actions and names of two steps, to change the order they run in.',
			request: { params: stepParams, body: StepSwapBodySchema },
			response: { status: 204, description: 'Steps swapped' },
			examples: { body: { stepId: '1' } },
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls }) => {
			return ({ params, body }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				getStep(editor, params.stepId)

				if (!editor.stepSwap(params.stepId, body.stepId)) {
					throw RestApiError.unprocessable('Unknown step', { stepId: 'Step not found' })
				}
				return { status: 204 }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId/steps/:stepId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Remove a step',
			description: 'Removes a step with its actions. The last step of a button can not be removed.',
			request: { params: stepParams },
			response: { status: 204, description: 'Step removed' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				getStep(editor, params.stepId)

				if (!editor.stepRemove(params.stepId)) throw RestApiError.conflict('The last step can not be removed')
				return { status: 204 }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/steps/:stepId/action-sets',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Add a held action set',
			description: 'Adds an action set which runs when the button is held for a duration.',
			request: { params: stepParams, body: ActionSetCreateBodySchema },
			response: {
				status: 201,
				description: 'Action set added',
				schema: createSuccessSchema(ActionSetResponseSchema),
			},
			examples: { body: { durationMs: 1000 }, response: successResponse(HeldSetExample) },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params, body, basePath }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				getStep(editor, params.stepId)

				if (!editor.actionSetAdd(params.stepId, body.durationMs)) {
					throw RestApiError.conflict(`A set held for ${body.durationMs}ms already exists`)
				}

				const apiSetId = toApiActionSetId(body.durationMs)
				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${params.controlId}/steps/${params.stepId}/action-sets/${apiSetId}`,
					body: successResponse(buildActionSet(editor, params.stepId, body.durationMs)),
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/steps/:stepId/action-sets/:setId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update an action set',
			description:
				'Changes the duration or behaviour of an action set. Only send what changes. Changing the duration of a held set changes its id.',
			request: { params: actionSetParams, body: ActionSetPatchBodySchema },
			response: {
				status: 200,
				description: 'Updated action set',
				schema: createSuccessSchema(ActionSetResponseSchema),
			},
			examples: {
				body: { durationMs: 2000, runWhileHeld: true },
				response: successResponse({ ...HeldSetExample, id: '2000', runWhileHeld: true } satisfies ActionSetResponse),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls }) => {
			return ({ params, body }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				const { step, setId, set } = getActionSet(editor, params.stepId, params.setId)

				const errors: Record<string, string> = {}
				if (set.type !== 'duration') {
					if (body.durationMs !== undefined) errors.durationMs = 'Only a held set has a duration'
					if (body.runWhileHeld !== undefined) errors.runWhileHeld = 'Only a held set can run while held'
				} else if (body.durationMs !== undefined && body.durationMs !== setId && step.action_sets[body.durationMs]) {
					errors.durationMs = `A set held for ${body.durationMs}ms already exists`
				}
				if (body.controlEvents !== undefined && !isControlEventsActionSetId(setId)) {
					errors.controlEvents = 'A rotation set does not have control events'
				}
				if (Object.keys(errors).length > 0) throw RestApiError.unprocessable('Invalid action set changes', errors)

				// The duration is the id of the set, so it changes last
				if (body.runWhileHeld !== undefined) editor.actionSetRunWhileHeld(params.stepId, setId, body.runWhileHeld)
				if (body.controlEvents !== undefined && isControlEventsActionSetId(setId)) {
					editor.actionSetControlEvents(params.stepId, setId, body.controlEvents)
				}
				let newSetId = setId
				if (body.durationMs !== undefined && body.durationMs !== setId) {
					if (!editor.actionSetRename(params.stepId, setId, body.durationMs)) {
						throw new Error('Action set was not renamed')
					}
					newSetId = body.durationMs
				}

				return { body: successResponse(buildActionSet(editor, params.stepId, newSetId)) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId/steps/:stepId/action-sets/:setId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Remove a held action set',
			description:
				'Removes a held action set with its actions. The press and release sets can not be removed, and the rotation sets are removed by turning off the `rotaryActions` option of the button.',
			request: { params: actionSetParams },
			response: { status: 204, description: 'Action set removed' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params }) => {
				const editor = getEditableButtonSteps(controls, params.controlId)
				const { setId, set } = getActionSet(editor, params.stepId, params.setId)

				if (set.type !== 'duration') throw RestApiError.conflict('Only a held action set can be removed')
				if (!editor.actionSetRemove(params.stepId, setId)) throw new Error('Action set was not removed')
				return { status: 204 }
			}
		}
	),
]
