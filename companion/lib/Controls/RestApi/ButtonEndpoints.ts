import z from 'zod'
import { isLocationOnGrid, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { LayeredButtonOptions } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { isValidExpression } from '@companion-app/shared/ValidateOptionValues.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import {
	createSuccessSchema,
	errorResponses,
	ErrorResponseSchema,
	successResponse,
} from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { SomeControl } from '../IControlFragments.js'
import {
	buildButtonResponse,
	ButtonOptionsSchema,
	ButtonResponseExample,
	ButtonResponseSchema,
	EmptyStepExample,
	type ButtonResponse,
} from './ButtonResponse.js'
import {
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	conflictResponse,
	controlIdParam,
	defineButtonsEndpointSpec,
	getButton,
	getEditableButtonOptions,
	unprocessableResponse,
	type ButtonsRestContext,
} from './ButtonsContext.js'
import type { RestApiButtonType } from './ButtonType.js'

/** The surface a press or rotation from the REST API is made by */
export const REST_API_SURFACE_ID = 'rest-api'

/** How long a press is held before it is released, as the HTTP API does */
const PRESS_DURATION_MS = 20

/** The types of button that can be created, and the control type each is created as */
const CREATABLE_BUTTON_TYPES = {
	button: 'button-layered',
	'page-up': 'pageup',
	'page-down': 'pagedown',
	'page-number': 'pagenum',
} as const satisfies Partial<Record<RestApiButtonType, SomeControl['type']>>

const ButtonCreateBodySchema = z
	.object({
		location: z
			.object({
				pageId: z.string().describe('Unique page id.').meta({ example: 'ggmHXCUQ0RRXUwEr8HHtQ' }),
				row: z.number().int().describe('Row of the button on the page.').meta({ example: 0 }),
				column: z.number().int().describe('Column of the button on the page.').meta({ example: 1 }),
			})
			.strict()
			.describe('Where to place the button.'),
		type: z
			.enum(Object.keys(CREATABLE_BUTTON_TYPES) as [keyof typeof CREATABLE_BUTTON_TYPES])
			.describe('Type of button to create. More of the button may be given with it in future, as its type allows.')
			.meta({ example: 'button' }),
	})
	.strict()

const buttonCreateQuery = z.object({
	replace: z
		.enum(['true', 'false'])
		.optional()
		.describe('Set true to replace a button already at the location. Otherwise that is refused with 409.')
		.meta({ example: 'false' }),
})

const ButtonCreateResponseSchema = z.object({
	data: ButtonResponseSchema,
	meta: z.object({
		replacedControlId: z
			.string()
			.nullable()
			.describe('Control id of the button that was replaced and deleted, or null if the location was empty.')
			.meta({ example: null }),
	}),
})

const RotaryButtonResponseExample: ButtonResponse = {
	...ButtonResponseExample,
	options: { stepProgression: 'auto', stepExpression: '', rotaryActions: true, notes: '' },
	steps: [
		{
			...EmptyStepExample,
			actionSets: [
				...EmptyStepExample.actionSets,
				{ id: 'rotate-left', runWhileHeld: null, controlEvents: null, actions: [] },
				{ id: 'rotate-right', runWhileHeld: null, controlEvents: null, actions: [] },
			],
		},
	],
}

const ButtonPatchBodySchema = z
	.object({
		options: ButtonOptionsSchema.partial()
			.strict()
			.refine(
				(options) => Object.values(options).some((value) => value !== undefined),
				'At least one option is required'
			)
			.describe('Options to change. Options that are left out keep their value.'),
	})
	.strict()

const RotateBodySchema = z
	.object({
		direction: z.enum(['left', 'right']).describe('Direction to rotate in.').meta({ example: 'right' }),
		steps: z.number().int().min(1).max(100).default(1).describe('How many steps to rotate by.'),
	})
	.strict()

type PressKind = 'press' | 'down' | 'up'

function pressEndpointSpec(
	kind: PressKind,
	summary: string,
	description: string
): RestEndpointSpec<ButtonsRestContext> {
	return defineButtonsEndpointSpec(
		{
			method: 'post',
			path: `/:controlId/${kind}`,
			scopes: ['execute'],
			tags: BUTTONS_API_TAGS,
			summary,
			description,
			request: { params: controlIdParam },
			response: { status: 204, description: 'Done' },
			errorResponses,
		},
		({ logger, controls, controlsController }) => {
			return ({ params }) => {
				const control = getButton(controls, params.controlId)
				const source = { surfaceId: REST_API_SURFACE_ID, pressEvents: null }

				logger.debug(`${kind} ${control.controlId}`)
				switch (kind) {
					case 'press':
						controlsController.pressControl(control.controlId, true, source)
						setTimeout(() => controlsController.pressControl(control.controlId, false, source), PRESS_DURATION_MS)
						break
					case 'down':
						controlsController.pressControl(control.controlId, true, source)
						break
					case 'up':
						controlsController.pressControl(control.controlId, false, source)
						break
					default:
						assertNever(kind)
				}

				return { status: 204 }
			}
		}
	)
}

export const buttonEndpointSpecs: RestEndpointSpec<ButtonsRestContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Create a button',
			description:
				'Creates a new, empty button at a location of a page. A location that already has a button is refused, unless `replace=true` is given.',
			request: { query: buttonCreateQuery, body: ButtonCreateBodySchema },
			response: {
				status: 201,
				description: 'Button created',
				schema: ButtonCreateResponseSchema,
			},
			examples: {
				body: { location: { pageId: 'ggmHXCUQ0RRXUwEr8HHtQ', row: 0, column: 1 }, type: 'button' },
				response: {
					data: {
						...ButtonResponseExample,
						steps: [EmptyStepExample],
					},
					meta: { replacedControlId: null },
				},
			},
			extraResponses: {
				409: {
					description: 'A button is already at the location',
					content: { 'application/json': { schema: ErrorResponseSchema } },
				},
				422: {
					description: 'Unknown page, or a location outside of the grid',
					content: { 'application/json': { schema: ErrorResponseSchema } },
				},
			},
			errorResponses,
		},
		({ logger, controls, controlsController, pageStore, userconfig }) => {
			return ({ query, body, basePath }) => {
				const pageNumber = pageStore.getPageNumber(body.location.pageId)
				if (pageNumber === null) {
					throw RestApiError.unprocessable('Unknown page', { 'location.pageId': 'Page not found' })
				}

				const location: ControlLocation = { pageNumber, row: body.location.row, column: body.location.column }
				if (!isLocationOnGrid(userconfig.getKey('gridSize'), location)) {
					throw RestApiError.unprocessable('Location is outside of the grid', {
						location: 'Location is outside of the grid',
					})
				}

				// The store gives undefined for an empty location on a page, despite its type
				const replacedControlId = pageStore.getControlIdAt(location) ?? null
				if (replacedControlId && query.replace !== 'true') {
					throw new RestApiError(409, 'CONFLICT', 'A button is already at this location', {
						controlId: replacedControlId,
					})
				}
				if (replacedControlId) controlsController.deleteControl(replacedControlId)

				const controlId: BankControlId | null = controlsController.createButtonControl(
					location,
					CREATABLE_BUTTON_TYPES[body.type]
				)
				const control = controlId ? controls.get(controlId) : undefined
				if (!controlId || !control) throw new Error('Button was not created')

				logger.info(
					`Created ${body.type} ${controlId} at ${pageNumber}/${location.row}/${location.column}` +
						(replacedControlId ? `, replacing ${replacedControlId}` : '')
				)

				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${controlId}`,
					body: { data: buildButtonResponse(control, pageStore), meta: { replacedControlId } },
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'get',
			path: '/:controlId',
			scopes: ['read'],
			tags: BUTTONS_API_TAGS,
			summary: 'Get a button',
			description:
				'Returns a button with its type, location, options, style, the actions of its steps, its feedbacks and its local variables.',
			request: { params: controlIdParam },
			response: {
				status: 200,
				description: 'Button details',
				schema: createSuccessSchema(ButtonResponseSchema),
			},
			examples: { response: successResponse(ButtonResponseExample) },
			errorResponses,
		},
		({ controls, pageStore }) => {
			return ({ params }) => {
				const control = getButton(controls, params.controlId)
				return { body: successResponse(buildButtonResponse(control, pageStore)) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Delete a button',
			description: 'Deletes a button, leaving its location empty.',
			request: { params: controlIdParam },
			response: { status: 204, description: 'Button deleted' },
			errorResponses,
		},
		({ logger, controls, controlsController }) => {
			return ({ params }) => {
				const control = getButton(controls, params.controlId)
				controlsController.deleteControl(control.controlId)
				logger.info(`Deleted button ${control.controlId}`)
				return { status: 204 }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update a button',
			description: 'Changes options of a button. Only send what changes.',
			request: { params: controlIdParam, body: ButtonPatchBodySchema },
			response: {
				status: 200,
				description: 'Updated button',
				schema: createSuccessSchema(ButtonResponseSchema),
			},
			examples: {
				body: { options: { rotaryActions: true } },
				response: successResponse(RotaryButtonResponseExample),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ logger, controls, pageStore }) => {
			return ({ params, body }) => {
				const control = getButton(controls, params.controlId)
				const options = getEditableButtonOptions(control)
				if (!options) throw RestApiError.conflict('This type of button has no options')

				if (body.options.stepExpression !== undefined && !isValidExpression(body.options.stepExpression)) {
					throw RestApiError.unprocessable('Invalid options', {
						'options.stepExpression': 'Not a valid expression',
					})
				}

				for (const [key, value] of Object.entries(body.options)) {
					if (value === undefined) continue
					// The keys and values are those of the options, as the body schema allows only those
					options.optionsSetField({ key, value } as KeyValueChange<LayeredButtonOptions>)
				}

				logger.info(`Updated options of ${control.controlId}`)
				return { body: successResponse(buildButtonResponse(control, pageStore)) }
			}
		}
	),

	pressEndpointSpec('press', 'Press a button', 'Presses and releases a button, as a surface would.'),
	pressEndpointSpec(
		'down',
		'Press a button down',
		'Presses a button and holds it down, until it is released with `up`. Held action sets run while it is held.'
	),
	pressEndpointSpec('up', 'Release a button', 'Releases a button pressed with `down`.'),

	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/rotate',
			scopes: ['execute'],
			tags: BUTTONS_API_TAGS,
			summary: 'Rotate a button',
			description:
				'Rotates a button, as an encoder of a surface would. This runs its rotation action sets, which are turned on with the `rotaryActions` option.',
			request: { params: controlIdParam, body: RotateBodySchema },
			response: { status: 204, description: 'Done' },
			examples: { body: { direction: 'right', steps: 1 } },
			errorResponses,
		},
		({ logger, controls, controlsController }) => {
			return ({ params, body }) => {
				const control = getButton(controls, params.controlId)
				const delta = body.direction === 'right' ? body.steps : -body.steps

				logger.debug(`Rotating ${control.controlId} by ${delta}`)
				controlsController.rotateControl(control.controlId, delta, REST_API_SURFACE_ID)

				return { status: 204 }
			}
		}
	),
]
