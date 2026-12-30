import express from 'express'
import supertest from 'supertest'
import { describe, expect, test } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import { elementSchemas } from '../../../shared-lib/lib/Graphics/ElementPropertiesSchemas.js'
import { EntityModelType, FeedbackEntitySubType } from '../../../shared-lib/lib/Model/EntityModel.js'
import type {
	ActionDefinition,
	CompositeElementDefinition,
	FeedbackDefinition,
	InstanceDefinitions,
} from '../../lib/Instance/Definitions.js'
import { createDefinitionsRouter, DEFINITIONS_API_BASE_PATH } from '../../lib/Instance/DefinitionsRestApi.js'
import { REST_API_BASE_PATH } from '../../lib/Service/RestApi/constants.js'
import { createRestApiRouter } from '../../lib/Service/RestApi/RestApiRouter.js'
import {
	createTestEnabledUserConfig,
	createTestRestApiResources,
	createTestTokenStore,
} from '../Service/RestApi/RestApiTestHelpers.js'

const { store: tokenStore, mint } = createTestTokenStore()

/** The number field the test definitions have, as the REST API describes it */
const INPUT_FIELD = {
	id: 'input',
	type: 'number',
	label: 'Input',
	description: null,
	tooltip: null,
	visibleWhen: null,
	default: 1,
	supportsExpressions: true,
	min: 1,
	max: 8,
	step: null,
	integer: false,
	clampToRange: false,
	allowAuto: false,
}
const readToken = mint(['read'])

const ACTIONS_PATH = `${REST_API_BASE_PATH}${DEFINITIONS_API_BASE_PATH}/actions`
const FEEDBACKS_PATH = `${REST_API_BASE_PATH}${DEFINITIONS_API_BASE_PATH}/feedbacks`
const ELEMENTS_PATH = `${REST_API_BASE_PATH}${DEFINITIONS_API_BASE_PATH}/elements`

function compositeDefinition(id: string, name: string): CompositeElementDefinition {
	return {
		id,
		name,
		sortKey: null,
		description: undefined,
		options: [{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 100 }],
		elements: [],
	} as unknown as CompositeElementDefinition
}

function definition(label: string, props: Partial<ActionDefinition> = {}): ActionDefinition {
	return {
		label,
		description: undefined,
		options: [{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }],
		hasLearn: false,
		actionHasResult: undefined,
		...props,
	} as unknown as ActionDefinition
}

function feedbackDefinition(label: string, props: Partial<FeedbackDefinition> = {}): FeedbackDefinition {
	return {
		label,
		description: undefined,
		options: [{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }],
		hasLearn: false,
		feedbackType: FeedbackEntitySubType.Boolean,
		showInvert: true,
		...props,
	} as unknown as FeedbackDefinition
}

function createService(
	extraActions: Record<string, ActionDefinition> = {},
	extraComposites: Record<string, CompositeElementDefinition> = {}
) {
	const allDefinitions = {
		[EntityModelType.Action]: {
			conn1: {
				program: definition('Set program'),
				broken: definition('Broken', { hiddenFromPicker: true }),
				...extraActions,
			},
			internal: {
				button_text: definition('Set button text', { hasLearn: true, actionHasResult: true }),
			},
		},
		[EntityModelType.Feedback]: {
			conn1: {
				tally: feedbackDefinition('Tally'),
				level: feedbackDefinition('Level', { feedbackType: FeedbackEntitySubType.Value }),
				broken: feedbackDefinition('Broken', { hiddenFromPicker: true }),
			},
			internal: {
				variable_value: feedbackDefinition('Variable value', {
					feedbackStyleOverridesUnsupported: true,
					showInvert: false,
				}),
			},
		},
	}
	const allComposites: Record<string, Record<string, CompositeElementDefinition>> = {
		conn2: { meter: compositeDefinition('meter', 'Meter'), ...extraComposites },
		conn1: {
			tally: compositeDefinition('tally', 'Tally'),
			clock: { ...compositeDefinition('clock', 'Clock'), description: 'Time of day' },
		},
	}

	const definitions = mockDeep<InstanceDefinitions>()
	definitions.getAllEntityDefinitions.mockImplementation((type) => allDefinitions[type])
	definitions.getEntityDefinition.mockImplementation(
		(type, connectionId, id) => (allDefinitions[type] as any)[connectionId]?.[id]
	)
	definitions.getAllCompositeElementDefinitions.mockReturnValue(allComposites)
	definitions.getCompositeElementDefinition.mockImplementation((connectionId, id) => allComposites[connectionId]?.[id])

	// conn3 exists, but isn't running so has no definitions
	const instanceController = {
		definitions,
		getAllConnectionIds: () => ['conn1', 'conn2', 'conn3'],
	}

	const restApiRouter = createRestApiRouter(
		createTestRestApiResources({
			instance: {
				createRestApiRouter: () => {
					const router = express.Router()
					router.use(DEFINITIONS_API_BASE_PATH, createDefinitionsRouter(instanceController))
					return router
				},
			},
		}),
		createTestEnabledUserConfig(),
		tokenStore,
		{ appVersion: '5.0.0-test' }
	)

	const app = express()
	app.use(express.json())
	app.use(REST_API_BASE_PATH, restApiRouter)
	return app
}

describe('REST API action definitions', () => {
	test('lists the actions of every connection, without hidden placeholders', async () => {
		const res = await supertest(createService()).get(ACTIONS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.meta).toEqual({ total: 2, limit: 2, offset: 0 })
		expect(res.body.data).toEqual([
			{
				connectionId: 'conn1',
				id: 'program',
				label: 'Set program',
				description: null,
				options: [INPUT_FIELD],
				canLearnOptionValues: false,
				returnsValue: false,
			},
			{
				connectionId: 'internal',
				id: 'button_text',
				label: 'Set button text',
				description: null,
				options: [INPUT_FIELD],
				canLearnOptionValues: true,
				returnsValue: true,
			},
		])
	})

	test('lists the actions of one connection', async () => {
		const res = await supertest(createService())
			.get(`${ACTIONS_PATH}/internal`)
			.set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.data.map((d: any) => d.id)).toEqual(['button_text'])
	})

	test('lists nothing for a connection which is not running, and 404s for one which does not exist', async () => {
		const service = createService()
		const stopped = await supertest(service).get(`${ACTIONS_PATH}/conn3`).set('Authorization', `Bearer ${readToken}`)
		expect(stopped.status).toBe(200)
		expect(stopped.body.data).toEqual([])

		const missing = await supertest(service).get(`${ACTIONS_PATH}/nope`).set('Authorization', `Bearer ${readToken}`)
		expect(missing.status).toBe(404)
	})

	test('gets one action', async () => {
		const res = await supertest(createService())
			.get(`${ACTIONS_PATH}/internal/button_text`)
			.set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.data).toMatchObject({ connectionId: 'internal', id: 'button_text', returnsValue: true })
	})

	test('does not get a hidden placeholder, an unknown action, or one of a connection which does not exist', async () => {
		const service = createService()
		for (const path of ['conn1/broken', 'conn1/nope', 'conn3/program', 'nope/program']) {
			const res = await supertest(service).get(`${ACTIONS_PATH}/${path}`).set('Authorization', `Bearer ${readToken}`)
			expect(res.status, path).toBe(404)
		}
	})

	test('omits an action that does not fit the schema, and lists the rest', async () => {
		const bad = definition('Bad', { options: [{ type: 'number', label: 'No id' }] as any })
		const res = await supertest(createService({ bad })).get(ACTIONS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.data.map((d: any) => d.id)).toEqual(['program', 'button_text'])
	})

	test('needs a token', async () => {
		const res = await supertest(createService()).get(ACTIONS_PATH)
		expect(res.status).toBe(401)
	})
})

describe('REST API feedback definitions', () => {
	test('lists the feedbacks of every connection, without hidden placeholders', async () => {
		const res = await supertest(createService()).get(FEEDBACKS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.meta).toEqual({ total: 3, limit: 3, offset: 0 })
		expect(res.body.data).toEqual([
			{
				connectionId: 'conn1',
				id: 'level',
				label: 'Level',
				description: null,
				options: [INPUT_FIELD],
				canLearnOptionValues: false,
				feedbackType: 'value',
				supportsInvert: false,
				supportsStyleOverride: true,
			},
			{
				connectionId: 'conn1',
				id: 'tally',
				label: 'Tally',
				description: null,
				options: [INPUT_FIELD],
				canLearnOptionValues: false,
				feedbackType: 'boolean',
				supportsInvert: true,
				supportsStyleOverride: true,
			},
			{
				connectionId: 'internal',
				id: 'variable_value',
				label: 'Variable value',
				description: null,
				options: [INPUT_FIELD],
				canLearnOptionValues: false,
				feedbackType: 'boolean',
				supportsInvert: false,
				supportsStyleOverride: false,
			},
		])
	})

	test('lists the feedbacks of one connection', async () => {
		const res = await supertest(createService())
			.get(`${FEEDBACKS_PATH}/conn1`)
			.set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect(res.body.data.map((d: any) => d.id)).toEqual(['level', 'tally'])
	})

	test('gets one feedback', async () => {
		const service = createService()
		const res = await supertest(service)
			.get(`${FEEDBACKS_PATH}/conn1/tally`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(res.status).toBe(200)
		expect(res.body.data).toMatchObject({ connectionId: 'conn1', id: 'tally', feedbackType: 'boolean' })

		const hidden = await supertest(service)
			.get(`${FEEDBACKS_PATH}/conn1/broken`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(hidden.status).toBe(404)
	})

	test('needs a token', async () => {
		const res = await supertest(createService()).get(FEEDBACKS_PATH)
		expect(res.status).toBe(401)
	})
})

describe('REST API element definitions', () => {
	test('lists the built-in element types with the fields the web UI edits them with', async () => {
		const res = await supertest(createService()).get(ELEMENTS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		const builtin = res.body.data.filter((d: any) => d.connectionId === 'internal')
		const builtinTypes = Object.keys(elementSchemas).filter((t) => t !== 'composite')
		expect(builtin.map((d: any) => d.type)).toEqual(builtinTypes)
		expect(builtin.map((d: any) => d.elementId)).toEqual(builtinTypes)

		const text = builtin.find((d: any) => d.type === 'text')
		expect(text).toMatchObject({
			type: 'text',
			connectionId: 'internal',
			elementId: 'text',
			name: 'Text',
			description: null,
		})
		// Every field of every built-in type is described, in the sections of the web UI
		for (const definition of builtin) {
			const sections = elementSchemas[definition.type as keyof typeof elementSchemas]
			expect(
				definition.sections.map((s: any) => [s.id, s.label, s.fields.map((f: any) => f.id)]),
				definition.type
			).toEqual(sections.map((s) => [s.id, s.label, s.fields.map((f) => f.id)]))
		}
		expect(text.sections.find((s: any) => s.id === 'content').fields[0]).toEqual({
			id: 'text',
			type: 'text',
			label: 'Button text string',
			description: null,
			tooltip: null,
			visibleWhen: null,
			default: '',
			supportsExpressions: true,
			multiline: false,
			placeholder: null,
			minLength: null,
			pattern: null,
			supportsVariables: true,
		})
		expect(builtin.find((d: any) => d.type === 'canvas').name).toBe('Canvas')
	})

	test('lists composite elements per connection, with their options as stored on the element', async () => {
		const res = await supertest(createService()).get(ELEMENTS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		const composites = res.body.data.filter((d: any) => d.type === 'composite')
		expect(composites.map((d: any) => `${d.connectionId}/${d.elementId}`)).toEqual([
			'conn1/clock',
			'conn1/tally',
			'conn2/meter',
		])
		expect(composites[0]).toMatchObject({ name: 'Clock', description: 'Time of day' })
		expect(composites[2].sections.map((s: any) => s.id)).toEqual([
			...elementSchemas.composite.map((s) => s.id),
			'properties',
		])
		expect(composites[2].sections.at(-1)).toEqual({
			id: 'properties',
			label: 'Properties',
			fields: [{ ...INPUT_FIELD, id: 'opt:level', label: 'Level', default: 0, min: 0, max: 100 }],
		})
		expect(res.body.meta.total).toBe(res.body.data.length)
	})

	test('lists every connection in order, the built-in types under internal', async () => {
		const res = await supertest(createService()).get(ELEMENTS_PATH).set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		expect([...new Set(res.body.data.map((d: any) => d.connectionId))]).toEqual(['conn1', 'conn2', 'internal'])
	})

	test('lists the elements of one connection', async () => {
		const service = createService()
		const composites = await supertest(service)
			.get(`${ELEMENTS_PATH}/conn1`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(composites.status).toBe(200)
		expect(composites.body.data.map((d: any) => d.elementId)).toEqual(['clock', 'tally'])

		const builtin = await supertest(service)
			.get(`${ELEMENTS_PATH}/internal`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(builtin.status).toBe(200)
		expect(builtin.body.data.map((d: any) => d.type)).toEqual(
			Object.keys(elementSchemas).filter((t) => t !== 'composite')
		)

		const stopped = await supertest(service).get(`${ELEMENTS_PATH}/conn3`).set('Authorization', `Bearer ${readToken}`)
		expect(stopped.status).toBe(200)
		expect(stopped.body.data).toEqual([])

		const missing = await supertest(service).get(`${ELEMENTS_PATH}/nope`).set('Authorization', `Bearer ${readToken}`)
		expect(missing.status).toBe(404)
	})

	test('gets one element, built-in or composite', async () => {
		const service = createService()
		const text = await supertest(service)
			.get(`${ELEMENTS_PATH}/internal/text`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(text.status).toBe(200)
		expect(text.body.data).toMatchObject({ type: 'text', connectionId: 'internal', elementId: 'text' })

		const clock = await supertest(service)
			.get(`${ELEMENTS_PATH}/conn1/clock`)
			.set('Authorization', `Bearer ${readToken}`)
		expect(clock.status).toBe(200)
		expect(clock.body.data).toMatchObject({ type: 'composite', connectionId: 'conn1', elementId: 'clock' })
	})

	test('does not get an unknown element', async () => {
		const service = createService()
		for (const path of ['internal/composite', 'internal/nope', 'conn1/nope', 'conn3/clock', 'nope/clock']) {
			const res = await supertest(service).get(`${ELEMENTS_PATH}/${path}`).set('Authorization', `Bearer ${readToken}`)
			expect(res.status, path).toBe(404)
		}
	})

	test('omits a composite element that does not fit the schema, and lists the rest', async () => {
		const bad = { ...compositeDefinition('bad', 'Bad'), options: [{ id: 'level', type: 'number' }] }
		const res = await supertest(createService({}, { bad: bad as unknown as CompositeElementDefinition }))
			.get(ELEMENTS_PATH)
			.set('Authorization', `Bearer ${readToken}`)

		expect(res.status).toBe(200)
		const composites = res.body.data.filter((d: any) => d.type === 'composite')
		expect(composites.map((d: any) => `${d.connectionId}/${d.elementId}`)).toEqual([
			'conn1/clock',
			'conn1/tally',
			'conn2/meter',
		])
	})

	test('needs a token', async () => {
		const res = await supertest(createService()).get(ELEMENTS_PATH)
		expect(res.status).toBe(401)
	})
})
