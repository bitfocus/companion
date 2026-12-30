import z from 'zod'
import { prefixErrors } from '@companion-app/shared/ValidateEntityValues.js'
import { validateStyleElementValues } from '@companion-app/shared/ValidateOptionValues.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { createSuccessSchema, errorResponses, successResponse } from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import { buildStyleElementResponse, StyleElementResponseSchema, TextElementExample } from './ButtonResponse.js'
import {
	asOptionValues,
	BUTTONS_API_TAGS,
	conflictResponse,
	defineButtonsEndpointSpec,
	elementParams,
	getButton,
	getEditableElementTree,
	OptionValuesSchema,
	unprocessableResponse,
	type ButtonsRestContext,
} from './ButtonsContext.js'

const StyleElementPatchBodySchema = z
	.object({
		options: OptionValuesSchema.refine((values) => Object.keys(values).length > 0, 'At least one property is required')
			.describe('Properties to change, keyed by property id. Properties that are left out keep their value.')
			.meta({ example: { text: { isExpression: false, value: 'CAM 2' } } }),
	})
	.strict()

export const styleEndpointSpecs: RestEndpointSpec<ButtonsRestContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/style/elements/:elementId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update a style element',
			description:
				'Changes properties of one style element of a button, such as the text of a text element. Only send the properties to change.',
			request: { params: elementParams, body: StyleElementPatchBodySchema },
			response: {
				status: 200,
				description: 'Updated element',
				schema: createSuccessSchema(StyleElementResponseSchema),
			},
			examples: {
				body: { options: { text: { isExpression: false, value: 'CAM 2' } } },
				response: successResponse({
					...TextElementExample,
					options: { text: { isExpression: false, value: 'CAM 2' } },
				}),
			},
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls, definitions }) => {
			return ({ params, body }) => {
				const style = getEditableElementTree(getButton(controls, params.controlId))
				if (!style) throw RestApiError.conflict('Button style can not be edited')

				const element = style.elementTree.getElementById(params.elementId)
				if (!element) throw RestApiError.notFound('Style element not found')

				let compositeOptions = null
				if (element.type === 'composite') {
					const definition = definitions.getCompositeElementDefinition(element.connectionId, element.elementId)
					if (!definition) {
						throw RestApiError.conflict(
							`Definition of composite element "${element.elementId}" is not available. The connection must be running.`
						)
					}
					compositeOptions = definition.options
				}

				const values = asOptionValues(body.options)
				const errors = validateStyleElementValues(element, compositeOptions, values)
				if (Object.keys(errors).length > 0) {
					throw RestApiError.unprocessable('Invalid element properties', prefixErrors('options.', errors))
				}

				style.elementTree.updateOptions(params.elementId, values)

				const updated = style.elementTree.getElementById(params.elementId)
				if (!updated) throw RestApiError.notFound('Style element not found')
				return { body: successResponse(buildStyleElementResponse(updated)) }
			}
		}
	),
]
