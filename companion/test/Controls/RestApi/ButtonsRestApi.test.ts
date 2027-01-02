import express from 'express'
import supertest from 'supertest'
import { describe, expect, test, vi } from 'vitest'
import { mockDeep, type DeepMockProxy } from 'vitest-mock-extended'
import { CreateBankControlId, CreateTriggerControlId } from '../../../../shared-lib/lib/ControlId.js'
import type { ActionSetsModel } from '../../../../shared-lib/lib/Model/ActionModel.js'
import type { ControlLocation } from '../../../../shared-lib/lib/Model/Common.js'
import {
	EntityModelType,
	FeedbackEntitySubType,
	type EntityOwner,
	type RawStoreResult,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '../../../../shared-lib/lib/Model/EntityModel.js'
import type { ExpressionOrValue } from '../../../../shared-lib/lib/Model/Options.js'
import {
	SomeButtonGraphicsElementSchema,
	type SomeButtonGraphicsElement,
} from '../../../../shared-lib/lib/Model/StyleLayersModel.js'
import type { ControlEntityInstance } from '../../../lib/Controls/Entities/EntityInstance.js'
import type { EntityInsertPosition } from '../../../lib/Controls/Entities/Types.js'
import type { SomeControl } from '../../../lib/Controls/IControlFragments.js'
import { BUTTONS_API_BASE_PATH } from '../../../lib/Controls/RestApi/ButtonsContext.js'
import { createButtonsRestApiRouter } from '../../../lib/Controls/RestApi/ButtonsRestApi.js'
import type { InstanceConfigStore } from '../../../lib/Instance/ConfigStore.js'
import {
	InstanceDefinitions,
	type ActionDefinition,
	type CompositeElementDefinition,
	type FeedbackDefinition,
} from '../../../lib/Instance/Definitions.js'
import type { IPageStore } from '../../../lib/Page/Store.js'
import { UserError } from '../../../lib/Resources/UserError.js'
import { REST_API_BASE_PATH } from '../../../lib/Service/RestApi/constants.js'
import { createRestApiRouter } from '../../../lib/Service/RestApi/RestApiRouter.js'
import {
	createTestEnabledUserConfig,
	createTestRestApiResources,
	createTestTokenStore,
} from '../../Service/RestApi/RestApiTestHelpers.js'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

const { store: tokenStore, mint } = createTestTokenStore()
const tokens = {
	read: mint(['read']),
	write: mint(['read', 'write']),
}

const BUTTONS_PATH = `${REST_API_BASE_PATH}${BUTTONS_API_BASE_PATH}`

const CONTROL_ID = CreateBankControlId('button1')
const TRIGGER_ID = CreateTriggerControlId('trigger1')
const PAGE_ID = 'page-id-1'
const CONNECTION_ID = 'conn1'
const DOWN_PATH = `${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/down/entities`

const programDefinition = {
	entityType: EntityModelType.Action,
	label: 'Set input on Program',
	description: undefined,
	options: [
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
		{ id: 'note', type: 'static-text', label: 'Note', value: 'Info' },
		{ id: 'wide', type: 'checkbox', label: 'Wide', default: false },
		{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 10, allowInvalidValues: true },
	],
	hasLearn: false,
	actionHasResult: false,
} as unknown as ActionDefinition

/** Like the built-in "wait": an expression field that allows invalid values */
const waitDefinition = {
	entityType: EntityModelType.Action,
	label: 'Wait',
	description: undefined,
	options: [
		{
			id: 'time',
			type: 'expression',
			label: 'Time expression (ms)',
			default: '1000',
			disableAutoExpression: true,
			allowInvalidValues: true,
		},
	],
	hasLearn: false,
	actionHasResult: false,
} as unknown as ActionDefinition

/** An action which gives a result, and has outputs like one which runs a custom action */
const fetchDefinition = {
	entityType: EntityModelType.Action,
	label: 'Fetch',
	description: undefined,
	options: [],
	hasLearn: false,
	actionHasResult: true,
	actionOutputs: [{ id: 'status', label: 'Status' }],
} as unknown as ActionDefinition

/** Like the built-in "If" action, which holds a condition and actions */
const ifDefinition = {
	entityType: EntityModelType.Action,
	label: 'Logic: If statement',
	description: undefined,
	options: [],
	hasLearn: false,
	actionHasResult: false,
	supportsChildGroups: [
		{
			type: EntityModelType.Feedback,
			feedbackListType: FeedbackEntitySubType.Boolean,
			groupId: 'condition',
			entityTypeLabel: 'condition',
			label: 'When True',
		},
		{ type: EntityModelType.Action, groupId: 'actions', entityTypeLabel: 'action', label: 'Then', maximumChildren: 2 },
	],
} as unknown as ActionDefinition

const internalConditionDefinition = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Boolean,
	label: 'Variable check',
	description: undefined,
	options: [],
	hasLearn: false,
	showInvert: true,
} as unknown as FeedbackDefinition

const conditionDefinition = {
	entityType: EntityModelType.Feedback,
	label: 'Input is on program',
	description: undefined,
	feedbackType: FeedbackEntitySubType.Boolean,
	options: [{ id: 'input', type: 'number', label: 'Input', default: 1, min: 1, max: 8 }],
	hasLearn: false,
	showInvert: true,
} as unknown as FeedbackDefinition

const meterDefinition = {
	id: 'meter',
	name: 'Meter',
	sortKey: null,
	description: undefined,
	options: [{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 100 }],
	elements: [],
} as unknown as CompositeElementDefinition

function makeAction(id: string, input: number): SomeEntityModel {
	return {
		type: EntityModelType.Action,
		id,
		connectionId: CONNECTION_ID,
		definitionId: 'program',
		options: { input: { isExpression: false, value: input } },
		upgradeIndex: undefined,
	}
}

/** Make an action hold a condition, as the "When True" group of "Logic: If statement" does */
function addCondition(action: SomeEntityModel): void {
	action.children = {
		condition: [
			{
				type: EntityModelType.Feedback,
				id: 'cond1',
				connectionId: CONNECTION_ID,
				definitionId: 'on_program',
				options: { input: { isExpression: false, value: 1 } },
				upgradeIndex: undefined,
			},
		],
	}
}

/**
 * A layered button kept in memory. The mutators change the same model the REST API reads back, so a test can see
 * the effect of a request the way the web UI would.
 */
function createFakeButton(editable: boolean) {
	const elements: SomeButtonGraphicsElement[] = [
		SomeButtonGraphicsElementSchema.parse({ type: 'canvas', id: 'canvas' }),
		SomeButtonGraphicsElementSchema.parse({ type: 'text', id: 'text1', text: { isExpression: false, value: 'CAM 1' } }),
		SomeButtonGraphicsElementSchema.parse({
			type: 'composite',
			id: 'meter1',
			connectionId: CONNECTION_ID,
			elementId: 'meter',
			'opt:level': { isExpression: false, value: 10 },
		}),
	]
	const down: SomeEntityModel[] = [makeAction('action1', 1)]
	/** The action sets of step 0. A test can add more */
	const sets: ActionSetsModel = {
		down: { type: 'press', controlEvents: true, actions: down },
		up: { type: 'release', controlEvents: true, actions: [] },
		rotate_left: undefined,
		rotate_right: undefined,
	}
	const getList = (listId: SomeSocketEntityLocation): SomeEntityModel[] | undefined => {
		if (typeof listId !== 'object' || !('setId' in listId) || listId.stepId !== '0') return undefined
		return sets[listId.setId]?.actions
	}
	const findIn = (list: SomeEntityModel[], id: string): SomeEntityModel | undefined => {
		for (const entity of list) {
			if (entity.id === id) return entity
			for (const children of Object.values(entity.children ?? {})) {
				const found = findIn(children ?? [], id)
				if (found) return found
			}
		}
		return undefined
	}
	const findAction = (listId: SomeSocketEntityLocation, id: string) => findIn(getList(listId) ?? [], id)
	const asInstance = (model: SomeEntityModel) =>
		({
			id: model.id,
			type: model.type,
			connectionId: model.connectionId,
			definitionId: model.definitionId,
			asEntityModel: () => model,
		}) as unknown as ControlEntityInstance

	const entities = {
		isEditable: editable,
		hasEntityList: (listId: SomeSocketEntityLocation) => !!getList(listId),
		findEntityInList: (listId: SomeSocketEntityLocation, id: string) => {
			const action = findAction(listId, id)
			return action ? asInstance(action) : undefined
		},
		getAllEntitiesInList: (listId: SomeSocketEntityLocation) => (getList(listId) ?? []).map(asInstance),
		entityInsert: vi.fn(
			(
				listId: SomeSocketEntityLocation,
				owner: EntityOwner | null,
				position: EntityInsertPosition,
				model: SomeEntityModel
			) => {
				let list = getList(listId)
				if (list && owner) {
					const parent = findAction(listId, owner.parentId)
					if (!parent) throw new UserError('not_found', 'No parent')
					parent.children = { ...parent.children }
					list = parent.children[owner.childGroup] ??= []
				}
				if (!list) return false
				let index = list.length
				if (position) {
					const id = 'afterId' in position ? position.afterId : position.beforeId
					index = list.findIndex((entity) => entity.id === id)
					if (index === -1) throw new UserError('not_found', `"${id}" is not in this group`)
					if ('afterId' in position) index++
				}
				list.splice(index, 0, model)
				return true
			}
		),
		entitySetOption: vi.fn((listId: SomeSocketEntityLocation, id: string, key: string, value: any) => {
			const action = findAction(listId, id)
			if (!action) return false
			action.options[key] = value
			return true
		}),
		entityEnabled: vi.fn((listId: SomeSocketEntityLocation, id: string, enabled: boolean) => {
			const action = findAction(listId, id)
			if (!action) return false
			action.disabled = !enabled
			return true
		}),
		entitySetInverted: vi.fn((listId: SomeSocketEntityLocation, id: string, isInverted: ExpressionOrValue<boolean>) => {
			const entity = findAction(listId, id)
			if (entity?.type !== EntityModelType.Feedback) return false
			entity.isInverted = isInverted
			return true
		}),
		entityHeadline: vi.fn((listId: SomeSocketEntityLocation, id: string, headline: string) => {
			const action = findAction(listId, id)
			if (!action) return false
			action.headline = headline
			return true
		}),
		entitySetRawStoreResult: vi.fn(
			(listId: SomeSocketEntityLocation, id: string, target: RawStoreResult | undefined) => {
				const action = findAction(listId, id)
				if (action?.type !== EntityModelType.Action) return false
				action.storeResult = target
				return true
			}
		),
		entitySetRawOutputTarget: vi.fn(
			(listId: SomeSocketEntityLocation, id: string, outputId: string, target: RawStoreResult | null) => {
				const action = findAction(listId, id)
				if (action?.type !== EntityModelType.Action) return false
				action.outputTargets = { ...action.outputTargets }
				if (target) action.outputTargets[outputId] = target
				else delete action.outputTargets[outputId]
				return true
			}
		),
		entityReplaceAll: vi.fn((listId: SomeSocketEntityLocation, models: SomeEntityModel[]) => {
			const list = getList(listId)
			if (!list) return false
			list.splice(0, list.length, ...models)
			return true
		}),
		entityRemove: vi.fn((listId: SomeSocketEntityLocation, id: string) => {
			const list = getList(listId)
			const index = list?.findIndex((a) => a.id === id) ?? -1
			if (!list || index === -1) return false
			list.splice(index, 1)
			return true
		}),
	}

	const control = {
		controlId: CONTROL_ID,
		type: 'button-layered',
		supportsLayeredStyle: true,
		supportsEntities: true,
		entities,
		supportsActionSets: true,
		actionSets: {
			isEditable: editable,
			asNormalButtonSteps: () => ({ '0': { action_sets: sets, options: {} } }),
		},
		supportsOptions: true,
		// "Allow style changes" is only for the legacy APIs, so the REST API ignores it
		options: {
			stepProgression: 'auto',
			stepExpression: '',
			rotaryActions: false,
			canModifyStyleInApis: false,
			notes: '',
		},
		layeredStyleGetElements: () => elements,
		elementTree: {
			getElementById: (id: string) => elements.find((e) => e.id === id),
			updateOptions: vi.fn((id: string, values: Record<string, unknown>) => {
				const element = elements.find((e) => e.id === id)
				if (!element) return false
				Object.assign(element, values)
				return true
			}),
		},
	}

	return {
		control: control as unknown as SomeControl,
		updateStyleOptions: control.elementTree.updateOptions,
		entities,
		down,
		sets,
		elements,
	}
}

type TestService = {
	app: express.Express
	controls: Map<string, SomeControl>
	button: ReturnType<typeof createFakeButton>
	pageStore: DeepMockProxy<IPageStore>
	definitions: InstanceDefinitions
	createButtonControl: ReturnType<typeof vi.fn>
	deleteControl: ReturnType<typeof vi.fn>
}

function createService(editable: boolean): TestService {
	const button = createFakeButton(editable)
	const controls = new Map<string, SomeControl>([[CONTROL_ID, button.control]])
	const pageStore = mockDeep<IPageStore>(mockOptions)
	const definitions = new InstanceDefinitions({
		getConfigOfTypeForId: () => undefined,
	} as unknown as InstanceConfigStore)

	pageStore.getLocationOfControlId.mockReturnValue({ pageNumber: 1, row: 0, column: 1 })
	pageStore.getPageId.mockReturnValue(PAGE_ID)
	pageStore.getPageNumber.mockImplementation((id) => (id === PAGE_ID ? 1 : null))
	pageStore.getPageIds.mockReturnValue([PAGE_ID])
	pageStore.getPageName.mockReturnValue('Main')
	pageStore.getPageInfo.mockReturnValue({ id: PAGE_ID, name: 'Main', controls: { 0: { 1: CONTROL_ID } } })
	// Where buttons are placed, by "row/column" on page 1. Like the real store, an empty location on a page is undefined
	const placed = new Map<string, string>([['0/1', CONTROL_ID]])
	pageStore.getControlIdAt.mockImplementation((location) =>
		location.pageNumber === 1 ? (placed.get(`${location.row}/${location.column}`) as any) : null
	)

	let createdButtons = 0
	const createButtonControl = vi.fn((location: ControlLocation, type: string) => {
		createdButtons++
		const controlId = CreateBankControlId(`new-button-${createdButtons}`)
		controls.set(controlId, { controlId, type, supportsLayeredStyle: false, toJSON: () => ({ type }) } as any)
		placed.set(`${location.row}/${location.column}`, controlId)
		return controlId
	})
	const deleteControl = vi.fn((controlId: string) => {
		controls.delete(controlId)
		for (const [key, id] of placed) if (id === controlId) placed.delete(key)
	})
	controls.set(TRIGGER_ID, { controlId: TRIGGER_ID, type: 'trigger' } as any)

	definitions.setActionDefinitions(CONNECTION_ID, {
		program: programDefinition,
		wait: waitDefinition,
		fetch: fetchDefinition,
	})
	definitions.setFeedbackDefinitions(CONNECTION_ID, { on_program: conditionDefinition })
	definitions.setActionDefinitions('internal', { logic_if: ifDefinition })
	definitions.setFeedbackDefinitions('internal', { variable_check: internalConditionDefinition })
	vi.spyOn(definitions, 'getEntityDefinition')
	vi.spyOn(definitions, 'getCompositeElementDefinition').mockImplementation((connectionId, elementId) =>
		connectionId === CONNECTION_ID && elementId === 'meter' ? meterDefinition : undefined
	)
	// The real one, with ids which can be checked
	const createEntityItem = definitions.createEntityItem.bind(definitions)
	let created = 0
	vi.spyOn(definitions, 'createEntityItem').mockImplementation((...args) => {
		const entity = createEntityItem(...args)
		if (entity) {
			created++
			entity.id = created === 1 ? 'new-action' : `new-action-${created}`
		}
		return entity
	})

	const restApiRouter = createRestApiRouter(
		createTestRestApiResources({
			controls: {
				createRestApiRouter: (logger) =>
					createButtonsRestApiRouter({
						logger,
						controls,
						controlsController: { createButtonControl, deleteControl, pressControl: vi.fn(), rotateControl: vi.fn() },
						pageStore,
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
	app.use(express.json())
	app.use(REST_API_BASE_PATH, restApiRouter)

	return { app, controls, button, pageStore, definitions, createButtonControl, deleteControl }
}

describe('REST API buttons', () => {
	test('gets a button with its style and actions', async () => {
		const { app } = createService(true)
		const res = await supertest(app).get(`${BUTTONS_PATH}/${CONTROL_ID}`).set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		const button = res.body.data
		expect(button.id).toBe(CONTROL_ID)
		expect(button.type).toBe('button')
		expect(button.location).toEqual({ pageId: PAGE_ID, row: 0, column: 1 })
		expect(button.style.elements.map((e: any) => e.id)).toEqual(['canvas', 'text1', 'meter1'])
		expect(button.style.elements[1].options.text).toEqual({ isExpression: false, value: 'CAM 1' })
		expect(button.style.elements[1].options.pinnedProperties).toBeUndefined()
		expect(button.style.elements[1]).toMatchObject({ connectionId: null, elementId: null })
		expect(button.style.elements[2]).toMatchObject({
			type: 'composite',
			connectionId: CONNECTION_ID,
			elementId: 'meter',
		})
		expect(button.style.elements[2].options.connectionId).toBeUndefined()
		expect(button.steps).toEqual([
			{
				id: '0',
				name: null,
				actionSets: [
					{
						id: 'down',
						runWhileHeld: null,
						controlEvents: true,
						actions: [
							{
								id: 'action1',
								type: 'action',
								connectionId: CONNECTION_ID,
								definitionId: 'program',
								enabled: true,
								headline: null,
								options: { input: { isExpression: false, value: 1 } },
								storeResult: null,
								outputTargets: null,
								children: null,
							},
						],
					},
					{ id: 'up', runWhileHeld: null, controlEvents: true, actions: [] },
				],
			},
		])
	})

	test('reads an option stored without a value', async () => {
		const { app, button } = createService(true)
		// An option cleared in the web UI is stored as just { isExpression: false }
		button.down[0].options.input = { isExpression: false } as any
		const res = await supertest(app).get(`${BUTTONS_PATH}/${CONTROL_ID}`).set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		expect(res.body.data.steps[0].actionSets[0].actions[0].options.input).toEqual({ isExpression: false })
	})

	test('unknown button is 404', async () => {
		const { app } = createService(true)
		const res = await supertest(app).get(`${BUTTONS_PATH}/bank:nope`).set('Authorization', `Bearer ${tokens.read}`)
		expect(res.status).toBe(404)
	})

	test('a linked preset shows neither its style nor its steps', async () => {
		const { app } = createService(false)
		const res = await supertest(app).get(`${BUTTONS_PATH}/${CONTROL_ID}`).set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		expect(res.body.data).toMatchObject({ id: CONTROL_ID, style: null, steps: null })
	})

	describe('style elements', () => {
		test('sets the text of a text element', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 'CAM 2' } } })

			expect(res.status).toBe(200)
			expect(res.body.data.options.text).toEqual({ isExpression: false, value: 'CAM 2' })
			expect(button.updateStyleOptions).toHaveBeenCalledWith('text1', {
				text: { isExpression: false, value: 'CAM 2' },
			})
		})

		test('accepts an expression', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: true, value: '$(internal:time_hms)' } } })

			expect(res.status).toBe(200)
		})

		test('refuses a value of the wrong type', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 42 } } })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ 'options.text': 'Invalid value for "text": expected "42"' })
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('refuses unknown and structural properties', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					options: {
						nope: { isExpression: false, value: 1 },
						type: { isExpression: false, value: 'box' },
					},
				})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual(['options.nope', 'options.type'])
		})

		test('unknown element is 404', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/nope`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 'X' } } })

			expect(res.status).toBe(404)
		})

		test('ignores "Allow style changes", which is only for the legacy APIs', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 'X' } } })

			expect(res.status).toBe(200)
			expect(button.updateStyleOptions).toHaveBeenCalled()
		})

		test('checks a value against the field of the property', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { opacity: { isExpression: false, value: 150 } } })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['options.opacity'])
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('refuses a property value its field does not allow', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { halign: { isExpression: false, value: 'sideways' } } })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ 'options.halign': 'Value must be one of left, center, right' })
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('refuses a style expression that does not parse', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: true, value: '(' } } })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ 'options.text': 'Option "text" is not a valid expression' })
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('changes an option of a composite element', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/meter1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { 'opt:level': { isExpression: false, value: 50 }, x: { isExpression: false, value: 10 } } })

			expect(res.status).toBe(200)
			expect(button.updateStyleOptions).toHaveBeenCalledWith('meter1', {
				'opt:level': { isExpression: false, value: 50 },
				x: { isExpression: false, value: 10 },
			})
		})

		test('checks composite options against the composite definition', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/meter1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					options: {
						'opt:level': { isExpression: false, value: 500 },
						'opt:nope': { isExpression: false, value: 1 },
						nope: { isExpression: false, value: 1 },
					},
				})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual([
				'options.nope',
				'options.opt:level',
				'options.opt:nope',
			])
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('a composite whose definition is not loaded is 409', async () => {
			const { app, button, definitions } = createService(true)
			vi.mocked(definitions.getCompositeElementDefinition).mockReturnValue(undefined)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/meter1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { 'opt:level': { isExpression: false, value: 50 } } })

			expect(res.status).toBe(409)
			expect(button.updateStyleOptions).not.toHaveBeenCalled()
		})

		test('a read-only button is 409', async () => {
			const { app } = createService(false)
			const res = await supertest(app)
				.patch(`${BUTTONS_PATH}/${CONTROL_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 'X' } } })

			expect(res.status).toBe(409)
		})
	})

	describe('actions', () => {
		test('adds an action with options', async () => {
			const { app, button, definitions } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'program',
					options: { input: { isExpression: false, value: 2 } },
				})

			expect(res.status).toBe(201)
			expect(res.headers.location).toBe(`${DOWN_PATH}/new-action`)
			expect(res.body.data).toMatchObject({
				id: 'new-action',
				definitionId: 'program',
				options: { input: { isExpression: false, value: 2 } },
			})
			expect(definitions.createEntityItem).toHaveBeenCalledWith(
				expect.objectContaining({ type: EntityModelType.Action, connectionId: CONNECTION_ID, definitionId: 'program' }),
				'bank',
				null
			)
			expect(button.entities.entityInsert).toHaveBeenCalledWith(
				{ stepId: '0', setId: 'down' },
				null,
				null,
				expect.objectContaining({ id: 'new-action' })
			)
			expect(button.down.map((a) => a.id)).toEqual(['action1', 'new-action'])
		})

		test('reports a bad field of an action against the action alone', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: 1, definitionId: 'program' })

			expect(res.status).toBe(400)
			expect(res.body.error.details).toEqual({
				_errors: [],
				connectionId: { _errors: ['Invalid input: expected string, received number'] },
			})
		})

		test('responds with the action as it was added', async () => {
			const { app, button } = createService(true)
			// Adding an internal action can fill in its child groups
			button.entities.entityInsert.mockImplementationOnce((_listId, _owner, _afterId, model) => {
				button.down.push({ ...model, children: { actions: [] } })
				return true
			})

			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(201)
			expect(res.body.data).toMatchObject({ id: 'new-action', children: { actions: [] } })
		})

		test('finds a held set whose duration is not a whole number', async () => {
			const { app, button } = createService(true)
			// The web UI can rename a held set to any number, which GET writes as it is
			button.sets[1500.5] = { type: 'duration', controlEvents: true, runWhileHeld: false, actions: [] }

			const res = await supertest(app)
				.post(`${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/1500.5/entities`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(201)
			expect(button.entities.entityInsert).toHaveBeenCalledWith(
				{ stepId: '0', setId: 1500.5 },
				null,
				null,
				expect.objectContaining({ id: 'new-action' })
			)
		})

		test('refuses an action set id which is not how a duration is written', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(`${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/1e3/entities`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(404)
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('refuses an unknown action', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'nope' })

			expect(res.status).toBe(422)
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('refuses invalid option values without adding anything', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'program',
					options: {
						input: { isExpression: false, value: 99 },
						note: { isExpression: false, value: 'x' },
						nope: { isExpression: false, value: 1 },
					},
				})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual(['options.input', 'options.nope', 'options.note'])
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('names the rotation sets in the style of the API, and a held set by its duration', async () => {
			const { app, button } = createService(true)
			button.sets.rotate_left = { type: 'rotate', actions: [] }
			button.sets.rotate_right = { type: 'rotate', actions: [] }
			button.sets[1500] = { type: 'duration', controlEvents: true, runWhileHeld: false, actions: [] }

			const get = await supertest(app)
				.get(`${BUTTONS_PATH}/${CONTROL_ID}`)
				.set('Authorization', `Bearer ${tokens.read}`)
			expect(get.status).toBe(200)
			expect(get.body.data.steps[0].actionSets.map((set: any) => set.id)).toEqual([
				'down',
				'up',
				'rotate-left',
				'rotate-right',
				'1500',
			])

			const added = await supertest(app)
				.post(`${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/rotate-right/entities`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })
			expect(added.status).toBe(201)
			expect(button.entities.entityInsert).toHaveBeenCalledWith(
				{ stepId: '0', setId: 'rotate_right' },
				null,
				null,
				expect.objectContaining({ id: 'new-action' })
			)

			// Not by the internal name
			const internal = await supertest(app)
				.post(`${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/rotate_right/entities`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })
			expect(internal.status).toBe(404)
		})

		test('unknown action set is 404', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.post(`${BUTTONS_PATH}/${CONTROL_ID}/steps/0/action-sets/rotate_left/entities`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(404)
		})

		test('updates options, enabled and headline', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { input: { isExpression: false, value: 2 } }, enabled: false, headline: 'Wide' })

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject({
				id: 'action1',
				enabled: false,
				headline: 'Wide',
				options: { input: { isExpression: false, value: 2 } },
			})
			expect(button.entities.entitySetOption).toHaveBeenCalledWith({ stepId: '0', setId: 'down' }, 'action1', 'input', {
				isExpression: false,
				value: 2,
			})
		})

		test('an invalid option changes nothing', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { input: { isExpression: false, value: 99 } }, enabled: false })

			expect(res.status).toBe(422)
			expect(button.entities.entitySetOption).not.toHaveBeenCalled()
			expect(button.entities.entityEnabled).not.toHaveBeenCalled()
		})

		test('refuses a value that would be coerced to another type', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { wide: { isExpression: false, value: 'yes' } } })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ 'options.wide': 'Invalid value for "wide": expected true' })
			expect(button.entities.entitySetOption).not.toHaveBeenCalled()
		})

		test('accepts an expression for an option', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { wide: { isExpression: true, value: '$(internal:time_s) > 30' } } })

			expect(res.status).toBe(200)
		})

		test('an empty update is refused', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({})

			expect(res.status).toBe(400)
		})

		test('adds an action that is disabled and has a headline', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app).post(DOWN_PATH).set('Authorization', `Bearer ${tokens.write}`).send({
				type: 'action',
				connectionId: CONNECTION_ID,
				definitionId: 'program',
				enabled: false,
				headline: 'Wide',
			})

			expect(res.status).toBe(201)
			expect(res.body.data).toMatchObject({ enabled: false, headline: 'Wide' })
			expect(button.down[1]).toMatchObject({ disabled: true, headline: 'Wide' })
		})

		test('replaces every action of a set in one change', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.put(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					entities: [
						{
							type: 'action',
							connectionId: CONNECTION_ID,
							definitionId: 'program',
							options: { input: { isExpression: false, value: 2 } },
						},
						{
							type: 'action',
							connectionId: CONNECTION_ID,
							definitionId: 'program',
							enabled: false,
							headline: 'Second',
						},
					],
				})

			expect(res.status).toBe(200)
			expect(button.entities.entityReplaceAll).toHaveBeenCalledTimes(1)
			expect(button.entities.entityReplaceAll).toHaveBeenCalledWith({ stepId: '0', setId: 'down' }, expect.any(Array))
			expect(button.entities.entityRemove).not.toHaveBeenCalled()
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
			expect(res.body.data).toEqual([
				{
					id: 'new-action',
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'program',
					enabled: true,
					headline: null,
					options: {
						input: { isExpression: false, value: 2 },
						wide: { isExpression: false, value: false },
						level: { isExpression: false, value: 0 },
					},
					storeResult: null,
					outputTargets: null,
					children: null,
				},
				{
					id: 'new-action-2',
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'program',
					enabled: false,
					headline: 'Second',
					options: {
						input: { isExpression: false, value: 1 },
						wide: { isExpression: false, value: false },
						level: { isExpression: false, value: 0 },
					},
					storeResult: null,
					outputTargets: null,
					children: null,
				},
			])
			expect(button.down.map((a) => a.id)).toEqual(['new-action', 'new-action-2'])
		})

		test('one invalid action in a replace changes nothing', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.put(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					entities: [
						{ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' },
						{
							type: 'action',
							connectionId: CONNECTION_ID,
							definitionId: 'program',
							options: { input: { isExpression: false, value: 99 } },
						},
						{ type: 'action', connectionId: CONNECTION_ID, definitionId: 'nope' },
					],
				})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual([
				'entities.1.options.input',
				'entities.2.definitionId',
			])
			expect(button.entities.entityReplaceAll).not.toHaveBeenCalled()
			expect(button.down.map((a) => a.id)).toEqual(['action1'])
		})

		test('replacing with an empty list removes every action', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.put(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ entities: [] })

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual([])
			expect(button.down).toEqual([])
		})

		test('replacing on a read-only button is 409', async () => {
			const { app, button } = createService(false)
			const res = await supertest(app)
				.put(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ entities: [] })

			expect(res.status).toBe(409)
			expect(button.entities.entityReplaceAll).not.toHaveBeenCalled()
		})

		test('reads a condition inside an action as a feedback', async () => {
			const { app, button } = createService(true)
			addCondition(button.down[0])
			const res = await supertest(app)
				.get(`${BUTTONS_PATH}/${CONTROL_ID}`)
				.set('Authorization', `Bearer ${tokens.read}`)

			expect(res.status).toBe(200)
			const action = res.body.data.steps[0].actionSets[0].actions[0]
			expect(action.type).toBe('action')
			expect(action.children.condition[0]).toMatchObject({ id: 'cond1', type: 'feedback', definitionId: 'on_program' })
		})

		test('changes an option of a condition, checked against its feedback definition', async () => {
			const { app, button, definitions } = createService(true)
			addCondition(button.down[0])
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/cond1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { input: { isExpression: false, value: 3 } } })

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject({ id: 'cond1', type: 'feedback', options: { input: { value: 3 } } })
			expect(definitions.getEntityDefinition).toHaveBeenCalledWith(
				EntityModelType.Feedback,
				CONNECTION_ID,
				'on_program'
			)
			expect(button.entities.entitySetOption).toHaveBeenCalledWith({ stepId: '0', setId: 'down' }, 'cond1', 'input', {
				isExpression: false,
				value: 3,
			})
		})

		test('refuses an invalid option of a condition', async () => {
			const { app, button } = createService(true)
			addCondition(button.down[0])
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/cond1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { input: { isExpression: false, value: 99 } } })

			expect(res.status).toBe(422)
			expect(button.entities.entitySetOption).not.toHaveBeenCalled()
		})

		test('refuses an expression that does not parse', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { wide: { isExpression: true, value: '(' } } })

			expect(res.status).toBe(422)
			expect(res.body.error.details).toEqual({ 'options.wide': 'Option "wide" is not a valid expression' })
			expect(button.entities.entitySetOption).not.toHaveBeenCalled()
		})

		test('parses an expression field even when it allows invalid values', async () => {
			const { app, button } = createService(true)
			const bad = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'wait',
					options: { time: { isExpression: false, value: '(' } },
				})

			expect(bad.status).toBe(422)
			expect(bad.body.error.details).toEqual({ 'options.time': 'Option "time" is not a valid expression' })
			expect(button.entities.entityInsert).not.toHaveBeenCalled()

			const good = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					type: 'action',
					connectionId: CONNECTION_ID,
					definitionId: 'wait',
					options: { time: { isExpression: false, value: '$(internal:time_s) * 1000' } },
				})
			expect(good.status).toBe(201)
		})

		describe('where results are written', () => {
			const target = {
				type: 'custom-variable',
				variableName: { isExpression: false, value: 'result' },
				createIfNotExists: true,
			}
			const outputTarget = {
				type: 'custom-variable',
				variableName: { isExpression: false, value: 'status' },
				createIfNotExists: false,
			}

			test('adds an action which writes its result and outputs', async () => {
				const { app, button } = createService(true)
				const res = await supertest(app)
					.post(DOWN_PATH)
					.set('Authorization', `Bearer ${tokens.write}`)
					.send({
						type: 'action',
						connectionId: CONNECTION_ID,
						definitionId: 'fetch',
						storeResult: target,
						outputTargets: { status: outputTarget },
					})

				expect(res.status).toBe(201)
				expect(res.body.data).toMatchObject({ storeResult: target, outputTargets: { status: outputTarget } })
				expect(button.down[1]).toMatchObject({ storeResult: target, outputTargets: { status: outputTarget } })
			})

			test('refuses a result or output the action does not have', async () => {
				const { app, button } = createService(true)
				const res = await supertest(app)
					.post(DOWN_PATH)
					.set('Authorization', `Bearer ${tokens.write}`)
					.send({
						type: 'action',
						connectionId: CONNECTION_ID,
						definitionId: 'program',
						storeResult: target,
						outputTargets: { status: outputTarget },
					})

				expect(res.status).toBe(422)
				expect(Object.keys(res.body.error.details).sort()).toEqual(['outputTargets.status', 'storeResult'])
				expect(button.entities.entityInsert).not.toHaveBeenCalled()
			})

			test('refuses a target expression that does not parse', async () => {
				const { app, button } = createService(true)
				button.down[0].definitionId = 'fetch'
				const res = await supertest(app)
					.patch(`${DOWN_PATH}/action1`)
					.set('Authorization', `Bearer ${tokens.write}`)
					.send({ storeResult: { ...target, variableName: { isExpression: true, value: '(' } } })

				expect(res.status).toBe(422)
				expect(Object.keys(res.body.error.details)).toEqual(['storeResult.variableName'])
				expect(button.entities.entitySetRawStoreResult).not.toHaveBeenCalled()
			})

			test('changes and clears where the result and outputs are written', async () => {
				const { app, button } = createService(true)
				button.down[0].definitionId = 'fetch'
				const set = await supertest(app)
					.patch(`${DOWN_PATH}/action1`)
					.set('Authorization', `Bearer ${tokens.write}`)
					.send({ storeResult: target, outputTargets: { status: outputTarget } })

				expect(set.status).toBe(200)
				expect(set.body.data).toMatchObject({ storeResult: target, outputTargets: { status: outputTarget } })

				const cleared = await supertest(app)
					.patch(`${DOWN_PATH}/action1`)
					.set('Authorization', `Bearer ${tokens.write}`)
					.send({ storeResult: null, outputTargets: { status: null } })

				expect(cleared.status).toBe(200)
				expect(cleared.body.data).toMatchObject({ storeResult: null, outputTargets: null })
				expect(button.entities.entitySetRawStoreResult).toHaveBeenLastCalledWith(
					{ stepId: '0', setId: 'down' },
					'action1',
					undefined
				)
				expect(button.entities.entitySetRawOutputTarget).toHaveBeenLastCalledWith(
					{ stepId: '0', setId: 'down' },
					'action1',
					'status',
					null
				)
			})
		})

		test('removes an action', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app).delete(`${DOWN_PATH}/action1`).set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(204)
			expect(button.down).toEqual([])
		})

		test('removing an unknown action is 404', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app).delete(`${DOWN_PATH}/nope`).set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(404)
			expect(button.entities.entityRemove).not.toHaveBeenCalled()
		})

		test('a read-only button is 409', async () => {
			const { app } = createService(false)
			const res = await supertest(app).delete(`${DOWN_PATH}/action1`).set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(409)
		})
	})

	describe('placing and nesting', () => {
		const ifAction = {
			type: 'action',
			connectionId: 'internal',
			definitionId: 'logic_if',
			children: {
				condition: [{ type: 'feedback', connectionId: 'internal', definitionId: 'variable_check' }],
				actions: [{ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' }],
			},
		}

		test('needs the type of entity', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(400)
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('adds an action with its children', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app).post(DOWN_PATH).set('Authorization', `Bearer ${tokens.write}`).send(ifAction)

			expect(res.status).toBe(201)
			expect(res.body.data.children).toMatchObject({
				condition: [{ type: 'feedback', definitionId: 'variable_check' }],
				actions: [{ type: 'action', definitionId: 'program', options: { input: { value: 1 } } }],
			})
			expect(button.down[1].children?.actions?.[0].id).toEqual(expect.any(String))
		})

		test('checks every child against its group and definition', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({
					...ifAction,
					children: {
						condition: [
							{ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' },
							{ type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'nope' },
						],
						actions: [
							{
								type: 'action',
								connectionId: CONNECTION_ID,
								definitionId: 'program',
								options: { input: { isExpression: false, value: 99 } },
							},
						],
						nope: [],
					},
				})

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details).sort()).toEqual([
				'children.actions.0.options.input',
				'children.condition.0.type',
				'children.condition.1.definitionId',
				'children.nope',
			])
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('refuses more children than a group takes', async () => {
			const { app } = createService(true)
			const action = { type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' }
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ ...ifAction, children: { actions: [action, action, action] } })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['children.actions'])
		})

		test('refuses children for an entity which has no groups', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.post(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program', children: { actions: [] } })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['children.actions'])
		})

		test('adds an entity to a group of another, after one of its children', async () => {
			const { app, button } = createService(true)
			addCondition(button.down[0])
			const res = await supertest(app)
				.post(`${DOWN_PATH}?parentId=action1&childGroup=condition&afterId=cond1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'on_program' })

			expect(res.status).toBe(201)
			expect(button.entities.entityInsert).toHaveBeenCalledWith(
				{ stepId: '0', setId: 'down' },
				{ parentId: 'action1', childGroup: 'condition' },
				{ afterId: 'cond1' },
				expect.objectContaining({ id: 'new-action', type: EntityModelType.Feedback })
			)
			expect(button.down[0].children?.condition?.map((entity) => entity.id)).toEqual(['cond1', 'new-action'])
		})

		test('adds an action after another', async () => {
			const { app, button } = createService(true)
			button.down.push(makeAction('action2', 2))
			const res = await supertest(app)
				.post(`${DOWN_PATH}?afterId=action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(201)
			expect(button.down.map((entity) => entity.id)).toEqual(['action1', 'new-action', 'action2'])
		})

		test('adds an action at the start', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(`${DOWN_PATH}?beforeId=action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(201)
			expect(button.down.map((entity) => entity.id)).toEqual(['new-action', 'action1'])
		})

		test('only one of after and before can be given', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(`${DOWN_PATH}?afterId=action1&beforeId=action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(400)
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('an entity to add after which is not in the group is 404', async () => {
			const { app } = createService(true)
			const res = await supertest(app)
				.post(`${DOWN_PATH}?afterId=nope`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(404)
		})

		test('a parent needs a group', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.post(`${DOWN_PATH}?parentId=action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ type: 'action', connectionId: CONNECTION_ID, definitionId: 'program' })

			expect(res.status).toBe(400)
			expect(button.entities.entityInsert).not.toHaveBeenCalled()
		})

		test('only actions replace the actions of a set', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.put(DOWN_PATH)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ entities: [{ type: 'feedback', connectionId: CONNECTION_ID, definitionId: 'on_program' }] })

			expect(res.status).toBe(400)
			expect(button.entities.entityReplaceAll).not.toHaveBeenCalled()
		})

		test('inverts a condition', async () => {
			const { app, button } = createService(true)
			addCondition(button.down[0])
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/cond1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ isInverted: { isExpression: false, value: true } })

			expect(res.status).toBe(200)
			expect(res.body.data.isInverted).toEqual({ isExpression: false, value: true })
		})

		test('only a feedback can be inverted', async () => {
			const { app, button } = createService(true)
			const res = await supertest(app)
				.patch(`${DOWN_PATH}/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ isInverted: { isExpression: false, value: true } })

			expect(res.status).toBe(422)
			expect(Object.keys(res.body.error.details)).toEqual(['isInverted'])
			expect(button.entities.entitySetInverted).not.toHaveBeenCalled()
		})
	})

	describe('creating and deleting', () => {
		const create = (app: express.Express, body: unknown, query = '') =>
			supertest(app)
				.post(`${BUTTONS_PATH}${query}`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send(body as any)

		test('creates a button at an empty location', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 2, column: 3 }, type: 'button' })

			expect(res.status).toBe(201)
			expect(createButtonControl).toHaveBeenCalledWith({ pageNumber: 1, row: 2, column: 3 }, 'button-layered')
			const controlId = createButtonControl.mock.results[0].value
			expect(res.headers.location).toBe(`${BUTTONS_PATH}/${controlId}`)
			expect(res.body.data).toMatchObject({ id: controlId, type: 'button' })
			expect(res.body.meta).toEqual({ replacedControlId: null })
		})

		test('creates the page buttons by their API names', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 2, column: 3 }, type: 'page-number' })

			expect(res.status).toBe(201)
			expect(createButtonControl).toHaveBeenCalledWith({ pageNumber: 1, row: 2, column: 3 }, 'pagenum')
			expect(res.body.data.type).toBe('page-number')
		})

		test('refuses an occupied location', async () => {
			const { app, createButtonControl, deleteControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 0, column: 1 }, type: 'button' })

			expect(res.status).toBe(409)
			expect(res.body.error.details).toEqual({ controlId: CONTROL_ID })
			expect(createButtonControl).not.toHaveBeenCalled()
			expect(deleteControl).not.toHaveBeenCalled()
		})

		test('replaces an occupied location when asked', async () => {
			const { app, createButtonControl, deleteControl } = createService(true)
			const res = await create(
				app,
				{ location: { pageId: PAGE_ID, row: 0, column: 1 }, type: 'button' },
				'?replace=true'
			)

			expect(res.status).toBe(201)
			expect(deleteControl).toHaveBeenCalledWith(CONTROL_ID)
			expect(createButtonControl).toHaveBeenCalled()
			expect(res.body.meta).toEqual({ replacedControlId: CONTROL_ID })
		})

		test('refuses an unknown page', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: 'nope', row: 0, column: 0 }, type: 'button' })

			expect(res.status).toBe(422)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('refuses a location outside the grid', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 9, column: 9 }, type: 'button' })

			expect(res.status).toBe(422)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('refuses a type that can not be created', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 2, column: 3 }, type: 'button-layered' })

			expect(res.status).toBe(400)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('needs the type of button', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await create(app, { location: { pageId: PAGE_ID, row: 2, column: 3 } })

			expect(res.status).toBe(400)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('needs a location', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await supertest(app).post(BUTTONS_PATH).set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(400)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('creating needs the write scope', async () => {
			const { app, createButtonControl } = createService(true)
			const res = await supertest(app)
				.post(BUTTONS_PATH)
				.set('Authorization', `Bearer ${tokens.read}`)
				.send({ location: { pageId: PAGE_ID, row: 2, column: 3 }, type: 'button' })

			expect(res.status).toBe(403)
			expect(createButtonControl).not.toHaveBeenCalled()
		})

		test('deletes a button', async () => {
			const { app, deleteControl } = createService(true)
			const res = await supertest(app)
				.delete(`${BUTTONS_PATH}/${CONTROL_ID}`)
				.set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(204)
			expect(deleteControl).toHaveBeenCalledWith(CONTROL_ID)
		})

		test('deleting an unknown button is 404', async () => {
			const { app, deleteControl } = createService(true)
			const res = await supertest(app)
				.delete(`${BUTTONS_PATH}/bank:nope`)
				.set('Authorization', `Bearer ${tokens.write}`)

			expect(res.status).toBe(404)
			expect(deleteControl).not.toHaveBeenCalled()
		})
	})

	describe('other kinds of control', () => {
		test('a trigger is not a button', async () => {
			const { app, deleteControl } = createService(true)

			const get = await supertest(app)
				.get(`${BUTTONS_PATH}/${TRIGGER_ID}`)
				.set('Authorization', `Bearer ${tokens.read}`)
			expect(get.status).toBe(404)

			const remove = await supertest(app)
				.delete(`${BUTTONS_PATH}/${TRIGGER_ID}`)
				.set('Authorization', `Bearer ${tokens.write}`)
			expect(remove.status).toBe(404)
			expect(deleteControl).not.toHaveBeenCalled()

			const style = await supertest(app)
				.patch(`${BUTTONS_PATH}/${TRIGGER_ID}/style/elements/text1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ options: { text: { isExpression: false, value: 'x' } } })
			expect(style.status).toBe(404)

			const patch = await supertest(app)
				.patch(`${BUTTONS_PATH}/${TRIGGER_ID}/steps/0/action-sets/down/entities/action1`)
				.set('Authorization', `Bearer ${tokens.write}`)
				.send({ enabled: false })
			expect(patch.status).toBe(404)
		})
	})

	test('a step id that is a property of every object is not a step', async () => {
		const { app, button } = createService(true)
		const res = await supertest(app)
			.patch(`${BUTTONS_PATH}/${CONTROL_ID}/steps/toString/action-sets/down/entities/action1`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ enabled: false })

		expect(res.status).toBe(404)
		expect(button.entities.entityEnabled).not.toHaveBeenCalled()
	})

	test('a fixed value is checked even when its option allows invalid values', async () => {
		const { app, button } = createService(true)
		const bad = await supertest(app)
			.patch(`${DOWN_PATH}/action1`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ options: { level: { isExpression: false, value: { bad: 1 } } } })

		expect(bad.status).toBe(422)
		expect(button.entities.entitySetOption).not.toHaveBeenCalled()

		const expression = await supertest(app)
			.patch(`${DOWN_PATH}/action1`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ options: { level: { isExpression: true, value: '$(internal:time_s)' } } })

		expect(expression.status).toBe(200)
	})
})
