import z from 'zod'
import { elementSchemas } from '@companion-app/shared/Graphics/ElementPropertiesSchemas.js'
import { ButtonGraphicsElementUsage } from '@companion-app/shared/Model/StyleModel.js'
import { prefixErrors } from '@companion-app/shared/ValidateEntityValues.js'
import { validateStyleElementValues } from '@companion-app/shared/ValidateOptionValues.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { createSuccessSchema, errorResponses, successResponse } from '../../Service/RestApi/schemas/common.js'
import type { RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import type { ElementTreeEditor, NewElementType } from '../ControlTypes/Button/ElementTreeEditor.js'
import { buildStyleElementResponse, StyleElementResponseSchema, TextElementExample } from './ButtonResponse.js'
import {
	asOptionValues,
	BUTTONS_API_BASE_PATH,
	BUTTONS_API_TAGS,
	conflictResponse,
	controlIdParam,
	defineButtonsEndpointSpec,
	elementParams,
	getButton,
	getEditableElementTree,
	getInsertPosition,
	insertPositionQueryShape,
	OptionValuesSchema,
	unprocessableResponse,
	type ButtonsEndpointContext,
	type ButtonsRestContext,
} from './ButtonsContext.js'

type PlainElementType = Exclude<NewElementType['type'], 'composite'>

const PlainElementTypeSchema = z
	.enum(
		Object.keys(elementSchemas).filter(
			(type): type is PlainElementType => type !== 'canvas' && type !== 'composite'
		) as [PlainElementType, ...PlainElementType[]]
	)
	.describe('Type of the element. A button has one canvas, which can not be added.')
	.meta({ example: 'text' })

const StyleElementCreateBodySchema: z.ZodType<NewElementType> = z
	.union([
		z.object({ type: PlainElementTypeSchema }).strict(),
		z
			.object({
				type: z.literal('composite'),
				connectionId: z
					.string()
					.describe('Id of the connection that provides the element.')
					.meta({ example: 'KJA1isEECHRDBTFjx-7tf' }),
				elementId: z
					.string()
					.describe('Id of the element within the connection, as listed by the definitions endpoints.')
					.meta({ example: 'meter' }),
			})
			.strict(),
	])
	.describe('The element to add, with the default properties of its type.')
	.meta({ id: 'ButtonStyleElementCreate' })

const elementPlacementQuery = z.object({
	parentId: z.string().optional().describe('Id of the group to place it in. Without it, it is not in a group.'),
	...insertPositionQueryShape('element', 'at the bottom', 'on top'),
})

const StyleElementPatchBodySchema = z
	.object({
		name: z.string().optional().describe('Display name of the element.').meta({ example: 'Title' }),
		usage: z
			.enum(ButtonGraphicsElementUsage)
			.optional()
			.describe('What the element is used for when a legacy style is applied.'),
		options: OptionValuesSchema.refine((values) => Object.keys(values).length > 0, 'At least one property is required')
			.optional()
			.describe('Properties to change, keyed by property id. Properties that are left out keep their value.')
			.meta({ example: { text: { isExpression: false, value: 'CAM 2' } } }),
	})
	.strict()
	.refine(
		(body) => body.name !== undefined || body.usage !== undefined || body.options !== undefined,
		'At least one field is required'
	)

const ELEMENT_ORDER_DESCRIPTION =
	'Elements are listed from the bottom up, so each is drawn over the ones before it. The canvas is always at the bottom.'

function getEditableStyle(controls: ButtonsRestContext['controls'], controlId: string) {
	const style = getEditableElementTree(getButton(controls, controlId))
	if (!style) throw RestApiError.conflict('Button style can not be edited')
	return style
}

function buildElement(elementTree: ElementTreeEditor, elementId: string) {
	const element = elementTree.getElementById(elementId)
	if (!element) throw RestApiError.notFound('Style element not found')
	return buildStyleElementResponse(element)
}

export const styleEndpointSpecs: RestEndpointSpec<ButtonsEndpointContext>[] = [
	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/style/elements',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Add a style element',
			description: `Adds an element to the style of a button. ${ELEMENT_ORDER_DESCRIPTION}`,
			request: { params: controlIdParam, query: elementPlacementQuery, body: StyleElementCreateBodySchema },
			response: { status: 201, description: 'Added element', schema: createSuccessSchema(StyleElementResponseSchema) },
			examples: { body: { type: 'text' }, response: successResponse(TextElementExample) },
			extraResponses: { ...conflictResponse, ...unprocessableResponse },
			errorResponses,
		},
		({ controls }) => {
			return ({ params, query, body, basePath }) => {
				const { elementTree } = getEditableStyle(controls, params.controlId)
				const elementId = elementTree.insertElement(body, query.parentId ?? null, getInsertPosition(query))

				return {
					status: 201,
					location: `${basePath}${BUTTONS_API_BASE_PATH}/${params.controlId}/style/elements/${elementId}`,
					body: successResponse(buildElement(elementTree, elementId)),
				}
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'patch',
			path: '/:controlId/style/elements/:elementId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Update a style element',
			description:
				'Changes the name, usage or properties of one style element of a button, such as the text of a text element. Only send what changes.',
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
				const { elementTree } = getEditableStyle(controls, params.controlId)

				const element = elementTree.getElementById(params.elementId)
				if (!element) throw RestApiError.notFound('Style element not found')

				let compositeOptions = null
				if (body.options && element.type === 'composite') {
					const definition = definitions.getCompositeElementDefinition(element.connectionId, element.elementId)
					if (!definition) {
						throw RestApiError.conflict(
							`Definition of composite element "${element.elementId}" is not available. The connection must be running.`
						)
					}
					compositeOptions = definition.options
				}

				const values = body.options ? asOptionValues(body.options) : null
				if (values) {
					const errors = validateStyleElementValues(element, compositeOptions, values)
					if (Object.keys(errors).length > 0) {
						throw RestApiError.unprocessable('Invalid element properties', prefixErrors('options.', errors))
					}
				}

				if (body.name !== undefined) elementTree.setElementName(params.elementId, body.name)
				if (body.usage !== undefined) elementTree.setElementUsage(params.elementId, body.usage)
				if (values) elementTree.updateOptions(params.elementId, values)

				return { body: successResponse(buildElement(elementTree, params.elementId)) }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'post',
			path: '/:controlId/style/elements/:elementId/move',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Move a style element',
			description: `Moves an element of the style of a button, with any elements inside it. ${ELEMENT_ORDER_DESCRIPTION}`,
			request: { params: elementParams, query: elementPlacementQuery },
			response: { status: 204, description: 'Element moved' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params, query }) => {
				const { elementTree } = getEditableStyle(controls, params.controlId)
				elementTree.moveElementTo(params.elementId, query.parentId ?? null, getInsertPosition(query))
				return { status: 204 }
			}
		}
	),

	defineButtonsEndpointSpec(
		{
			method: 'delete',
			path: '/:controlId/style/elements/:elementId',
			scopes: ['write'],
			tags: BUTTONS_API_TAGS,
			summary: 'Remove a style element',
			description: 'Removes an element, with any elements inside it. The canvas can not be removed.',
			request: { params: elementParams },
			response: { status: 204, description: 'Element removed' },
			extraResponses: conflictResponse,
			errorResponses,
		},
		({ controls }) => {
			return ({ params }) => {
				const { elementTree } = getEditableStyle(controls, params.controlId)
				const element = elementTree.getElementById(params.elementId)
				if (!element) throw RestApiError.notFound('Style element not found')
				if (element.type === 'canvas') throw RestApiError.conflict('The canvas can not be removed')

				if (!elementTree.removeElement(params.elementId)) throw new Error('Element was not removed')
				return { status: 204 }
			}
		}
	),
]
