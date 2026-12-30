import z from 'zod'
import { isLocationOnGrid, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import {
	createSuccessSchema,
	errorResponses,
	ErrorResponseSchema,
	successResponse,
} from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { SomeControl } from '../IControlFragments.js'
import { buildButtonResponse, ButtonResponseExample, ButtonResponseSchema } from './ButtonResponse.js'
import {
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	controlIdParam,
	defineButtonsEndpointSpec,
	getButton,
	type ButtonsRestContext,
} from './ButtonsContext.js'
import type { RestApiButtonType } from './ButtonType.js'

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
						steps: [
							{
								id: '0',
								actionSets: [
									{ id: 'down', actions: [] },
									{ id: 'up', actions: [] },
								],
							},
						],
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
			description: 'Returns a button with its location, options, style, actions, feedbacks and local variables.',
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
]
