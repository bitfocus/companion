import { EventEmitter } from 'node:events'
import express from 'express'
import supertest from 'supertest'
import { describe, expect, test, vi } from 'vitest'
import { CreateBankControlId } from '../../../../shared-lib/lib/ControlId.js'
import { EntityModelType, FeedbackEntitySubType } from '../../../../shared-lib/lib/Model/EntityModel.js'
import type { SomeButtonGraphicsElement } from '../../../../shared-lib/lib/Model/StyleLayersModel.js'
import type { ControlDependencies } from '../../../lib/Controls/ControlDependencies.js'
import { ControlButtonLayered } from '../../../lib/Controls/ControlTypes/Button/Layered.js'
import type { SomeControl } from '../../../lib/Controls/IControlFragments.js'
import { ReferencedLocationsIndex } from '../../../lib/Controls/ReferencedLocationsIndex.js'
import { REST_API_SURFACE_ID } from '../../../lib/Controls/RestApi/ButtonPresses.js'
import { BUTTONS_API_BASE_PATH } from '../../../lib/Controls/RestApi/ButtonsContext.js'
import { createButtonsRestApiRouter } from '../../../lib/Controls/RestApi/ButtonsRestApi.js'
import type { InstanceConfigStore } from '../../../lib/Instance/ConfigStore.js'
import {
	InstanceDefinitions,
	type ActionDefinition,
	type CompositeElementDefinition,
	type FeedbackDefinition,
} from '../../../lib/Instance/Definitions.js'
import { REST_API_BASE_PATH } from '../../../lib/Service/RestApi/constants.js'
import { createRestApiRouter } from '../../../lib/Service/RestApi/RestApiRouter.js'
import { VariableDependencyRegistry } from '../../../lib/Variables/DependencyRegistry.js'
import {
	createTestEnabledUserConfig,
	createTestRestApiResources,
	createTestTokenStore,
} from '../../Service/RestApi/RestApiTestHelpers.js'

/**
 * The editing endpoints of the buttons API, against a real layered button, so that what a request changes is what
 * the web UI would see
 */

const { store: tokenStore, mint } = createTestTokenStore()
const tokens = {
	read: mint(['read']),
	write: mint(['read', 'write']),
	execute: mint(['read', 'execute']),
}

const CONTROL_ID = CreateBankControlId('button1')
const PAGE_UP_ID = CreateBankControlId('pageup1')
const CONNECTION_ID = 'conn1'
const BUTTON_PATH = `${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${CONTROL_ID}`

const programDefinition = {
	entityType: EntityModelType.Action,
	label: 'Set input on Program',
	description: undefined,
	options: [{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }],
	hasLearn: false,
	actionHasResult: false,
} as unknown as ActionDefinition

const tallyDefinition = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Boolean,
	feedbackStyle: { bgcolor: 0xff0000 },
	showInvert: true,
	label: 'Tally',
	description: undefined,
	options: [{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }],
	hasLearn: false,
} as unknown as FeedbackDefinition

const levelDefinition = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Value,
	label: 'Level',
	description: undefined,
	options: [],
	hasLearn: false,
} as unknown as FeedbackDefinition

const colourDefinition = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Advanced,
	label: 'Colour',
	description: undefined,
	options: [],
	hasLearn: false,
} as unknown as FeedbackDefinition

/** Like the built-in "Logic: AND" */
const andDefinition = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Boolean,
	label: 'And',
	description: undefined,
	options: [],
	hasLearn: false,
	supportsChildGroups: [
		{
			type: EntityModelType.Feedback,
			feedbackListType: FeedbackEntitySubType.Boolean,
			groupId: 'default',
			entityTypeLabel: 'condition',
			label: 'Conditions',
		},
	],
} as unknown as FeedbackDefinition

/** Like the built-in "Logic: If statement" */
const ifDefinition = {
	entityType: EntityModelType.Action,
	label: 'If',
	description: undefined,
	options: [],
	hasLearn: false,
	supportsChildGroups: [
		{
			type: EntityModelType.Feedback,
			feedbackListType: FeedbackEntitySubType.Boolean,
			groupId: 'condition',
			entityTypeLabel: 'condition',
			label: 'When True',
		},
	],
} as unknown as ActionDefinition

const meterDefinition = {
	id: 'meter',
	name: 'Meter',
	description: undefined,
	options: [{ id: 'level', type: 'number', label: 'Level', default: 3, min: 0, max: 10 }],
	elements: [],
} as unknown as CompositeElementDefinition

function createDeps(definitions: InstanceDefinitions): ControlDependencies {
	return {
		surfaces: {} as any,
		pageStore: { getLocationOfControlId: vi.fn(() => null) } as any,
		getPageVariableEntities: () => null,
		triggerEvents: null as any,
		expressionVariableNamesMap: null as any,
		internalModule: {
			entityUpgrade: vi.fn(() => undefined),
			visitEntityReferences: vi.fn(),
			entityUpdate: vi.fn(),
			entityDelete: vi.fn(),
			onVariablesChanged: vi.fn(),
		} as any,
		instance: {
			definitions,
			processManager: {
				connectionEntityUpdate: vi.fn(async () => undefined),
				connectionEntityDelete: vi.fn(async () => undefined),
				connectionEntityLearnOptions: vi.fn(async () => undefined),
			} as any,
			getInstanceStatus: vi.fn(() => undefined),
		} as any,
		variableValues: Object.assign(new EventEmitter(), {
			createVariablesAndExpressionParser: vi.fn(() => ({
				executeExpression: vi.fn(() => ({ ok: true, value: 1, variableIds: new Set<string>() })),
			})),
		}) as any,
		userconfig: {} as any,
		graphics: Object.assign(new EventEmitter(), {
			renderPixelBuffers: vi.fn(),
			getCachedRender: vi.fn(() => undefined),
		}) as any,
		actionRunner: {} as any,
		dbTable: { set: vi.fn(), delete: vi.fn() } as any,
		events: new EventEmitter() as any,
		changeEvents: new EventEmitter() as any,
		renderClock: { subscribe: vi.fn(() => () => {}) } as any,
		variableDependencies: new VariableDependencyRegistry(),
		linkButtons: null as any,
		referencedLocations: new ReferencedLocationsIndex(),
		customActionInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn() } as any,
		customFeedbackInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn(), evaluateLive: vi.fn() } as any,
		controlsAccessor: {
			getControl: vi.fn(() => undefined),
			pressControl: vi.fn(() => false),
			rotateControl: vi.fn(() => false),
		},
	}
}

function createService() {
	const definitions = new InstanceDefinitions({
		getConfigOfTypeForId: () => undefined,
	} as unknown as InstanceConfigStore)
	definitions.setActionDefinitions(CONNECTION_ID, { program: programDefinition })
	definitions.setFeedbackDefinitions(CONNECTION_ID, {
		tally: tallyDefinition,
		level: levelDefinition,
		colour: colourDefinition,
	})
	definitions.setFeedbackDefinitions('internal', { logic_and: andDefinition })
	definitions.setActionDefinitions('internal', { logic_if: ifDefinition })
	vi.spyOn(definitions, 'getCompositeElementDefinition').mockImplementation((connectionId, elementId) =>
		connectionId === CONNECTION_ID && elementId === 'meter' ? meterDefinition : undefined
	)

	const button = new ControlButtonLayered(createDeps(definitions), CONTROL_ID, null, false)
	const pageUp = { controlId: PAGE_UP_ID, type: 'pageup', supportsOptions: false, supportsEntities: false } as any
	const controls = new Map<string, SomeControl>([
		[CONTROL_ID, button],
		[PAGE_UP_ID, pageUp],
	])

	const controlsController = {
		createButtonControl: vi.fn(),
		deleteControl: vi.fn(),
		pressControl: vi.fn((_controlId: string, _pressed: boolean, _source: unknown) => true),
		rotateControl: vi.fn((_controlId: string, _delta: number, _surfaceId: string | undefined) => true),
	}

	const restApiRouter = createRestApiRouter(
		createTestRestApiResources({
			controls: {
				createRestApiRouter: (logger) =>
					createButtonsRestApiRouter({
						logger,
						controls,
						controlsController,
						pageStore: {
							getLocationOfControlId: () => ({ pageNumber: 1, row: 0, column: 1 }),
							getPageId: () => 'page1',
						} as any,
						definitions,
						userconfig: { getKey: () => ({ minRow: 0, maxRow: 3, minColumn: 0, maxColumn: 7 }) } as any,
					}),
			},
		}),
		createTestEnabledUserConfig(),
		tokenStore,
		{ appVersion: '5.0.0-test' }
	)

	const app = express()
	app.use(express.json({ strict: false }))
	app.use(REST_API_BASE_PATH, restApiRouter)

	const request = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, token = tokens.write) =>
		supertest(app)[method](`${BUTTON_PATH}${path}`).set('Authorization', `Bearer ${token}`)

	return { app, button, controlsController, definitions, request }
}

describe('REST API button editing', () => {
	describe('options', () => {
		test('a button shows its options', async () => {
			const { request } = createService()
			const res = await request('get', '', tokens.read)

			expect(res.status).toBe(200)
			expect(res.body.data.options).toEqual({
				stepProgression: 'auto',
				stepExpression: '',
				rotaryActions: false,
				notes: '',
			})
		})

		test('changes options', async () => {
			const { button, request } = createService()
			const res = await request('patch', '').send({ options: { rotaryActions: true, notes: 'hello' } })

			expect(res.status).toBe(200)
			expect(res.body.data.options.rotaryActions).toBe(true)
			expect(button.options.rotaryActions).toBe(true)
			expect(button.options.notes).toBe('hello')
			// Rotation sets appear with the option
			expect(res.body.data.steps[0].actionSets.map((set: any) => set.id)).toEqual([
				'down',
				'up',
				'rotate-left',
				'rotate-right',
			])
		})

		test('changes the step progression to an expression', async () => {
			const { button, request } = createService()
			const res = await request('patch', '').send({
				options: { stepProgression: 'expression', stepExpression: '$(internal:time_s) % 2' },
			})

			expect(res.status).toBe(200)
			expect(button.options.stepProgression).toBe('expression')
			expect(button.options.stepExpression).toBe('$(internal:time_s) % 2')
		})

		test('refuses an invalid step expression, changing nothing', async () => {
			const { button, request } = createService()
			const res = await request('patch', '').send({ options: { stepExpression: '1 +', notes: 'x' } })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['options.stepExpression'])
			expect(button.options.notes).toBe('')
		})

		test('refuses an unknown option, a value of the wrong type, or no options', async () => {
			const { button, request } = createService()

			for (const options of [{ nope: 1 }, { rotaryActions: 'yes' }, {}]) {
				const res = await request('patch', '').send({ options })
				expect(res.status).toBe(400)
			}
			expect(button.options.rotaryActions).toBe(false)
		})

		test('a button type without options is refused', async () => {
			const { app } = createService()
			const res = await supertest(app)
				.patch(`${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${PAGE_UP_ID}`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { notes: 'x' } })

			expect(res.status).toBe(409)
		})

		test('needs the write scope', async () => {
			const { button, request } = createService()
			const res = await request('patch', '', tokens.execute).send({ options: { notes: 'x' } })

			expect(res.status).toBe(403)
			expect(button.options.notes).toBe('')
		})
	})

	describe('pressing', () => {
		test('a press is released shortly after', async () => {
			const { controlsController, request } = createService()
			const res = await request('post', '/press', tokens.execute)

			expect(res.status).toBe(204)
			const source = { surfaceId: REST_API_SURFACE_ID, pressEvents: null }
			expect(controlsController.pressControl.mock.calls).toEqual([[CONTROL_ID, true, source]])

			await vi.waitFor(() => expect(controlsController.pressControl).toHaveBeenCalledTimes(2))
			expect(controlsController.pressControl.mock.calls).toEqual([
				[CONTROL_ID, true, source],
				[CONTROL_ID, false, source],
			])
		})

		test('down and up are separate', async () => {
			const { controlsController, request } = createService()
			await request('post', '/down', tokens.execute)
			await new Promise((resolve) => setTimeout(resolve, 50))
			expect(controlsController.pressControl.mock.calls.map((call) => call[1])).toEqual([true])

			await request('post', '/up', tokens.execute)
			expect(controlsController.pressControl.mock.calls.map((call) => call[1])).toEqual([true, false])
		})

		test('a hold made during a press is not released by the press', async () => {
			const { controlsController, request } = createService()
			await request('post', '/press', tokens.execute)
			await request('post', '/down', tokens.execute)
			await new Promise((resolve) => setTimeout(resolve, 50))

			expect(controlsController.pressControl.mock.calls.map((call) => call[1])).toEqual([true])
		})

		test('a repeated down does not press again, which would restart the held actions', async () => {
			const { controlsController, request } = createService()
			await request('post', '/down', tokens.execute)
			await request('post', '/down', tokens.execute)
			await request('post', '/up', tokens.execute)

			expect(controlsController.pressControl.mock.calls.map((call) => call[1])).toEqual([true, false])
		})

		test('rotates by a number of steps', async () => {
			const { controlsController, request } = createService()
			const left = await request('post', '/rotate', tokens.execute).send({ direction: 'left', steps: 3 })
			const right = await request('post', '/rotate', tokens.execute).send({ direction: 'right' })

			expect(left.status).toBe(204)
			expect(right.status).toBe(204)
			expect(controlsController.rotateControl.mock.calls).toEqual([
				[CONTROL_ID, -3, REST_API_SURFACE_ID],
				[CONTROL_ID, 1, REST_API_SURFACE_ID],
			])
		})

		test('refuses an unknown direction or too many steps', async () => {
			const { controlsController, request } = createService()
			for (const body of [{ direction: 'up' }, { direction: 'left', steps: 0 }, { direction: 'left', steps: 101 }]) {
				const res = await request('post', '/rotate', tokens.execute).send(body)
				expect(res.status).toBe(400)
			}
			expect(controlsController.rotateControl).not.toHaveBeenCalled()
		})

		test('an unknown button is not found', async () => {
			const { app, controlsController } = createService()
			const res = await supertest(app)
				.post(`${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${CreateBankControlId('nope')}/press`)
				.set('Authorization', `Bearer ${tokens.execute}`)

			expect(res.status).toBe(404)
			expect(controlsController.pressControl).not.toHaveBeenCalled()
		})

		test('needs the execute scope', async () => {
			const { controlsController, request } = createService()
			const res = await request('post', '/press', tokens.write)

			expect(res.status).toBe(403)
			expect(controlsController.pressControl).not.toHaveBeenCalled()
		})
	})

	describe('steps', () => {
		test('adds, renames, swaps and removes steps', async () => {
			const { button, request } = createService()

			const added = await request('post', '/steps')
			expect(added.status).toBe(201)
			expect(added.headers.location).toBe(`${BUTTON_PATH}/steps/1`)
			expect(added.body.data).toEqual({
				id: '1',
				name: null,
				actionSets: [
					{ id: 'down', runWhileHeld: null, controlEvents: true, actions: [] },
					{ id: 'up', runWhileHeld: null, controlEvents: true, actions: [] },
				],
			})

			const renamed = await request('patch', '/steps/1').send({ name: 'Live' })
			expect(renamed.status).toBe(200)
			expect(renamed.body.data.name).toBe('Live')

			expect((await request('post', '/steps/0/swap').send({ stepId: '1' })).status).toBe(204)
			let steps = (await request('get', '')).body.data.steps
			expect(steps.map((step: any) => step.name)).toEqual(['Live', null])

			expect((await request('delete', '/steps/0')).status).toBe(204)
			steps = (await request('get', '')).body.data.steps
			expect(steps.map((step: any) => step.id)).toEqual(['1'])
			expect(Object.keys(button.actionSets.asNormalButtonSteps())).toEqual(['1'])
		})

		test('an empty name removes it', async () => {
			const { request } = createService()
			await request('patch', '/steps/0').send({ name: 'Live' })

			const res = await request('patch', '/steps/0').send({ name: '' })
			expect(res.body.data.name).toBeNull()
		})

		test('the last step can not be removed', async () => {
			const { request } = createService()
			expect((await request('delete', '/steps/0')).status).toBe(409)
			expect((await request('delete', '/steps/9')).status).toBe(404)
		})

		test('swapping with an unknown step is refused', async () => {
			const { request } = createService()
			expect((await request('post', '/steps/9/swap').send({ stepId: '0' })).status).toBe(404)

			const res = await request('post', '/steps/0/swap').send({ stepId: '9' })
			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['stepId'])
		})

		test('a button whose steps can not be edited is refused', async () => {
			const { app } = createService()
			const res = await supertest(app)
				.post(`${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${PAGE_UP_ID}/steps`)
				.set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(409)
		})
	})

	describe('action sets', () => {
		test('adds held sets', async () => {
			const { request } = createService()

			const first = await request('post', '/steps/0/action-sets').send({ durationMs: 2500 })
			expect(first.status).toBe(201)
			expect(first.headers.location).toBe(`${BUTTON_PATH}/steps/0/action-sets/2500`)
			expect(first.body.data).toEqual({ id: '2500', runWhileHeld: false, controlEvents: true, actions: [] })

			await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })

			const steps = (await request('get', '')).body.data.steps
			expect(steps[0].actionSets.map((set: any) => set.id)).toEqual(['down', 'up', '1000', '2500'])
		})

		test('refuses a duration which already has a set, or is not a whole number of milliseconds', async () => {
			const { request } = createService()
			await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })

			expect((await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })).status).toBe(409)
			for (const body of [{}, { durationMs: 0 }, { durationMs: 1.5 }, { durationMs: '1000' }]) {
				expect((await request('post', '/steps/0/action-sets').send(body)).status).toBe(400)
			}
			expect((await request('post', '/steps/9/action-sets').send({ durationMs: 1000 })).status).toBe(404)
		})

		test('changes the duration and behaviour of a held set', async () => {
			const { request } = createService()
			await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })

			const res = await request('patch', '/steps/0/action-sets/1000').send({
				durationMs: 3000,
				runWhileHeld: true,
				controlEvents: false,
			})
			expect(res.status).toBe(200)
			expect(res.body.data).toEqual({ id: '3000', runWhileHeld: true, controlEvents: false, actions: [] })
			expect((await request('patch', '/steps/0/action-sets/1000').send({ runWhileHeld: true })).status).toBe(404)
		})

		test('refuses a duration which another set has, changing nothing', async () => {
			const { request } = createService()
			await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })
			await request('post', '/steps/0/action-sets').send({ durationMs: 2000 })

			const res = await request('patch', '/steps/0/action-sets/1000').send({ durationMs: 2000, runWhileHeld: true })
			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['durationMs'])

			const steps = (await request('get', '')).body.data.steps
			expect(steps[0].actionSets[2]).toMatchObject({ id: '1000', runWhileHeld: false })
		})

		test('only a held set has a duration, changing nothing', async () => {
			const { request } = createService()
			const res = await request('patch', '/steps/0/action-sets/down').send({
				durationMs: 500,
				runWhileHeld: true,
				controlEvents: false,
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual(['durationMs', 'runWhileHeld'])
			const steps = (await request('get', '')).body.data.steps
			expect(steps[0].actionSets[0].controlEvents).toBe(true)
		})

		test('turns off control events of the press set', async () => {
			const { button, request } = createService()
			const res = await request('patch', '/steps/0/action-sets/down').send({ controlEvents: false })

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual({ id: 'down', runWhileHeld: null, controlEvents: false, actions: [] })
			expect(button.actionSets.asNormalButtonSteps()['0'].action_sets.down.controlEvents).toBe(false)
		})

		test('a rotation set has no control events', async () => {
			const { request } = createService()
			await request('patch', '').send({ options: { rotaryActions: true } })

			const res = await request('patch', '/steps/0/action-sets/rotate-left').send({ controlEvents: false })
			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['controlEvents'])
		})

		test('removes a held set, but not the press set', async () => {
			const { request } = createService()
			await request('post', '/steps/0/action-sets').send({ durationMs: 1000 })

			expect((await request('delete', '/steps/0/action-sets/down')).status).toBe(409)
			expect((await request('delete', '/steps/0/action-sets/1000')).status).toBe(204)
			expect((await request('delete', '/steps/0/action-sets/1000')).status).toBe(404)
		})
	})

	describe('style elements', () => {
		function ids(elements: readonly SomeButtonGraphicsElement[]): unknown[] {
			return elements.map((element) =>
				element.type === 'group' ? { [element.id]: ids(element.children) } : element.id
			)
		}

		test('adds an element on top', async () => {
			const { button, request } = createService()
			const res = await request('post', '/style/elements').send({ type: 'box' })

			expect(res.status).toBe(201)
			expect(res.body.data).toMatchObject({ type: 'box', name: 'Box', usage: 'auto', children: null })
			expect(res.headers.location).toBe(`${BUTTON_PATH}/style/elements/${res.body.data.id}`)
			expect(ids(button.layeredStyleGetElements())).toEqual(['canvas', 'box0', 'text0', res.body.data.id])
		})

		test('adds elements into a group, before and after another', async () => {
			const { button, request } = createService()
			const group = (await request('post', '/style/elements?afterId=canvas').send({ type: 'group' })).body.data.id
			const first = (await request('post', `/style/elements?parentId=${group}`).send({ type: 'text' })).body.data.id
			const before = await request('post', `/style/elements?parentId=${group}&beforeId=${first}`).send({ type: 'box' })
			const after = await request('post', `/style/elements?parentId=${group}&afterId=${first}`).send({ type: 'line' })

			expect(before.status).toBe(201)
			expect(after.status).toBe(201)
			expect(ids(button.layeredStyleGetElements())).toEqual([
				'canvas',
				{ [group]: [before.body.data.id, first, after.body.data.id] },
				'box0',
				'text0',
			])
		})

		test('adds a composite element of a connection', async () => {
			const { button, request } = createService()
			const res = await request('post', '/style/elements').send({
				type: 'composite',
				connectionId: CONNECTION_ID,
				elementId: 'meter',
			})

			expect(res.status).toBe(201)
			expect(res.body.data).toMatchObject({
				type: 'composite',
				name: 'Meter',
				connectionId: CONNECTION_ID,
				elementId: 'meter',
			})
			expect(res.body.data.options['opt:level']).toEqual({ isExpression: false, value: 3 })
			expect(button.layeredStyleGetElements()).toHaveLength(4)
		})

		test('refuses an element which can not be added, or a place which does not exist', async () => {
			const { button, request } = createService()
			const before = ids(button.layeredStyleGetElements())

			const cases: [string, object, number][] = [
				['', { type: 'canvas' }, 400],
				['', { type: 'composite' }, 400],
				['', { type: 'nope' }, 400],
				['', { type: 'composite', connectionId: CONNECTION_ID, elementId: 'gone' }, 422],
				['?parentId=text0', { type: 'box' }, 400],
				['?parentId=nope', { type: 'box' }, 404],
				['?afterId=nope', { type: 'box' }, 404],
				['?beforeId=canvas', { type: 'box' }, 400],
				['?afterId=box0&beforeId=text0', { type: 'box' }, 400],
			]
			for (const [query, body, status] of cases) {
				const res = await request('post', `/style/elements${query}`).send(body)
				expect({ query, body, status: res.status }).toEqual({ query, body, status })
			}
			expect(ids(button.layeredStyleGetElements())).toEqual(before)
		})

		test('renames an element and changes its usage and properties', async () => {
			const { button, request } = createService()
			const res = await request('patch', '/style/elements/text0').send({
				name: 'Title',
				usage: 'text',
				options: { text: { isExpression: false, value: 'CAM 2' } },
			})

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject({ id: 'text0', name: 'Title', usage: 'text' })
			expect(button.layeredStyleGetElements()[2]).toMatchObject({
				name: 'Title',
				usage: 'text',
				text: { isExpression: false, value: 'CAM 2' },
			})
		})

		test('invalid properties change nothing', async () => {
			const { button, request } = createService()
			const res = await request('patch', '/style/elements/text0').send({
				name: 'Title',
				options: { nope: { isExpression: false, value: 1 } },
			})

			expect(res.status).toBe(422)
			expect(button.layeredStyleGetElements()[2].name).toBe('Text')
		})

		test('an empty change or an unknown usage is refused', async () => {
			const { request } = createService()
			expect((await request('patch', '/style/elements/text0').send({})).status).toBe(400)
			expect((await request('patch', '/style/elements/text0').send({ usage: 'nope' })).status).toBe(400)
		})

		test('moves an element into a group and back out', async () => {
			const { button, request } = createService()
			const group = (await request('post', '/style/elements').send({ type: 'group' })).body.data.id

			expect((await request('post', `/style/elements/text0/move?parentId=${group}`)).status).toBe(204)
			expect(ids(button.layeredStyleGetElements())).toEqual(['canvas', 'box0', { [group]: ['text0'] }])

			expect((await request('post', '/style/elements/text0/move?afterId=canvas')).status).toBe(204)
			expect(ids(button.layeredStyleGetElements())).toEqual(['canvas', 'text0', 'box0', { [group]: [] }])
		})

		test('refuses a move which would break the tree', async () => {
			const { button, request } = createService()
			const before = ids(button.layeredStyleGetElements())

			expect((await request('post', '/style/elements/canvas/move')).status).toBe(400)
			expect((await request('post', '/style/elements/box0/move?beforeId=canvas')).status).toBe(400)
			expect((await request('post', '/style/elements/box0/move?parentId=text0')).status).toBe(400)
			expect((await request('post', '/style/elements/nope/move')).status).toBe(404)
			expect(ids(button.layeredStyleGetElements())).toEqual(before)
		})

		test('removes an element, but not the canvas', async () => {
			const { button, request } = createService()

			expect((await request('delete', '/style/elements/box0')).status).toBe(204)
			expect((await request('delete', '/style/elements/canvas')).status).toBe(409)
			expect((await request('delete', '/style/elements/box0')).status).toBe(404)
			expect(ids(button.layeredStyleGetElements())).toEqual(['canvas', 'text0'])
		})

		test('a button whose style can not be edited is refused', async () => {
			const { app } = createService()
			const res = await supertest(app)
				.post(`${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${PAGE_UP_ID}/style/elements`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'box' })

			expect(res.status).toBe(409)
		})
	})

	describe('feedbacks', () => {
		const tally = { type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'tally' }
		const red = { isExpression: false, value: 'rgba(255, 0, 0, 1)' }

		test('a button shows its feedbacks and local variables', async () => {
			const { request } = createService()
			const res = await request('get', '', tokens.read)

			expect(res.body.data).toMatchObject({ feedbacks: [], localVariables: [] })
		})

		test('adds a feedback, which changes the style as its definition says', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send(tally)

			expect(res.status).toBe(201)
			expect(res.headers.location).toBe(`${BUTTON_PATH}/feedbacks/${res.body.data.id}`)
			expect(res.body.data).toMatchObject({
				type: 'feedback',
				definitionId: 'tally',
				isInverted: { isExpression: false, value: false },
				variableName: null,
			})
			expect(res.body.data.styleOverrides).toEqual([
				{ id: expect.any(String), elementId: 'box0', property: 'color', value: expect.anything() },
			])

			const button = (await request('get', '')).body.data
			expect(button.feedbacks.map((feedback: any) => feedback.id)).toEqual([res.body.data.id])
		})

		test('adds an inverted feedback with the style overrides asked for', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({
				...tally,
				isInverted: { isExpression: false, value: true },
				styleOverrides: [{ elementId: 'text0', property: 'color', value: red }],
			})

			expect(res.status).toBe(201)
			expect(res.body.data.isInverted).toEqual({ isExpression: false, value: true })
			expect(res.body.data.styleOverrides).toEqual([
				{ id: expect.any(String), elementId: 'text0', property: 'color', value: red },
			])
		})

		test('refuses an override of an unknown element or property, or an invalid value, adding nothing', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({
				...tally,
				styleOverrides: [
					{ elementId: 'nope', property: 'color', value: red },
					{ elementId: 'text0', property: 'nope', value: red },
					{ elementId: 'text0', property: 'fontsize', value: { isExpression: false, value: 'big' } },
					{ elementId: 'text0', property: 'color', value: { isExpression: true, value: '1 +' } },
				],
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual([
				'styleOverrides.0.elementId',
				'styleOverrides.1.nope',
				'styleOverrides.2.fontsize',
				'styleOverrides.3.color',
			])
			expect((await request('get', '')).body.data.feedbacks).toEqual([])
		})

		test('only a boolean feedback can be given style overrides', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({
				type: 'feedback',
				connectionId: CONNECTION_ID,
				definitionId: 'level',
				styleOverrides: [{ elementId: 'text0', property: 'color', value: red }],
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['styleOverrides'])
		})

		test('a feedback has no variable name', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({ ...tally, variableName: 'tally' })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['variableName'])
		})

		test('changes the inversion and overrides of a feedback, keeping those named', async () => {
			const { request } = createService()
			const added = (
				await request('post', '/feedbacks').send({
					...tally,
					styleOverrides: [
						{ elementId: 'text0', property: 'color', value: red },
						{ elementId: 'box0', property: 'color', value: red },
					],
				})
			).body.data
			const [kept] = added.styleOverrides

			const blue = { isExpression: false, value: 'rgba(0, 0, 255, 1)' }
			const live = { isExpression: false, value: 'LIVE' }
			const res = await request('patch', `/feedbacks/${added.id}`).send({
				isInverted: { isExpression: true, value: '$(internal:time_s) > 1' },
				styleOverrides: [
					{ id: kept.id, elementId: 'text0', property: 'color', value: blue },
					{ elementId: 'text0', property: 'text', value: live },
				],
			})

			expect(res.status).toBe(200)
			expect(res.body.data.isInverted).toEqual({ isExpression: true, value: '$(internal:time_s) > 1' })
			expect(res.body.data.styleOverrides).toEqual([
				{ id: kept.id, elementId: 'text0', property: 'color', value: blue },
				{ id: expect.any(String), elementId: 'text0', property: 'text', value: live },
			])
		})

		test('refuses an override id the feedback does not have, changing nothing', async () => {
			const { request } = createService()
			const added = (await request('post', '/feedbacks').send(tally)).body.data

			const res = await request('patch', `/feedbacks/${added.id}`).send({
				isInverted: { isExpression: false, value: true },
				styleOverrides: [{ id: 'nope', elementId: 'text0', property: 'color', value: red }],
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['styleOverrides.0.id'])
			const feedback = (await request('get', '')).body.data.feedbacks[0]
			expect(feedback.isInverted).toEqual({ isExpression: false, value: false })
			expect(feedback.styleOverrides).toEqual(added.styleOverrides)
		})

		test('refuses two overrides with one id', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({
				...tally,
				styleOverrides: [
					{ id: 'same', elementId: 'text0', property: 'color', value: red },
					{ id: 'same', elementId: 'box0', property: 'color', value: red },
				],
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['styleOverrides.1.id'])
		})

		test('keeps the overrides in the order given, which decides the one that wins', async () => {
			const { request } = createService()
			const added = (
				await request('post', '/feedbacks').send({
					...tally,
					styleOverrides: [
						{ elementId: 'text0', property: 'color', value: red },
						{ elementId: 'box0', property: 'color', value: red },
					],
				})
			).body.data
			const [first, second] = added.styleOverrides

			const res = await request('patch', `/feedbacks/${added.id}`).send({ styleOverrides: [second, first] })

			expect(res.status).toBe(200)
			expect(res.body.data.styleOverrides).toEqual([second, first])
		})

		test('a feedback added in a group gets no style of its own', async () => {
			const { request } = createService()
			const and = (
				await request('post', '/feedbacks').send({ ...tally, connectionId: 'internal', definitionId: 'logic_and' })
			).body.data

			const nested = await request('post', `/feedbacks?parentId=${and.id}&childGroup=default`).send(tally)
			expect(nested.status).toBe(201)
			expect(nested.body.data.styleOverrides).toEqual([])

			const withStyle = await request('post', `/feedbacks?parentId=${and.id}&childGroup=default`).send({
				...tally,
				styleOverrides: [],
			})
			expect(withStyle.status).toBe(422)
			expect(Object.keys(withStyle.body.error.details)).toEqual(['styleOverrides'])
		})

		test('replaces and removes feedbacks', async () => {
			const { request } = createService()
			await request('post', '/feedbacks').send(tally)

			const replaced = await request('put', '/feedbacks').send({ entities: [tally, tally] })
			expect(replaced.status).toBe(200)
			expect(replaced.body.data).toHaveLength(2)

			expect((await request('delete', `/feedbacks/${replaced.body.data[0].id}`)).status).toBe(204)
			const button = (await request('get', '')).body.data
			expect(button.feedbacks.map((feedback: any) => feedback.id)).toEqual([replaced.body.data[1].id])
		})

		test('an action is not a feedback of a button', async () => {
			const { request } = createService()
			const res = await request('post', '/feedbacks').send({
				type: 'action',
				connectionId: CONNECTION_ID,
				definitionId: 'program',
			})

			expect(res.status).toBe(400)
			expect((await request('get', '')).body.data.feedbacks).toEqual([])
		})

		test('a condition inside an action has no style overrides', async () => {
			const { request } = createService()
			const res = await request('post', '/steps/0/action-sets/down/entities').send({
				type: 'action',
				connectionId: 'internal',
				definitionId: 'logic_if',
				children: { condition: [{ ...tally, styleOverrides: [] }] },
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['children.condition.0.styleOverrides'])
		})

		test('a button whose feedbacks can not be edited is refused', async () => {
			const { app } = createService()
			const res = await supertest(app)
				.post(`${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}/${PAGE_UP_ID}/feedbacks`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send(tally)

			expect(res.status).toBe(409)
		})
	})

	describe('local variables', () => {
		const level = { type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'level' }

		test('adds a local variable with a name, and renames it', async () => {
			const { request } = createService()
			const added = await request('post', '/local-variables').send({ ...level, variableName: 'level' })

			expect(added.status).toBe(201)
			expect(added.headers.location).toBe(`${BUTTON_PATH}/local-variables/${added.body.data.id}`)
			expect(added.body.data).toMatchObject({ variableName: 'level', styleOverrides: [] })

			const renamed = await request('patch', `/local-variables/${added.body.data.id}`).send({ variableName: 'gain' })
			expect(renamed.status).toBe(200)
			expect(renamed.body.data.variableName).toBe('gain')

			const button = (await request('get', '')).body.data
			expect(button.localVariables.map((variable: any) => variable.variableName)).toEqual(['gain'])
			expect(button.feedbacks).toEqual([])
		})

		test('refuses an invalid name', async () => {
			const { request } = createService()
			const res = await request('post', '/local-variables').send({ ...level, variableName: 'not valid!' })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ variableName: 'Invalid name "not valid!"' })

			const added = (await request('post', '/local-variables').send({ ...level, variableName: 'level' })).body.data
			const renamed = await request('patch', `/local-variables/${added.id}`).send({ variableName: 'a b' })
			expect(renamed.status).toBe(422)
		})

		test('a condition in a group of a local variable has no name', async () => {
			const { request } = createService()
			const and = (
				await request('post', '/local-variables').send({
					...level,
					connectionId: 'internal',
					definitionId: 'logic_and',
					variableName: 'both',
				})
			).body.data

			const res = await request('post', `/local-variables?parentId=${and.id}&childGroup=default`).send({
				...level,
				definitionId: 'tally',
				variableName: 'tally',
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['variableName'])
		})

		test('replacing them refuses a feedback a local variable can not be, changing nothing', async () => {
			const { request } = createService()
			await request('post', '/local-variables').send({ ...level, variableName: 'level' })

			const res = await request('put', '/local-variables').send({ entities: [{ ...level, definitionId: 'colour' }] })

			expect(res.status).toBe(400)
			const button = (await request('get', '')).body.data
			expect(button.localVariables.map((variable: any) => variable.variableName)).toEqual(['level'])
		})

		test('local variables have no style overrides', async () => {
			const { request } = createService()
			const res = await request('post', '/local-variables').send({
				type: 'feedback',
				connectionId: CONNECTION_ID,
				definitionId: 'tally',
				styleOverrides: [],
			})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['styleOverrides'])
		})
	})

	describe('moving entities', () => {
		const program = { type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' }
		const tally = { type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'tally' }
		const SET_PATH = '/steps/0/action-sets/down/entities'

		async function actionIds(request: ReturnType<typeof createService>['request']): Promise<unknown[]> {
			const button = (await request('get', '')).body.data
			return button.steps[0].actionSets[0].actions.map((action: any) =>
				action.children ? { [action.id]: action.children.condition.map((child: any) => child.id) } : action.id
			)
		}

		test('moves an action before another, and to the end', async () => {
			const { request } = createService()
			const first = (await request('post', SET_PATH).send(program)).body.data.id
			const second = (await request('post', SET_PATH).send(program)).body.data.id

			expect((await request('post', `${SET_PATH}/${second}/move?beforeId=${first}`)).status).toBe(204)
			expect(await actionIds(request)).toEqual([second, first])

			expect((await request('post', `${SET_PATH}/${second}/move`)).status).toBe(204)
			expect(await actionIds(request)).toEqual([first, second])
		})

		test('moves a condition out of one action and into another', async () => {
			const { request } = createService()
			const withCondition = {
				type: 'action',
				connectionId: 'internal',
				definitionId: 'logic_if',
				children: { condition: [tally] },
			}
			const from = (await request('post', SET_PATH).send(withCondition)).body.data
			const to = (await request('post', SET_PATH).send({ ...withCondition, children: {} })).body.data
			const condition = from.children.condition[0].id

			const res = await request('post', `${SET_PATH}/${condition}/move?parentId=${to.id}&childGroup=condition`)
			expect(res.status).toBe(204)
			expect(await actionIds(request)).toEqual([{ [from.id]: [] }, { [to.id]: [condition] }])
		})

		test('refuses a place which the entity can not go, changing nothing', async () => {
			const { request } = createService()
			const action = (await request('post', SET_PATH).send(program)).body.data.id
			const group = (
				await request('post', SET_PATH).send({ type: 'action', connectionId: 'internal', definitionId: 'logic_if' })
			).body.data.id
			const before = await actionIds(request)

			const cases: [string, string, number][] = [
				['nope', '', 404],
				[action, `?afterId=${action}`, 400],
				[action, '?afterId=nope', 404],
				[action, `?parentId=${group}`, 400],
				[action, `?parentId=${group}&childGroup=condition`, 400],
				[action, `?parentId=${group}&childGroup=nope`, 400],
				[group, `?parentId=${group}&childGroup=condition`, 400],
			]
			for (const [id, query, status] of cases) {
				const res = await request('post', `${SET_PATH}/${id}/move${query}`)
				expect({ id, query, status: res.status }).toEqual({ id, query, status })
			}
			expect(await actionIds(request)).toEqual(before)
		})

		test('moves a feedback of the button', async () => {
			const { request } = createService()
			const first = (await request('post', '/feedbacks').send(tally)).body.data.id
			const second = (await request('post', '/feedbacks').send(tally)).body.data.id

			expect((await request('post', `/feedbacks/${first}/move?afterId=${second}`)).status).toBe(204)
			const button = (await request('get', '')).body.data
			expect(button.feedbacks.map((feedback: any) => feedback.id)).toEqual([second, first])
		})
	})
})
