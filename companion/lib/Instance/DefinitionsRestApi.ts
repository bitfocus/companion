import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi'
import Express from 'express'
import z from 'zod'
import { INTERNAL_CONNECTION_ID, isVirtualConnectionId } from '@companion-app/shared/ConnectionId.js'
import { elementSchemas, type ElementSchemaSection } from '@companion-app/shared/Graphics/ElementPropertiesSchemas.js'
import type {
	ClientActionDefinition,
	ClientFeedbackDefinition,
} from '@companion-app/shared/Model/EntityDefinitionModel.js'
import { EntityModelType, FeedbackEntitySubType } from '@companion-app/shared/Model/EntityModel.js'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { SomeButtonGraphicsElementSchema } from '@companion-app/shared/Model/StyleLayersModel.js'
import { compositeElementOptionKey } from '@companion-app/shared/Model/StyleModel.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import LogController from '../Log/Controller.js'
import { RestApiError } from '../Service/RestApi/errors.js'
import {
	collectionResponse,
	createCollectionSchema,
	createSuccessSchema,
	errorResponses,
	successResponse,
} from '../Service/RestApi/schemas/common.js'
import {
	createRestEndpointSpecFactory,
	mountRestEndpoint,
	registerRestEndpoint,
	type RestEndpointSpec,
} from '../Service/RestApi/typedRoute.js'
import type { InstanceController } from './Controller.js'
import type { CompositeElementDefinition, EntityDefinitionOfType, InstanceDefinitions } from './Definitions.js'
import { OptionFieldFromInternalSchema, OptionFieldSchema, type OptionField } from './OptionFieldRestApi.js'

export const DEFINITIONS_API_BASE_PATH = '/definitions/v1'
const DEFINITIONS_API_TAGS = ['Definitions']

const logger = LogController.createLogger('Instance/DefinitionsRestApi')

const EXAMPLE_CONNECTION_ID = 'KJA1isEECHRDBTFjx-7tf'

const connectionIdParamSchema = z
	.string()
	.describe(
		'Id of the connection. "internal" holds the definitions built into Companion, and "custom" the custom actions, feedbacks and elements.'
	)
	.meta({ example: EXAMPLE_CONNECTION_ID })

const connectionParams = z.object({ connectionId: connectionIdParamSchema })

const entityDefinitionParams = z.object({
	connectionId: connectionIdParamSchema,
	definitionId: z.string().describe('Id of the definition within the connection.').meta({ example: 'program' }),
})

const elementDefinitionParams = z.object({
	connectionId: connectionIdParamSchema,
	elementId: z
		.string()
		.describe('Id of the element within the connection. For a built-in type, the type itself.')
		.meta({ example: 'text' }),
})

/** Build a definition for the response, or log why it can't be and give null, so one bad definition is left out */
function buildOrOmit<T>(what: string, build: () => T): T | null {
	try {
		return build()
	} catch (e) {
		logger.warn(`Omitting ${what}: ${stringifyError(e, true)}`)
		return null
	}
}

/** The input fields of a definition, as the REST API describes them */
function toOptionFields(fields: SomeCompanionInputField[]): OptionField[] {
	return fields.map((field) => OptionFieldFromInternalSchema.parse(field))
}

const ActionDefinitionExample = {
	connectionId: EXAMPLE_CONNECTION_ID,
	id: 'program',
	label: 'Set input on Program',
	description: null,
	options: toOptionFields([
		{
			id: 'input',
			type: 'dropdown',
			label: 'Input',
			default: 1,
			choices: [
				{ id: 1, label: 'Camera 1' },
				{ id: 2, label: 'Camera 2' },
			],
		},
	]),
	canLearnOptionValues: false,
	returnsValue: false,
}

export const ActionDefinitionResponseSchema = z
	.object({
		connectionId: z
			.string()
			.describe('Id of the connection that provides the action, or "internal" for the built-in actions.')
			.meta({ example: ActionDefinitionExample.connectionId }),
		id: z
			.string()
			.describe('Action definition id, used as `definitionId` when adding an action to a button.')
			.meta({ example: ActionDefinitionExample.id }),
		label: z.string().describe('Display name of the action.').meta({ example: ActionDefinitionExample.label }),
		description: z.string().nullable().describe('Longer description of the action.'),
		options: z.array(OptionFieldSchema).describe('Input fields of the action, in display order.'),
		canLearnOptionValues: z
			.boolean()
			.describe('Whether the module can fill in the option values from the current state of the device.'),
		returnsValue: z.boolean().describe('Whether the action returns a value that can be stored in a variable.'),
	})
	.meta({ id: 'ActionDefinition' })

export type ActionDefinitionResponse = z.infer<typeof ActionDefinitionResponseSchema>

function buildActionDefinitionResponse(
	connectionId: string,
	id: string,
	definition: ClientActionDefinition
): ActionDefinitionResponse {
	return ActionDefinitionResponseSchema.parse({
		connectionId,
		id,
		label: definition.label,
		description: definition.description ?? null,
		options: toOptionFields(definition.options),
		canLearnOptionValues: definition.hasLearn,
		returnsValue: !!definition.actionHasResult,
	} satisfies ActionDefinitionResponse)
}

const FeedbackDefinitionExample = {
	connectionId: EXAMPLE_CONNECTION_ID,
	id: 'tally_program',
	label: 'Input is on Program',
	description: null,
	options: toOptionFields([{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }]),
	canLearnOptionValues: false,
	feedbackType: FeedbackEntitySubType.Boolean as const,
	supportsInvert: true,
	supportsStyleOverride: true,
}

export const FeedbackDefinitionResponseSchema = z
	.object({
		connectionId: z
			.string()
			.describe('Id of the connection that provides the feedback, or "internal" for the built-in feedbacks.')
			.meta({ example: FeedbackDefinitionExample.connectionId }),
		id: z
			.string()
			.describe('Feedback definition id, used as `definitionId` when adding a feedback to a button.')
			.meta({ example: FeedbackDefinitionExample.id }),
		label: z.string().describe('Display name of the feedback.').meta({ example: FeedbackDefinitionExample.label }),
		description: z.string().nullable().describe('Longer description of the feedback.'),
		options: z.array(OptionFieldSchema).describe('Input fields of the feedback, in display order.'),
		canLearnOptionValues: z
			.boolean()
			.describe('Whether the module can fill in the option values from the current state of the device.'),
		feedbackType: z
			.enum([FeedbackEntitySubType.Boolean, FeedbackEntitySubType.Advanced, FeedbackEntitySubType.Value])
			.describe('What the feedback gives: "boolean" is true or false, "advanced" is a style, and "value" is any value.')
			.meta({ example: FeedbackDefinitionExample.feedbackType }),
		supportsInvert: z
			.boolean()
			.describe('Whether the result of the feedback can be inverted. Only a boolean feedback can be.'),
		supportsStyleOverride: z
			.boolean()
			.describe('Whether the feedback can be added to a button to change the properties of its style elements.'),
	})
	.meta({ id: 'FeedbackDefinition' })

export type FeedbackDefinitionResponse = z.infer<typeof FeedbackDefinitionResponseSchema>

function buildFeedbackDefinitionResponse(
	connectionId: string,
	id: string,
	definition: ClientFeedbackDefinition
): FeedbackDefinitionResponse {
	return FeedbackDefinitionResponseSchema.parse({
		connectionId,
		id,
		label: definition.label,
		description: definition.description ?? null,
		options: toOptionFields(definition.options),
		canLearnOptionValues: definition.hasLearn,
		feedbackType: definition.feedbackType as FeedbackDefinitionResponse['feedbackType'],
		supportsInvert: definition.feedbackType === FeedbackEntitySubType.Boolean && definition.showInvert,
		supportsStyleOverride: !definition.feedbackStyleOverridesUnsupported,
	} satisfies FeedbackDefinitionResponse)
}

const ElementSectionSchema = z.object({
	id: z.string().describe('Section id.').meta({ example: 'content' }),
	label: z.string().describe('Display name of the section.').meta({ example: 'Content' }),
	fields: z.array(OptionFieldSchema).describe('Properties of the element in this section, in display order.'),
})

const ElementDefinitionExample = {
	type: 'text',
	connectionId: INTERNAL_CONNECTION_ID,
	elementId: 'text',
	name: 'Text',
	description: null,
	sections: [
		{
			id: 'content',
			label: 'Content',
			fields: toOptionFields([{ id: 'text', type: 'textinput', label: 'Button text string', default: '' }]),
		},
	],
}

export const ElementDefinitionResponseSchema = z
	.object({
		type: z
			.string()
			.describe('Element type, such as "text", "image", "box" or "composite".')
			.meta({ example: ElementDefinitionExample.type }),
		connectionId: z
			.string()
			.describe(
				'Id of the connection that provides the element: "internal" for the built-in types, or the connection of a composite element.'
			)
			.meta({ example: ElementDefinitionExample.connectionId }),
		elementId: z
			.string()
			.describe('Id of the element within the connection. For a built-in type, the type itself.')
			.meta({ example: ElementDefinitionExample.elementId }),
		name: z.string().describe('Display name of the element.').meta({ example: ElementDefinitionExample.name }),
		description: z.string().nullable().describe('Longer description of the element.'),
		sections: z
			.array(ElementSectionSchema)
			.describe(
				'Properties of the element, in the sections the web UI shows them in. The field ids are the keys of the options of a style element.'
			),
	})
	.meta({ id: 'ElementDefinition' })

export type ElementDefinitionResponse = z.infer<typeof ElementDefinitionResponseSchema>

function toResponseSection(section: ElementSchemaSection): ElementDefinitionResponse['sections'][number] {
	return { id: section.id, label: section.label, fields: toOptionFields(section.fields) }
}

type BuiltinElementType = Exclude<keyof typeof elementSchemas, 'composite'>

/** The element types that are the same on every button. A composite element is defined by its connection */
const BUILTIN_ELEMENT_TYPES = Object.keys(elementSchemas).filter(
	(type): type is BuiltinElementType => type !== 'composite'
)

function isBuiltinElementType(type: string): type is BuiltinElementType {
	return (BUILTIN_ELEMENT_TYPES as string[]).includes(type)
}

function buildBuiltinElementDefinitionResponse(type: BuiltinElementType): ElementDefinitionResponse {
	// The default name is the one a new element of the type is given
	const { name } = SomeButtonGraphicsElementSchema.parse({ type, id: type })

	return ElementDefinitionResponseSchema.parse({
		type,
		connectionId: INTERNAL_CONNECTION_ID,
		elementId: type,
		name,
		description: null,
		sections: elementSchemas[type].map(toResponseSection),
	} satisfies ElementDefinitionResponse)
}

/** The options of a composite element are stored under their own keys, after the properties every composite has */
function buildCompositeElementDefinitionResponse(
	connectionId: string,
	definition: CompositeElementDefinition
): ElementDefinitionResponse {
	const sections: ElementSchemaSection[] = [
		...elementSchemas.composite,
		{
			id: 'properties',
			label: 'Properties',
			fields: definition.options.map((field) => ({ ...field, id: compositeElementOptionKey(field.id) })),
		},
	]

	return ElementDefinitionResponseSchema.parse({
		type: 'composite',
		connectionId,
		elementId: definition.id,
		name: definition.name,
		description: definition.description ?? null,
		sections: sections.map(toResponseSection),
	} satisfies ElementDefinitionResponse)
}

function buildCompositeElementDefinitionResponseOrOmit(
	connectionId: string,
	definition: CompositeElementDefinition
): ElementDefinitionResponse | null {
	return buildOrOmit(`composite element "${definition.id}" of connection "${connectionId}"`, () =>
		buildCompositeElementDefinitionResponse(connectionId, definition)
	)
}

/** The element definitions of one connection: the built-in types for `internal`, else its composite elements */
function listConnectionElementDefinitions(
	definitions: InstanceDefinitions,
	connectionId: string
): ElementDefinitionResponse[] {
	if (connectionId === INTERNAL_CONNECTION_ID) return BUILTIN_ELEMENT_TYPES.map(buildBuiltinElementDefinitionResponse)

	return Object.values(definitions.getAllCompositeElementDefinitions()[connectionId] ?? {})
		.sort((a, b) => a.id.localeCompare(b.id))
		.map((definition) => buildCompositeElementDefinitionResponseOrOmit(connectionId, definition))
		.filter((definition) => definition !== null)
}

type DefinitionsRestContext = {
	definitions: InstanceDefinitions
	/** Whether a connection exists, running or not. True for the ones Companion provides itself, such as `internal` */
	connectionExists: (connectionId: string) => boolean
}

const defineDefinitionsEndpointSpec = createRestEndpointSpecFactory<DefinitionsRestContext>()

function assertConnectionExists(context: DefinitionsRestContext, connectionId: string): void {
	if (!context.connectionExists(connectionId)) throw RestApiError.notFound('Connection not found')
}

function collection<T>(items: T[]) {
	return collectionResponse(items, { total: items.length, limit: items.length, offset: 0 })
}

/**
 * The endpoints to list the definitions of a kind of entity, of every connection or of one, and to get one
 */
function defineEntityDefinitionEndpointSpecs<
	TType extends EntityModelType,
	TResponseSchema extends z.ZodType<{ connectionId: string; id: string }>,
>(config: {
	entityType: TType
	path: string
	/** How to name one definition and several, for the docs, eg "an action" and "actions" */
	one: string
	plural: string
	responseSchema: TResponseSchema
	example: z.output<TResponseSchema>
	build: (connectionId: string, id: string, definition: EntityDefinitionOfType[TType]) => z.output<TResponseSchema>
}): RestEndpointSpec<DefinitionsRestContext>[] {
	const { entityType, path, one, plural, responseSchema, example } = config

	const buildOrOmitDefinition = (connectionId: string, id: string, definition: EntityDefinitionOfType[TType]) => {
		// Placeholders for entities that failed to load can not be added
		if (definition.hiddenFromPicker) return null
		return buildOrOmit(`${entityType} "${id}" of connection "${connectionId}"`, () =>
			config.build(connectionId, id, definition)
		)
	}

	const listConnection = (definitions: InstanceDefinitions, connectionId: string) =>
		Object.entries(definitions.getAllEntityDefinitions(entityType)[connectionId] ?? {})
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([id, definition]) => buildOrOmitDefinition(connectionId, id, definition))
			.filter((definition) => definition !== null)

	return [
		defineDefinitionsEndpointSpec(
			{
				method: 'get',
				path,
				scopes: ['read'],
				tags: DEFINITIONS_API_TAGS,
				summary: `List ${entityType} definitions`,
				description: `Returns the ${plural} that can be added to a button, of every connection, with their option fields. A connection only reports its ${plural} while it is running.`,
				response: {
					status: 200,
					description: `List of ${entityType} definitions`,
					schema: createCollectionSchema(responseSchema),
				},
				examples: {
					response: collection([example]),
				},
				errorResponses,
			},
			({ definitions }) => {
				return () => {
					const connectionIds = Object.keys(definitions.getAllEntityDefinitions(entityType)).sort()
					return { body: collection(connectionIds.flatMap((id) => listConnection(definitions, id))) }
				}
			}
		),

		defineDefinitionsEndpointSpec(
			{
				method: 'get',
				path: `${path}/:connectionId`,
				scopes: ['read'],
				tags: DEFINITIONS_API_TAGS,
				summary: `List the ${entityType} definitions of a connection`,
				description: `Returns the ${plural} of one connection that can be added to a button, with their option fields. A connection only reports its ${plural} while it is running, so the list is empty while it is not.`,
				request: {
					params: connectionParams,
				},
				response: {
					status: 200,
					description: `List of ${entityType} definitions`,
					schema: createCollectionSchema(responseSchema),
				},
				examples: {
					response: collection([example]),
				},
				errorResponses,
			},
			(context) => {
				return ({ params }) => {
					assertConnectionExists(context, params.connectionId)
					return { body: collection(listConnection(context.definitions, params.connectionId)) }
				}
			}
		),

		defineDefinitionsEndpointSpec(
			{
				method: 'get',
				path: `${path}/:connectionId/:definitionId`,
				scopes: ['read'],
				tags: DEFINITIONS_API_TAGS,
				summary: `Get ${one} definition`,
				description: `Returns ${one} definition with its option fields. A connection only reports its ${plural} while it is running, so this is not found while it is not.`,
				request: {
					params: entityDefinitionParams,
				},
				response: {
					status: 200,
					description: `The ${entityType} definition`,
					schema: createSuccessSchema(responseSchema),
				},
				examples: {
					response: successResponse(example),
				},
				errorResponses,
			},
			(context) => {
				return ({ params }) => {
					const { connectionId, definitionId } = params
					assertConnectionExists(context, connectionId)

					const definition = context.definitions.getEntityDefinition(entityType, connectionId, definitionId)
					const response = definition ? buildOrOmitDefinition(connectionId, definitionId, definition) : null
					if (!response) throw RestApiError.notFound('Definition not found')

					return { body: successResponse(response) }
				}
			}
		),
	]
}

const definitionsEndpointSpecs: RestEndpointSpec<DefinitionsRestContext>[] = [
	...defineEntityDefinitionEndpointSpecs({
		entityType: EntityModelType.Action,
		path: '/actions',
		one: 'an action',
		plural: 'actions',
		responseSchema: ActionDefinitionResponseSchema,
		example: ActionDefinitionExample,
		build: buildActionDefinitionResponse,
	}),

	...defineEntityDefinitionEndpointSpecs({
		entityType: EntityModelType.Feedback,
		path: '/feedbacks',
		one: 'a feedback',
		plural: 'feedbacks',
		responseSchema: FeedbackDefinitionResponseSchema,
		example: FeedbackDefinitionExample,
		build: buildFeedbackDefinitionResponse,
	}),

	defineDefinitionsEndpointSpec(
		{
			method: 'get',
			path: '/elements',
			scopes: ['read'],
			tags: DEFINITIONS_API_TAGS,
			summary: 'List style element definitions',
			description:
				'Returns the element types a button style can contain, of every connection, with the fields of their properties. The built-in types are those of the "internal" connection. Composite elements are listed per connection, and only while the connection is running.',
			response: {
				status: 200,
				description: 'List of element definitions',
				schema: createCollectionSchema(ElementDefinitionResponseSchema),
			},
			examples: {
				response: collection([ElementDefinitionExample]),
			},
			errorResponses,
		},
		({ definitions }) => {
			return () => {
				const connectionIds = [
					...new Set([INTERNAL_CONNECTION_ID, ...Object.keys(definitions.getAllCompositeElementDefinitions())]),
				].sort()
				return {
					body: collection(connectionIds.flatMap((id) => listConnectionElementDefinitions(definitions, id))),
				}
			}
		}
	),

	defineDefinitionsEndpointSpec(
		{
			method: 'get',
			path: '/elements/:connectionId',
			scopes: ['read'],
			tags: DEFINITIONS_API_TAGS,
			summary: 'List the style element definitions of a connection',
			description:
				'Returns the element types of one connection, with the fields of their properties. Use "internal" for the built-in types. A connection only reports its composite elements while it is running, so the list is empty while it is not.',
			request: {
				params: connectionParams,
			},
			response: {
				status: 200,
				description: 'List of element definitions',
				schema: createCollectionSchema(ElementDefinitionResponseSchema),
			},
			examples: {
				response: collection([ElementDefinitionExample]),
			},
			errorResponses,
		},
		(context) => {
			return ({ params }) => {
				assertConnectionExists(context, params.connectionId)
				return { body: collection(listConnectionElementDefinitions(context.definitions, params.connectionId)) }
			}
		}
	),

	defineDefinitionsEndpointSpec(
		{
			method: 'get',
			path: '/elements/:connectionId/:elementId',
			scopes: ['read'],
			tags: DEFINITIONS_API_TAGS,
			summary: 'Get a style element definition',
			description:
				'Returns one element type with the fields of its properties. A built-in type is `internal/<type>`. A connection only reports its composite elements while it is running, so they are not found while it is not.',
			request: {
				params: elementDefinitionParams,
			},
			response: {
				status: 200,
				description: 'The element definition',
				schema: createSuccessSchema(ElementDefinitionResponseSchema),
			},
			examples: {
				response: successResponse(ElementDefinitionExample),
			},
			errorResponses,
		},
		(context) => {
			return ({ params }) => {
				const { connectionId, elementId } = params
				assertConnectionExists(context, connectionId)

				let response: ElementDefinitionResponse | null = null
				if (connectionId === INTERNAL_CONNECTION_ID) {
					if (isBuiltinElementType(elementId)) response = buildBuiltinElementDefinitionResponse(elementId)
				} else {
					const definition = context.definitions.getCompositeElementDefinition(connectionId, elementId)
					if (definition) response = buildCompositeElementDefinitionResponseOrOmit(connectionId, definition)
				}
				if (!response) throw RestApiError.notFound('Definition not found')

				return { body: successResponse(response) }
			}
		}
	),
]

/**
 * Create the definitions router for /api/v2/definitions/v1
 */
export function createDefinitionsRouter(
	instanceController: Pick<InstanceController, 'definitions' | 'getAllConnectionIds'>
): Express.Router {
	const router = Express.Router()

	const context: DefinitionsRestContext = {
		definitions: instanceController.definitions,
		connectionExists: (connectionId) =>
			isVirtualConnectionId(connectionId) || instanceController.getAllConnectionIds().includes(connectionId),
	}

	for (const endpointSpec of definitionsEndpointSpecs) {
		mountRestEndpoint(router, endpointSpec.createEndpoint(context))
	}

	return router
}

/**
 * Register all /definitions paths in the OpenAPI registry.
 */
export function registerDefinitionsPaths(registry: OpenAPIRegistry): void {
	for (const endpointSpec of definitionsEndpointSpecs) {
		registerRestEndpoint(registry, DEFINITIONS_API_BASE_PATH, endpointSpec.contract)
	}
}
