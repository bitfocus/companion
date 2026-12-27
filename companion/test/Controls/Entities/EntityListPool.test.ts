import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import type { ButtonModelBase, NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import type { ClientEntityDefinition } from '@companion-app/shared/Model/EntityDefinitionModel.js'
import { EntityModelType, FeedbackEntitySubType } from '@companion-app/shared/Model/EntityModel.js'
import type { ControlEntityListChangeProps } from '../../../lib/Controls/Entities/EntityListPoolBase.js'
import {
	ControlEntityListPoolButton,
	EditableControlEntityListPoolButton,
} from '../../../lib/Controls/Entities/EntityListPoolButton.js'
import {
	actionModel,
	createPool,
	createPoolDeps,
	downSet,
	feedbackModel,
	feedbackValues,
} from './EntityListPoolTestHelpers.js'

/** A style override carrying the layered-drawing fields the pool reads. */
function styleOverride(overrides: Record<string, unknown> = {}) {
	return {
		overrideId: 'ov1',
		elementId: 'el1',
		elementProperty: 'color',
		override: { isExpression: false as const, value: 0xff0000 },
		...overrides,
	}
}

// The pool schedules debounced timers (e.g. for local-variable/special-expression processing) that
// would otherwise outlive the test and race vitest's worker teardown. Fake timers keep them inert.
beforeEach(() => vi.useFakeTimers())
afterEach(() => {
	vi.clearAllTimers()
	vi.useRealTimers()
})

describe('EntityListPool - construction', () => {
	test('construction', () => {
		const { pool, reportChange, sendRuntimeProps, variableValues } = createPool()

		expect(pool.getActiveStepIndex()).toBe(0)
		expect(pool.getStepIds()).toEqual(['0'])
		expect(pool.getAllEntities()).toHaveLength(0)
		expect(sendRuntimeProps).toHaveBeenCalledTimes(0)
		expect(variableValues.createVariablesAndExpressionParser).toHaveBeenCalledTimes(0)
		expect(reportChange).toHaveBeenCalledTimes(0)
	})

	test('starts with the down and up action sets on the first step', () => {
		const { pool } = createPool()

		const stepActions = pool.getStepActions('0')
		expect(stepActions).toBeDefined()
		expect([...(stepActions?.sets.keys() ?? [])]).toEqual(['down', 'up'])
	})
})

describe('EntityListPool - queries', () => {
	test('findEntityById searches across all lists', () => {
		const { pool } = createPool()

		const action = actionModel()
		const feedback = feedbackModel()
		pool.entityAdd(downSet(), null, action)
		pool.entityAdd('feedbacks', null, feedback)

		expect(pool.findEntityById(action.id)?.id).toBe(action.id)
		expect(pool.findEntityById(feedback.id)?.id).toBe(feedback.id)
		expect(pool.findEntityById('does-not-exist')).toBeUndefined()
	})

	test('getAllEntities returns entities from every list', () => {
		const { pool } = createPool()

		pool.entityAdd(downSet(), null, actionModel())
		pool.entityAdd({ stepId: '0', setId: 'up' }, null, actionModel())
		pool.entityAdd('feedbacks', null, feedbackModel())

		expect(pool.getAllEntities()).toHaveLength(3)
	})

	test('getAllEntitiesInList returns only the requested list', () => {
		const { pool } = createPool()

		pool.entityAdd(downSet(), null, actionModel())
		pool.entityAdd(downSet(), null, actionModel())
		pool.entityAdd('feedbacks', null, feedbackModel())

		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(2)
		expect(pool.getAllEntitiesInList('feedbacks')).toHaveLength(1)
	})

	test('getAllEntitiesInList for an unknown list is empty', () => {
		const { pool } = createPool()

		expect(pool.getAllEntitiesInList({ stepId: 'nope', setId: 'down' })).toEqual([])
	})

	test('getAllEntitiesInList recursive includes children', () => {
		const { pool } = createPool({
			getEntityDefinition: (entityType, connectionId, definitionId) => {
				if (connectionId === 'internal' && definitionId === 'with-children') {
					return {
						entityType,
						supportsChildGroups: [{ type: entityType, groupId: 'default', entityTypeLabel: 'x', label: 'x' }],
					} as any
				}
				return { entityType } as any
			},
		})

		const parent = actionModel({ connectionId: 'internal', definitionId: 'with-children' })
		pool.entityAdd(downSet(), null, parent)
		const child = actionModel()
		pool.entityAdd(downSet(), { parentId: parent.id, childGroup: 'default' }, child)

		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(1) // direct only
		expect(pool.getAllEntitiesInList(downSet(), true)).toHaveLength(2) // recursive
	})
})

describe('EntityListPool - connection management', () => {
	test('forgetConnection removes referencing entities and reports an invalidating change', () => {
		const { pool, reportChange } = createPool()

		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-to-forget' }))
		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-keep' }))
		reportChange.mockClear()

		pool.forgetConnection('conn-to-forget')

		expect(pool.getAllEntities()).toHaveLength(1)
		expect(reportChange).toHaveBeenCalledWith({
			redraw: true,
			invalidateAllElements: true,
		} satisfies ControlEntityListChangeProps)
	})

	test('forgetConnection for an unreferenced connection does not report a change', () => {
		const { pool, reportChange } = createPool()

		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-keep' }))
		reportChange.mockClear()

		pool.forgetConnection('conn-unknown')

		expect(pool.getAllEntities()).toHaveLength(1)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('verifyConnectionIds prunes entities for unknown connections', () => {
		const { pool, reportChange } = createPool()

		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-known' }))
		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-stale' }))
		reportChange.mockClear()

		pool.verifyConnectionIds(new Set(['conn-known', 'internal']))

		expect(pool.getAllEntities()).toHaveLength(1)
		expect(reportChange).toHaveBeenCalledWith({
			redraw: true,
			invalidateAllElements: true,
		} satisfies ControlEntityListChangeProps)
	})

	test('verifyConnectionIds with all connections known reports nothing', () => {
		const { pool, reportChange } = createPool()

		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-known' }))
		reportChange.mockClear()

		pool.verifyConnectionIds(new Set(['conn-known']))

		expect(reportChange).not.toHaveBeenCalled()
	})

	test('clearConnectionState drops feedback values and reports an invalidating change', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel({ styleOverrides: [styleOverride()] })
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: true }))
		expect(pool.getFeedbackStyleOverrides(undefined).size).toBe(1)
		reportChange.mockClear()

		pool.clearConnectionState('conn01')

		expect(pool.getFeedbackStyleOverrides(undefined).size).toBe(0)
		// Without invalidating, the drawer's element cache would keep the old overrides
		expect(reportChange).toHaveBeenCalledWith({
			redraw: true,
			noSave: true,
			invalidateAllElements: true,
		} satisfies ControlEntityListChangeProps)
	})

	test('clearConnectionState notifies dependents of a cleared local variable', () => {
		const { pool, internalModule, variableValues, controlId } = createPool()
		const variable = feedbackModel({ variableName: 'foo' })
		pool.entityAdd('local-variables', null, variable)
		pool.updateFeedbackValues('conn01', feedbackValues({ [variable.id]: true }))
		vi.runAllTimers()
		internalModule.onVariablesChanged.mockClear()
		variableValues.emit.mockClear()

		pool.clearConnectionState('conn01')

		expect(pool.getLocalVariableValues()).toEqual({ foo: false })
		expect(internalModule.onVariablesChanged).toHaveBeenCalledWith(new Set(['local:foo']), new Set([controlId]))
		vi.runAllTimers()
		expect(variableValues.emit).toHaveBeenCalledWith(
			'variablesChanged',
			new Set(['local:foo']),
			expect.anything(),
			controlId
		)
	})

	test('clearConnectionState does not notify local variables when only a feedback was cleared', () => {
		const { pool, internalModule, variableValues } = createPool()
		pool.entityAdd('local-variables', null, feedbackModel({ variableName: 'foo', connectionId: 'conn02' }))
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: true }))
		vi.runAllTimers()
		internalModule.onVariablesChanged.mockClear()
		variableValues.emit.mockClear()

		pool.clearConnectionState('conn01')
		vi.runAllTimers()

		expect(internalModule.onVariablesChanged).not.toHaveBeenCalled()
		expect(variableValues.emit).not.toHaveBeenCalled()
	})

	test('clearConnectionState for an unreferenced connection does not report a change', () => {
		const { pool, reportChange } = createPool()

		pool.entityAdd('feedbacks', null, feedbackModel())
		reportChange.mockClear()

		pool.clearConnectionState('conn-unknown')

		expect(reportChange).not.toHaveBeenCalled()
	})

	test('getAllEnabledConnectionIds collects connection ids from enabled entities', () => {
		const { pool } = createPool()

		pool.entityAdd(downSet(), null, actionModel({ connectionId: 'conn-a' }))
		pool.entityAdd({ stepId: '0', setId: 'up' }, null, actionModel({ connectionId: 'conn-b' }))

		const ids = pool.getAllEnabledConnectionIds()
		expect(ids.has('conn-a')).toBe(true)
		expect(ids.has('conn-b')).toBe(true)
	})
})

describe('EntityListPool - destroy', () => {
	test('destroy cleans up without throwing', () => {
		const { pool } = createPool()

		pool.entityAdd(downSet(), null, actionModel())
		pool.entityAdd('feedbacks', null, feedbackModel())

		expect(() => pool.destroy()).not.toThrow()
	})
})

describe('EntityListPool - read-only by construction', () => {
	test('the isEditable discriminant distinguishes the two pools', () => {
		const readonly = new ControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('disc0') }).deps,
			vi.fn(),
			true,
			() => null
		)
		const editable = new EditableControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('disc1') }).deps,
			vi.fn(),
			true,
			() => null
		)

		expect(readonly.isEditable).toBe(false)
		expect(editable.isEditable).toBe(true)
	})

	test('the read-only pool structurally lacks the edit mutators', () => {
		const pool = new ControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('ro00') }).deps,
			vi.fn(),
			true,
			() => null
		)

		// Compile-time: these properties do not exist on the read-only pool type.
		// Runtime: confirm they are genuinely absent (not merely guarded).
		// @ts-expect-error stepAdd is only on the editable pool
		expect(typeof pool.stepAdd).toBe('undefined')
		// @ts-expect-error entityAdd is only on the editable pool
		expect(typeof pool.entityAdd).toBe('undefined')
		// @ts-expect-error actionSetAdd is only on the editable pool
		expect(typeof pool.actionSetAdd).toBe('undefined')
		// @ts-expect-error stepRename is only on the editable pool
		expect(typeof pool.stepRename).toBe('undefined')
	})

	test('the editable pool has working edit mutators', () => {
		const pool = new EditableControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('rw00') }).deps,
			vi.fn(),
			true,
			() => null
		)

		expect(typeof pool.stepAdd).toBe('function')
		pool.stepAdd()
		expect(pool.getStepIds()).toEqual(['0', '1'])
	})

	test('a local variable value can still be set on the read-only pool', () => {
		// Setting a local variable's value is runtime state, not configuration - a preset reference must be
		// able to drive its own local variables from the actions the preset carries.
		const pool = new ControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('ro02') }).deps,
			vi.fn(),
			true,
			() => null
		)

		const variable = feedbackModel({ connectionId: 'internal', definitionId: 'user_value', variableName: 'tap' })
		pool.loadStorage({ feedbacks: [], steps: {}, localVariables: [variable] }, false)

		expect(pool.entitySetVariableValue('local-variables', variable.id, 500)).toBe(true)
		expect(pool.findEntityById(variable.id)?.feedbackValue).toBe(500)
	})

	test('loading and runtime step navigation work on the read-only pool', () => {
		const pool = new ControlEntityListPoolButton(
			createPoolDeps({ controlId: CreateBankControlId('ro01') }).deps,
			vi.fn(),
			true,
			() => null
		)

		// Loading the cached data must work on a read-only pool
		expect(() => pool.loadStorage({ feedbacks: [], steps: {}, localVariables: [] }, false)).not.toThrow()

		// Runtime step navigation (used by pressControl) must work
		expect(() => pool.stepSelectCurrent('0')).not.toThrow()
	})
})

describe('EntityListPool - local variables', () => {
	test('getLocalVariableValues strips the local: prefix from variable names', () => {
		const { pool } = createPool()

		pool.entityAdd('local-variables', null, feedbackModel({ variableName: 'foo' }))

		expect(Object.keys(pool.getLocalVariableValues())).toEqual(['foo'])
	})

	test('getLocalVariableValues ignores entities without a variable name', () => {
		const { pool } = createPool()

		pool.entityAdd('local-variables', null, feedbackModel())

		expect(pool.getLocalVariableValues()).toEqual({})
	})

	test('createVariablesAndExpressionParser delegates to the variable-values factory', () => {
		const { pool, variableValues } = createPool()

		pool.createVariablesAndExpressionParser(null)

		// controlLocation comes from the (mocked) pageStore which returns null, so there are no local
		// or page variables to inject either
		expect(variableValues.createVariablesAndExpressionParser).toHaveBeenCalledWith(null, [], null, null, undefined)
	})
})

describe('EntityListPool - chained local variables', () => {
	/**
	 * Local variables computed from others, as `name(dependency values)`. The mocked internal module
	 * recomputes whichever of them reference a changed variable, as the real one does.
	 */
	function setupChain(dependencies: Record<string, string[]>) {
		const ctx = createPool({
			getEntityDefinition: (entityType) =>
				({ entityType, feedbackType: FeedbackEntitySubType.Value }) as Partial<ClientEntityDefinition> as any,
		})
		const { pool, internalModule } = ctx

		const ids: Record<string, string> = {}
		for (const name of ['root', ...Object.keys(dependencies)]) {
			const model = feedbackModel({ variableName: name })
			ids[name] = model.id
			pool.entityAdd('local-variables', null, model)
		}

		internalModule.onVariablesChanged.mockImplementation((changed) => {
			const values = pool.getLocalVariableValues() as Record<string, string>

			const updates: Record<string, string> = {}
			for (const [name, deps] of Object.entries(dependencies)) {
				if (!deps.some((dep) => changed.has(`local:${dep}`))) continue
				updates[ids[name]] = `${name}(${deps.map((dep) => values[dep]).join(',')})`
			}
			if (Object.keys(updates).length > 0) pool.updateFeedbackValues('conn01', feedbackValues(updates))
		})

		const setRoot = (value: string) => pool.updateFeedbackValues('conn01', feedbackValues({ [ids.root]: value }))

		return { ...ctx, setRoot }
	}

	test('a chain is up to date as soon as its first variable is set', () => {
		const { pool, setRoot } = setupChain({ a: ['root'], b: ['a'], c: ['b'] })

		setRoot('new')

		// No timers run: an action straight after the set must see the whole chain updated
		expect(pool.getLocalVariableValues()).toMatchObject({
			a: 'a(new)',
			b: 'b(a(new))',
			c: 'c(b(a(new)))',
		})
	})

	test('a variable reached both directly and through another sees the final value', () => {
		const { pool, setRoot } = setupChain({ a: ['root'], d: ['root', 'a'] })

		setRoot('new')

		expect(pool.getLocalVariableValues()).toMatchObject({ d: 'd(new,a(new))' })
	})

	test('a cycle stops after one pass per local variable, leaving the rest to the debounce', () => {
		const { pool, internalModule, variableValues, setRoot } = setupChain({ x: ['root', 'y'], y: ['x'] })
		vi.runAllTimers()
		internalModule.onVariablesChanged.mockClear()
		variableValues.emit.mockClear()

		setRoot('new')

		// root, x and y
		expect(internalModule.onVariablesChanged).toHaveBeenCalledTimes(3)
		expect(Object.keys(pool.getLocalVariableValues())).toHaveLength(3)

		vi.runAllTimers()
		expect(variableValues.emit).toHaveBeenCalledWith(
			'variablesChanged',
			new Set(['local:root', 'local:x', 'local:y']),
			expect.anything(),
			expect.anything()
		)
	})
})

describe('EntityListPool - updateFeedbackValues (button)', () => {
	test('reports a no-save redraw when a feedback value changes', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: true }))

		expect(reportChange).toHaveBeenCalledWith({ redraw: true, noSave: true, changedElementIds: undefined })
	})

	test('includes the affected element ids for feedbacks carrying style overrides', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel({ styleOverrides: [styleOverride()] })
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: true }))

		expect(reportChange).toHaveBeenCalledWith({ redraw: true, noSave: true, changedElementIds: new Set(['el1']) })
	})

	test('is a no-op for values that match no entity', () => {
		const { pool, reportChange } = createPool()
		pool.entityAdd('feedbacks', null, feedbackModel())
		reportChange.mockClear()

		pool.updateFeedbackValues('conn01', feedbackValues({ 'unrelated-id': true }))

		expect(reportChange).not.toHaveBeenCalled()
	})
})

describe('EntityListPool - updateIsInvertedValues (button)', () => {
	test('reports a no-save redraw when a feedback inversion changes', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		pool.updateIsInvertedValues(
			new Map([[feedback.id, { entityId: feedback.id, controlId: CreateBankControlId('test'), value: true }]])
		)

		expect(reportChange).toHaveBeenCalledWith({ redraw: true, noSave: true, changedElementIds: undefined })
	})

	test('is a no-op when no inversion values match', () => {
		const { pool, reportChange } = createPool()
		pool.entityAdd('feedbacks', null, feedbackModel())
		reportChange.mockClear()

		pool.updateIsInvertedValues(
			new Map([['unrelated-id', { entityId: 'unrelated-id', controlId: CreateBankControlId('test'), value: true }]])
		)

		expect(reportChange).not.toHaveBeenCalled()
	})
})

describe('EntityListPool - updateStoreResultValues (button)', () => {
	test('applies store-result values to action sets without throwing', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		expect(() =>
			pool.updateStoreResultValues(
				new Map([[action.id, { entityId: action.id, controlId: CreateBankControlId('test'), value: undefined }]])
			)
		).not.toThrow()
	})
})

describe('EntityListPool - getFeedbackStyleOverrides (layered button)', () => {
	test('flattens overrides of an active boolean feedback into elementId -> property -> value', () => {
		const { pool } = createPool({ isLayered: true })
		const feedback = feedbackModel({ styleOverrides: [styleOverride()] })
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: true }))

		const overrides = pool.getFeedbackStyleOverrides(undefined)

		// Boolean/advanced overrides carry no `this:value` binding
		expect(overrides.get('el1')?.get('color')).toEqual({
			value: { isExpression: false, value: 0xff0000 },
			thisContext: null,
		})
	})

	test('a boolean feedback that is false contributes no overrides', () => {
		const { pool } = createPool({ isLayered: true })
		const feedback = feedbackModel({ styleOverrides: [styleOverride()] })
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: false }))

		expect(pool.getFeedbackStyleOverrides(undefined).size).toBe(0)
	})

	test('legacy advanced-feedback font size scales by the resolved top-bar state', () => {
		const { pool } = createPool({
			isLayered: true,
			getEntityDefinition: (entityType) =>
				entityType === EntityModelType.Feedback
					? ({ entityType, feedbackType: FeedbackEntitySubType.Advanced } as any)
					: ({ entityType } as any),
		})
		const feedback = feedbackModel({
			styleOverrides: [
				{
					overrideId: 'ov1',
					elementId: 'text0',
					elementProperty: 'fontsize',
					override: { isExpression: false, value: 'size' },
				},
			],
		})
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: { size: 14 } }))

		// No top bar → full draw height → smaller percentage (the bug: this used to always be 29.4)
		expect(pool.getFeedbackStyleOverrides(true).get('text0')?.get('fontsize')).toEqual({
			value: { isExpression: false, value: 23.3 },
			thisContext: null,
		})
		// Top bar → reduced draw height → larger percentage
		expect(pool.getFeedbackStyleOverrides(false).get('text0')?.get('fontsize')).toEqual({
			value: { isExpression: false, value: 29.4 },
			thisContext: null,
		})
	})

	test('a value feedback binds its value to thisContext for the override expression', () => {
		const valueFeedbackDefinition = (entityType: EntityModelType) =>
			entityType === EntityModelType.Feedback
				? ({ entityType, feedbackType: FeedbackEntitySubType.Value } as any)
				: ({ entityType } as any)

		const { pool } = createPool({ isLayered: true, getEntityDefinition: valueFeedbackDefinition })
		const feedback = feedbackModel({
			styleOverrides: [styleOverride({ override: { isExpression: true, value: '$(this:value) + 1' } })],
		})
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: 41 }))

		// The pool does not evaluate the expression here - it carries the raw expression plus the feedback
		// value as `thisContext` for the drawer to evaluate.
		expect(pool.getFeedbackStyleOverrides(undefined).get('el1')?.get('color')).toEqual({
			value: { isExpression: true, value: '$(this:value) + 1' },
			thisContext: { value: 41 },
		})
	})

	test('a value feedback coerces a non-expression override into an expression', () => {
		const valueFeedbackDefinition = (entityType: EntityModelType) =>
			entityType === EntityModelType.Feedback
				? ({ entityType, feedbackType: FeedbackEntitySubType.Value } as any)
				: ({ entityType } as any)

		const { pool } = createPool({ isLayered: true, getEntityDefinition: valueFeedbackDefinition })
		// A plain-value override (from a module preset/imported config) must still be treated as an expression
		const feedback = feedbackModel({
			styleOverrides: [styleOverride({ override: { isExpression: false, value: '$(this:value) * 2' } })],
		})
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: 21 }))

		expect(pool.getFeedbackStyleOverrides(undefined).get('el1')?.get('color')).toEqual({
			value: { isExpression: true, value: '$(this:value) * 2' },
			thisContext: { value: 21 },
		})
	})

	test('a value feedback stringifies a non-expression literal override into an expression', () => {
		const valueFeedbackDefinition = (entityType: EntityModelType) =>
			entityType === EntityModelType.Feedback
				? ({ entityType, feedbackType: FeedbackEntitySubType.Value } as any)
				: ({ entityType } as any)

		const { pool } = createPool({ isLayered: true, getEntityDefinition: valueFeedbackDefinition })
		const feedback = feedbackModel({
			styleOverrides: [styleOverride({ override: { isExpression: false, value: 5 } })],
		})
		pool.entityAdd('feedbacks', null, feedback)
		pool.updateFeedbackValues('conn01', feedbackValues({ [feedback.id]: 41 }))

		expect(pool.getFeedbackStyleOverrides(undefined).get('el1')?.get('color')).toEqual({
			value: { isExpression: true, value: '5' },
			thisContext: { value: 41 },
		})
	})
})

describe('EntityListPool - storage round-trip (button)', () => {
	function buttonStorage(overrides: Partial<ButtonModelBase> = {}): ButtonModelBase {
		return {
			feedbacks: [],
			localVariables: [],
			steps: {},
			...overrides,
		}
	}

	test('loadStorage routes feedbacks, local variables and steps into their lists', () => {
		const { pool } = createPool()

		pool.loadStorage(
			buttonStorage({
				feedbacks: [feedbackModel()],
				localVariables: [feedbackModel(), feedbackModel()],
				steps: {
					'0': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [actionModel()] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
							rotate_left: undefined,
							rotate_right: undefined,
						},
						options: {},
					},
					'1': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [actionModel()] },
							rotate_left: undefined,
							rotate_right: undefined,
						},
						options: {},
					},
				},
			}),
			false
		)

		expect(pool.getStepIds()).toEqual(['0', '1'])
		expect(pool.getAllEntitiesInList(downSet('0'))).toHaveLength(1)
		expect(pool.getAllEntitiesInList({ stepId: '1', setId: 'up' })).toHaveLength(1)
		expect(pool.getLocalVariableEntities()).toHaveLength(2)
	})

	test('asNormalButtonSteps mirrors the loaded steps for a round-trip', () => {
		const { pool } = createPool()
		const action = actionModel({ definitionId: 'round-trip-action' })

		pool.loadStorage(
			buttonStorage({
				steps: {
					'0': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
							rotate_left: undefined,
							rotate_right: undefined,
						},
						options: {},
					},
				},
			}),
			false
		)

		const steps = pool.asNormalButtonSteps()
		expect(Object.keys(steps)).toEqual(['0'])
		expect(steps['0'].action_sets.down.actions).toHaveLength(1)
		expect(steps['0'].action_sets.down.actions[0].definitionId).toBe('round-trip-action')
	})

	test('loadStorage cleans up the actions it replaces', () => {
		const { pool, processManager } = createPool()
		const oldAction = actionModel()
		const steps = (action: ReturnType<typeof actionModel>): NormalButtonSteps => ({
			'0': {
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					rotate_left: undefined,
					rotate_right: undefined,
				},
				options: {},
			},
		})

		pool.loadStorage(buttonStorage({ steps: steps(oldAction) }), false)
		processManager.connectionEntityDelete.mockClear()

		pool.loadStorage(buttonStorage({ steps: steps(actionModel()) }), false)

		expect(processManager.connectionEntityDelete).toHaveBeenCalledTimes(1)
		expect(processManager.connectionEntityDelete).toHaveBeenCalledWith(
			expect.objectContaining({ id: oldAction.id }),
			expect.anything()
		)
	})

	test.each([
		['loading keeps', false],
		['importing replaces', true],
	] as const)('%s the stored entity ids', (_name, isImport) => {
		const { pool } = createPool()
		const feedback = feedbackModel()
		const action = actionModel()

		pool.loadStorage(
			buttonStorage({
				feedbacks: [feedback],
				steps: {
					'0': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
							rotate_left: undefined,
							rotate_right: undefined,
						},
						options: {},
					},
				},
			}),
			isImport
		)

		const loadedFeedbackId = pool.getFeedbackEntities()[0].id
		const loadedActionId = pool.getAllEntitiesInList(downSet('0'))[0].id
		if (isImport) {
			expect(loadedFeedbackId).not.toBe(feedback.id)
			expect(loadedActionId).not.toBe(action.id)
		} else {
			expect(loadedFeedbackId).toBe(feedback.id)
			expect(loadedActionId).toBe(action.id)
		}
	})
})
