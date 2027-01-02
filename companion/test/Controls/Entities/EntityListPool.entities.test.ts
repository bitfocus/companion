import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID, INTERNAL_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import {
	EntityModelType,
	type SomeEntityModel,
	type SomeReplaceableEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionableOptionsObject } from '@companion-app/shared/Model/Options.js'
import type { ControlEntityListChangeProps } from '../../../lib/Controls/Entities/EntityListPoolBase.js'
import type { EntityScope } from '../../../lib/Controls/Entities/Types.js'
import { UserError } from '../../../lib/Resources/UserError.js'
import {
	actionModel,
	createPool,
	defaultGetEntityDefinition,
	downSet,
	feedbackModel,
} from './EntityListPoolTestHelpers.js'

// The pool schedules debounced timers (e.g. for local-variable/special-expression processing) that
// would otherwise outlive the test and race vitest's worker teardown. Fake timers keep them inert.
beforeEach(() => vi.useFakeTimers())
afterEach(() => {
	vi.clearAllTimers()
	vi.useRealTimers()
})

describe('EntityListPool - entityAdd', () => {
	test('adds an action to an action set and reports a redraw', () => {
		const { pool, reportChange } = createPool()

		const ok = pool.entityAdd(downSet(), null, actionModel())

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(1)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, invalidateAllElements: false })
	})

	test('adding a feedback invalidates all elements', () => {
		const { pool, reportChange } = createPool()

		const ok = pool.entityAdd('feedbacks', null, feedbackModel())

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, invalidateAllElements: true })
	})

	test('adding no entities is a no-op', () => {
		const { pool, reportChange } = createPool()

		expect(pool.entityAdd(downSet(), null)).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('returns false for an unknown list', () => {
		const { pool, reportChange } = createPool()

		expect(pool.entityAdd({ stepId: 'missing', setId: 'down' }, null, actionModel())).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('throws when the named parent does not exist', () => {
		const { pool } = createPool()

		expect(() => pool.entityAdd(downSet(), { parentId: 'nope', childGroup: 'default' }, actionModel())).toThrow()
	})
})

/** Give an entity a copy held by it, as a custom action call holds a copy of the actions it runs */
function addTransientCopy(pool: ReturnType<typeof createPool>['pool'], callerId: string, copy: SomeEntityModel): void {
	const copyScope: EntityScope = {
		isTransient: true,
		specialExpressionManager: { trackEntity: vi.fn(), forgetEntity: vi.fn() } as any,
		customActionChain: [],
		customActionInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn() },
		customFeedbackInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn(), evaluateLive: vi.fn() },
		localVariablesChanged: vi.fn(),
		createVariablesAndExpressionParser: vi.fn(() => ({}) as any),
	}
	const callerEntity = pool.findEntityById(callerId)!
	const copyList = callerEntity.createTransientList('copy', copyScope, { type: EntityModelType.Action }, [copy], false)
	callerEntity.setTransientCopy('copy', { lists: [copyList], valuesChanged: vi.fn() })
}

describe('EntityListPool - findEntityInList', () => {
	test('finds an entity in the list, but not in another list', () => {
		const { pool } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)

		expect(pool.findEntityInList(downSet(), action.id)?.id).toBe(action.id)
		expect(pool.findEntityInList('feedbacks', action.id)).toBeUndefined()
		expect(pool.findEntityInList({ stepId: 'missing', setId: 'down' }, action.id)).toBeUndefined()
	})

	test('does not find a copy held by an entity', () => {
		const { pool } = createPool()
		const caller = actionModel()
		const copy = actionModel()
		pool.entityAdd(downSet(), null, caller)
		addTransientCopy(pool, caller.id, copy)

		expect(pool.findEntityById(copy.id)).toBeDefined()
		expect(pool.findEntityInList(downSet(), copy.id)).toBeUndefined()
	})
})

describe('EntityListPool - entityInsert', () => {
	/** An internal action with a group of up to two actions */
	function createGroupPool() {
		return createPool({
			getEntityDefinition: (entityType, connectionId, definitionId) => {
				if (connectionId === INTERNAL_CONNECTION_ID && definitionId === 'group') {
					return {
						entityType,
						supportsChildGroups: [
							{
								type: EntityModelType.Action,
								groupId: 'actions',
								entityTypeLabel: 'action',
								label: 'Actions',
								maximumChildren: 2,
							},
						],
					} as any
				}
				return defaultGetEntityDefinition(entityType, connectionId, definitionId)
			},
		})
	}

	test('adds at the end, or after or before another', () => {
		const { pool, reportChange } = createPool()
		const first = actionModel()
		const second = actionModel()
		const third = actionModel()
		const last = actionModel()

		expect(pool.entityInsert(downSet(), null, null, second)).toBe(true)
		expect(pool.entityInsert(downSet(), null, null, last)).toBe(true)
		expect(pool.entityInsert(downSet(), null, { beforeId: second.id }, first)).toBe(true)
		expect(pool.entityInsert(downSet(), null, { afterId: second.id }, third)).toBe(true)

		expect(pool.getAllEntitiesInList(downSet()).map((entity) => entity.id)).toEqual([
			first.id,
			second.id,
			third.id,
			last.id,
		])
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, invalidateAllElements: false })
	})

	test('adds several in order, after or before another', () => {
		const { pool, reportChange } = createPool()
		const [first, second, third, fourth, fifth] = [1, 2, 3, 4, 5].map(() => actionModel())

		pool.entityInsert(downSet(), null, null, third)
		reportChange.mockClear()

		expect(pool.entityInsert(downSet(), null, { beforeId: third.id }, first, second)).toBe(true)
		expect(pool.entityInsert(downSet(), null, { afterId: third.id }, fourth, fifth)).toBe(true)

		expect(pool.getAllEntitiesInList(downSet()).map((entity) => entity.id)).toEqual([
			first.id,
			second.id,
			third.id,
			fourth.id,
			fifth.id,
		])
		expect(reportChange).toHaveBeenCalledTimes(2)
	})

	test('adding no entities is a no-op', () => {
		const { pool, reportChange } = createPool()

		expect(pool.entityInsert(downSet(), null, null)).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('adds to a group of another entity, before one of its children', () => {
		const { pool } = createGroupPool()
		const parent = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		const owner = { parentId: parent.id, childGroup: 'actions' }
		const first = actionModel()
		const second = actionModel()
		pool.entityAdd(downSet(), null, parent)

		pool.entityInsert(downSet(), owner, null, second)
		pool.entityInsert(downSet(), owner, { beforeId: second.id }, first)
		expect(() => pool.entityInsert(downSet(), owner, { afterId: first.id }, actionModel())).toThrow(UserError)

		expect(
			pool
				.findEntityInList(downSet(), parent.id)
				?.asEntityModel()
				.children?.actions?.map((entity) => entity.id)
		).toEqual([first.id, second.id])
	})

	test('returns false for an unknown list', () => {
		const { pool } = createPool()

		expect(pool.entityInsert({ stepId: 'missing', setId: 'down' }, null, null, actionModel())).toBe(false)
	})

	test.each([
		['the parent is not found', { parentId: 'nope', childGroup: 'actions' }, null],
		['the entity to add it after is not in the group', null, { afterId: 'nope' }],
		['the entity to add it before is not in the group', null, { beforeId: 'nope' }],
	])('throws a UserError when %s', (_name, owner, position) => {
		const { pool, reportChange } = createGroupPool()

		expect(() => pool.entityInsert(downSet(), owner, position, actionModel())).toThrow(UserError)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(0)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('does not find a copy held by an entity, or add to one', () => {
		const { pool } = createGroupPool()
		const caller = actionModel()
		const copy = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		pool.entityAdd(downSet(), null, caller)
		addTransientCopy(pool, caller.id, copy)

		expect(() =>
			pool.entityInsert(downSet(), { parentId: copy.id, childGroup: 'actions' }, null, actionModel())
		).toThrow(UserError)
		expect(() => pool.entityAdd(downSet(), { parentId: copy.id, childGroup: 'actions' }, actionModel())).toThrow(
			UserError
		)
	})

	test('adds none of several when the group can not take all of them', () => {
		const { pool, reportChange } = createGroupPool()
		const parent = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		const owner = { parentId: parent.id, childGroup: 'actions' }
		pool.entityAdd(downSet(), null, parent)
		reportChange.mockClear()

		expect(() => pool.entityInsert(downSet(), owner, null, actionModel(), actionModel(), actionModel())).toThrow(
			UserError
		)
		expect(() => pool.entityInsert(downSet(), null, null, actionModel(), feedbackModel())).toThrow(UserError)

		expect(pool.getAllEntitiesInList(downSet(), true)).toHaveLength(1)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('throws a UserError when the list can not take the entity', () => {
		const { pool } = createGroupPool()
		const parent = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		pool.entityAdd(downSet(), null, parent)

		expect(() => pool.entityInsert(downSet(), null, null, feedbackModel())).toThrow(UserError)
		expect(() =>
			pool.entityInsert(downSet(), { parentId: parent.id, childGroup: 'nope' }, null, actionModel())
		).toThrow(UserError)
		expect(pool.getAllEntitiesInList(downSet(), true)).toHaveLength(1)
	})
})

describe('EntityListPool - entityMove', () => {
	/** An internal action with a group of up to two actions */
	function createGroupPool() {
		return createPool({
			getEntityDefinition: (entityType, connectionId, definitionId) => {
				if (connectionId === INTERNAL_CONNECTION_ID && definitionId === 'group') {
					return {
						entityType,
						supportsChildGroups: [
							{
								type: EntityModelType.Action,
								groupId: 'actions',
								entityTypeLabel: 'action',
								label: 'Actions',
								maximumChildren: 1,
							},
						],
					} as any
				}
				return defaultGetEntityDefinition(entityType, connectionId, definitionId)
			},
		})
	}

	function setup() {
		const result = createGroupPool()
		const a = actionModel()
		const b = actionModel()
		const group = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		result.pool.entityAdd(downSet(), null, a, b, group)
		result.reportChange.mockClear()
		return { ...result, a, b, group, owner: { parentId: group.id, childGroup: 'actions' } }
	}

	function ids(pool: ReturnType<typeof createPool>['pool']): unknown[] {
		return pool
			.getAllEntitiesInList(downSet())
			.map((entity) => entity.asEntityModel())
			.map((entity) =>
				entity.children?.actions ? { [entity.id]: entity.children.actions.map((child) => child.id) } : entity.id
			)
	}

	test('moves an entity before or after another, or to the end', () => {
		const { pool, reportChange, a, b, group } = setup()

		pool.entityMove(downSet(), group.id, null, { beforeId: a.id })
		expect(ids(pool)).toEqual([{ [group.id]: [] }, a.id, b.id])

		pool.entityMove(downSet(), group.id, null, { afterId: a.id })
		expect(ids(pool)).toEqual([a.id, { [group.id]: [] }, b.id])

		pool.entityMove(downSet(), a.id, null, null)
		expect(ids(pool)).toEqual([{ [group.id]: [] }, b.id, a.id])
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, changedElementIds: undefined })
	})

	test('moves an entity into a group of another, and back out', () => {
		const { pool, a, b, group, owner } = setup()

		pool.entityMove(downSet(), a.id, owner, null)
		expect(ids(pool)).toEqual([b.id, { [group.id]: [a.id] }])

		pool.entityMove(downSet(), a.id, null, { beforeId: b.id })
		expect(ids(pool)).toEqual([a.id, b.id, { [group.id]: [] }])
	})

	test.each([
		['the entity is not found', 'nope', null, null],
		['the parent is not found', 'a', { parentId: 'nope', childGroup: 'actions' }, null],
		['the group is not one of the parent', 'a', { parentId: 'group', childGroup: 'nope' }, null],
		['it would go into itself', 'group', { parentId: 'group', childGroup: 'actions' }, null],
		['it would go next to itself', 'a', null, { afterId: 'a' }],
		[
			'the entity to go beside is not in the group',
			'a',
			{ parentId: 'group', childGroup: 'actions' },
			{ afterId: 'b' },
		],
	])('throws a UserError, changing nothing, when %s', (_name, idName, ownerName, positionName) => {
		const { pool, reportChange, a, b, group } = setup()
		const named: Record<string, string> = { a: a.id, b: b.id, group: group.id }
		const resolve = (name: string) => named[name] ?? name
		const owner = ownerName && { ...ownerName, parentId: resolve(ownerName.parentId) }
		const position = positionName && { afterId: resolve(positionName.afterId) }
		const before = ids(pool)

		expect(() => pool.entityMove(downSet(), resolve(idName), owner, position)).toThrow(UserError)
		expect(ids(pool)).toEqual(before)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('does not move into a copy held by an entity', () => {
		const { pool, a, b } = setup()
		const copy = actionModel({ connectionId: INTERNAL_CONNECTION_ID, definitionId: 'group' })
		addTransientCopy(pool, b.id, copy)

		expect(() => pool.entityMove(downSet(), a.id, { parentId: copy.id, childGroup: 'actions' }, null)).toThrow(
			UserError
		)
	})

	test('keeps a feedback whose definition is gone, moving it within its list', () => {
		let definitionsGone = false
		const { pool } = createPool({
			getEntityDefinition: (entityType, connectionId, definitionId) =>
				definitionsGone ? undefined : defaultGetEntityDefinition(entityType, connectionId, definitionId),
		})
		const a = feedbackModel()
		const b = feedbackModel()
		pool.entityAdd('feedbacks', null, a, b)
		definitionsGone = true

		pool.entityMove('feedbacks', b.id, null, { beforeId: a.id })

		expect(pool.getAllEntitiesInList('feedbacks').map((entity) => entity.id)).toEqual([b.id, a.id])
	})

	test('notifies a local variable which moves, as of two with one name the last wins', () => {
		const { pool, internalModule, controlId } = createPool()
		const a = feedbackModel({ variableName: 'level' })
		const b = feedbackModel({ variableName: 'level' })
		pool.entityAdd('local-variables', null, a, b)
		vi.runAllTimers()
		internalModule.onVariablesChanged.mockClear()

		pool.entityMove('local-variables', b.id, null, { beforeId: a.id })

		expect(internalModule.onVariablesChanged).toHaveBeenCalledWith(new Set(['local:level']), new Set([controlId]))
	})

	test('throws a UserError, changing nothing, when the group is full', () => {
		const { pool, reportChange, a, b, owner } = setup()
		pool.entityMove(downSet(), a.id, owner, null)
		reportChange.mockClear()
		const before = ids(pool)

		expect(() => pool.entityMove(downSet(), b.id, owner, null)).toThrow(UserError)
		expect(ids(pool)).toEqual(before)
		expect(reportChange).not.toHaveBeenCalled()
	})
})

describe('EntityListPool - entityRemove', () => {
	test('removes an existing entity', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entityRemove(downSet(), action.id)

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(0)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true })
	})

	test('returns false for an unknown entity', () => {
		const { pool, reportChange } = createPool()
		reportChange.mockClear()

		expect(pool.entityRemove(downSet(), 'nope')).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('returns false for an unknown list', () => {
		const { pool } = createPool()

		expect(pool.entityRemove({ stepId: 'missing', setId: 'down' }, 'x')).toBe(false)
	})
})

describe('EntityListPool - entityDuplicate', () => {
	test('duplicates an existing entity', () => {
		const { pool } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)

		const ok = pool.entityDuplicate(downSet(), action.id)

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(2)
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entityDuplicate(downSet(), 'nope')).toBe(false)
	})
})

describe('EntityListPool - entityEnabled', () => {
	test('toggles the enabled flag and redraws', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entityEnabled(downSet(), action.id, false)

		expect(ok).toBe(true)
		expect(pool.findEntityById(action.id)?.disabled).toBe(true)
		expect(reportChange).toHaveBeenCalledWith(
			expect.objectContaining({ redraw: true } satisfies Partial<ControlEntityListChangeProps>)
		)
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entityEnabled(downSet(), 'nope', false)).toBe(false)
	})
})

describe('EntityListPool - entityHeadline', () => {
	test('sets the headline without a redraw', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entityHeadline(downSet(), action.id, 'My headline')

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false })
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entityHeadline(downSet(), 'nope', 'x')).toBe(false)
	})
})

describe('EntityListPool - entitySetOption', () => {
	test('updates an option without a redraw', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entitySetOption(downSet(), action.id, 'foo', { isExpression: false, value: 'bar' })

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false })
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetOption(downSet(), 'nope', 'foo', { isExpression: false, value: 1 })).toBe(false)
	})
})

describe('EntityListPool - entitySetConnection', () => {
	test('changes the connection and redraws', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel({ connectionId: 'conn-old' })
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entitySetConnection(downSet(), action.id, 'conn-new')

		expect(ok).toBe(true)
		expect(pool.findEntityById(action.id)?.connectionId).toBe('conn-new')
		expect(reportChange).toHaveBeenCalledWith({ redraw: true })
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetConnection(downSet(), 'nope', 'conn')).toBe(false)
	})

	test.each([INTERNAL_CONNECTION_ID, CUSTOM_CONNECTION_ID])(
		'does not change an action to or from the %s connection',
		(virtualConnectionId) => {
			const { pool } = createPool()
			const action = actionModel({ connectionId: 'conn-old' })
			const virtual = actionModel({ connectionId: virtualConnectionId, definitionId: 'def-virtual' })
			pool.entityAdd(downSet(), null, action, virtual)

			expect(pool.entitySetConnection(downSet(), action.id, virtualConnectionId)).toBe(false)
			expect(pool.findEntityById(action.id)?.connectionId).toBe('conn-old')

			expect(pool.entitySetConnection(downSet(), virtual.id, 'conn-new')).toBe(false)
			expect(pool.findEntityById(virtual.id)?.connectionId).toBe(virtualConnectionId)
		}
	)
})

describe('EntityListPool - entitySetCustomDefinition', () => {
	test.each([
		['a custom action call', 'down', actionModel, 'customActionInstances'],
		['a custom feedback use', 'feedbacks', feedbackModel, 'customFeedbackInstances'],
	] as const)('changes what %s uses, keeping the options, and redraws', (_name, listId, makeModel, instancesKey) => {
		const { pool, reportChange, deps } = createPool()
		const instances = deps[instancesKey]
		const location = listId === 'down' ? downSet() : listId
		const entityModel = makeModel({
			connectionId: CUSTOM_CONNECTION_ID,
			definitionId: 'old',
			options: { n: { isExpression: false, value: 1 } },
		})
		pool.entityAdd(location, null, entityModel)
		reportChange.mockClear()
		vi.mocked(instances.entityUpdate).mockClear()

		expect(pool.entitySetCustomDefinition(location, entityModel.id, 'new')).toBe(true)

		const entity = pool.findEntityById(entityModel.id)
		// Whatever built its copy drops it and builds one of the new custom action or feedback
		expect(instances.entityDelete).toHaveBeenCalledWith(entity)
		expect(instances.entityUpdate).toHaveBeenCalledTimes(1)
		expect(entity?.definitionId).toBe('new')
		expect(entity?.rawOptions).toEqual({ n: { isExpression: false, value: 1 } })
		expect(reportChange).toHaveBeenCalledWith({ redraw: true })
	})

	test('does nothing when it already uses that one', () => {
		const { pool, reportChange } = createPool()
		const call = actionModel({ connectionId: CUSTOM_CONNECTION_ID, definitionId: 'old' })
		pool.entityAdd(downSet(), null, call)
		reportChange.mockClear()

		expect(pool.entitySetCustomDefinition(downSet(), call.id, 'old')).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetCustomDefinition(downSet(), 'nope', 'new')).toBe(false)
	})

	test('does not change an action which is not a custom action call', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel({ connectionId: 'conn-old', definitionId: 'def-old' })
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		expect(pool.entitySetCustomDefinition(downSet(), action.id, 'new')).toBe(false)
		expect(pool.findEntityById(action.id)?.definitionId).toBe('def-old')
		expect(reportChange).not.toHaveBeenCalled()
	})
})

describe('EntityListPool - entitySetInverted', () => {
	test('sets the inverted flag on a feedback', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		const ok = pool.entitySetInverted('feedbacks', feedback.id, { isExpression: false, value: true })

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith(expect.objectContaining({ redraw: true }))
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetInverted('feedbacks', 'nope', { isExpression: false, value: true })).toBe(false)
	})
})

describe('EntityListPool - entitySetVariableName', () => {
	test('rejects an invalid variable name', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		expect(pool.entitySetVariableName('feedbacks', feedback.id, 'not a valid name!')).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('accepts a valid variable name', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		const ok = pool.entitySetVariableName('feedbacks', feedback.id, 'my_var')

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false })
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetVariableName('feedbacks', 'nope', 'my_var')).toBe(false)
	})
})

describe('EntityListPool - entityMoveTo', () => {
	test('reorders within the same set', () => {
		const { pool, reportChange } = createPool()
		const a = actionModel()
		const b = actionModel()
		pool.entityAdd(downSet(), null, a)
		pool.entityAdd(downSet(), null, b)
		reportChange.mockClear()

		const ok = pool.entityMoveTo(downSet(), b.id, null, downSet(), 0)

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet()).map((e) => e.id)).toEqual([b.id, a.id])
	})

	test('notifies a local variable which moves', () => {
		const { pool, internalModule, controlId } = createPool()
		const a = feedbackModel({ variableName: 'level' })
		const b = feedbackModel({ variableName: 'level' })
		pool.entityAdd('local-variables', null, a, b)
		vi.runAllTimers()
		internalModule.onVariablesChanged.mockClear()

		pool.entityMoveTo('local-variables', b.id, null, 'local-variables', 0)

		expect(internalModule.onVariablesChanged).toHaveBeenCalledWith(new Set(['local:level']), new Set([controlId]))
	})

	test('moves between sets', () => {
		const { pool } = createPool()
		const a = actionModel()
		pool.entityAdd(downSet(), null, a)

		const ok = pool.entityMoveTo(downSet(), a.id, null, { stepId: '0', setId: 'up' }, 0)

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(0)
		expect(pool.getAllEntitiesInList({ stepId: '0', setId: 'up' })).toHaveLength(1)
	})

	test('returns false when the entity does not exist', () => {
		const { pool } = createPool()

		expect(pool.entityMoveTo(downSet(), 'nope', null, downSet(), 0)).toBe(false)
	})
})

describe('EntityListPool - entityReplaceForUpgrade', () => {
	test('replaces props on an existing entity of the same type', () => {
		const { pool } = createPool()
		const action = actionModel({ definitionId: 'def-old' })
		pool.entityAdd(downSet(), null, action)

		const replacement: SomeReplaceableEntityModel = {
			id: action.id,
			type: EntityModelType.Action,
			definitionId: 'def-new',
			options: { x: { isExpression: false, value: 1 } },
			upgradeIndex: undefined,
		}
		const result = pool.entityReplaceForUpgrade(replacement)

		expect(result?.id).toBe(action.id)
		expect(pool.findEntityById(action.id)?.definitionId).toBe('def-new')
	})

	test('returns undefined when the types do not match', () => {
		const { pool } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)

		const result = pool.entityReplaceForUpgrade({
			id: action.id,
			type: EntityModelType.Feedback,
			definitionId: 'def-new',
			options: {},
			upgradeIndex: undefined,
		})

		expect(result).toBeUndefined()
	})

	test('ignores a copy in a transient group, as it is rebuilt once what it copies is upgraded', () => {
		const { pool } = createPool()
		const caller = actionModel()
		pool.entityAdd(downSet(), null, caller)
		const copy = actionModel({ definitionId: 'def-old' })
		addTransientCopy(pool, caller.id, copy)

		const result = pool.entityReplaceForUpgrade({
			id: copy.id,
			type: EntityModelType.Action,
			definitionId: 'def-new',
			options: {},
			upgradeIndex: undefined,
		})

		expect(result).toBeUndefined()
		expect(pool.findEntityById(caller.id)!.findChildById(copy.id)?.definitionId).toBe('def-old')
	})

	test('returns undefined for an unknown entity', () => {
		const { pool } = createPool()

		const result = pool.entityReplaceForUpgrade({
			id: 'nope',
			type: EntityModelType.Action,
			definitionId: 'def-new',
			options: {},
			upgradeIndex: undefined,
		})

		expect(result).toBeUndefined()
	})

	test('applies a storeResult from an upgrade when the action has none', () => {
		const { pool } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)

		pool.entityReplaceForUpgrade({
			id: action.id,
			type: EntityModelType.Action,
			definitionId: action.definitionId,
			options: {},
			upgradeIndex: undefined,
			storeResult: {
				type: 'custom-variable',
				variableName: { isExpression: false, value: 'myvar' },
				createIfNotExists: false,
			},
		})

		expect(pool.findEntityById(action.id)?.rawStoreResult).toEqual({
			type: 'custom-variable',
			variableName: { isExpression: false, value: 'myvar' },
			createIfNotExists: false,
		})
	})

	test('preserves a user-chosen storeResult over the one from an upgrade', () => {
		const { pool } = createPool()
		const action = actionModel({
			storeResult: {
				type: 'custom-variable',
				variableName: { isExpression: false, value: 'user-choice' },
				createIfNotExists: false,
			},
		})
		pool.entityAdd(downSet(), null, action)

		pool.entityReplaceForUpgrade({
			id: action.id,
			type: EntityModelType.Action,
			definitionId: action.definitionId,
			options: {},
			upgradeIndex: undefined,
			storeResult: {
				type: 'custom-variable',
				variableName: { isExpression: false, value: 'upgrade-choice' },
				createIfNotExists: false,
			},
		})

		expect(pool.findEntityById(action.id)?.rawStoreResult).toEqual({
			type: 'custom-variable',
			variableName: { isExpression: false, value: 'user-choice' },
			createIfNotExists: false,
		})
	})
})

describe('EntityListPool - entityReplaceAll', () => {
	test('replaces all entities in a list', () => {
		const { pool, reportChange } = createPool()
		pool.entityAdd(downSet(), null, actionModel())
		reportChange.mockClear()

		const ok = pool.entityReplaceAll(downSet(), [actionModel(), actionModel()])

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList(downSet())).toHaveLength(2)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, invalidateAllElements: false })
	})

	test('subscribes each new entity once', () => {
		const { pool, processManager } = createPool()
		const a = actionModel()
		const b = actionModel()

		pool.entityReplaceAll(downSet(), [a, b])

		expect(processManager.connectionEntityUpdate.mock.calls.map(([entity]: any[]) => entity.id)).toEqual([a.id, b.id])
	})

	test('returns false for an unknown list', () => {
		const { pool } = createPool()

		expect(pool.entityReplaceAll({ stepId: 'missing', setId: 'down' }, [])).toBe(false)
	})
})

describe('EntityListPool - resubscribeEntities', () => {
	test('re-subscribes entities without throwing', () => {
		const { pool, processManager } = createPool()
		pool.entityAdd(downSet(), null, actionModel())
		processManager.connectionEntityUpdate.mockClear()

		expect(() => pool.resubscribeEntities()).not.toThrow()
		expect(processManager.connectionEntityUpdate).toHaveBeenCalled()
	})
})

describe('EntityListPool - entityLearn', () => {
	const learnedOptions: ExpressionableOptionsObject = { learned: { isExpression: false, value: 1 } }

	test('learns options and redraws for a feedback', async () => {
		const { pool, reportChange, processManager } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		processManager.connectionEntityLearnOptions.mockResolvedValue(learnedOptions)
		reportChange.mockClear()

		await expect(pool.entityLearn('feedbacks', feedback.id, new AbortController().signal)).resolves.toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true })
	})

	test('learns options without a redraw for an action set', async () => {
		const { pool, reportChange, processManager } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		processManager.connectionEntityLearnOptions.mockResolvedValue(learnedOptions)
		reportChange.mockClear()

		await expect(pool.entityLearn(downSet(), action.id, new AbortController().signal)).resolves.toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false })
		expect(pool.findEntityById(action.id)?.rawOptions).toMatchObject(learnedOptions)
	})

	test('passes the signal through to the connection', async () => {
		const { pool, processManager } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		const controller = new AbortController()

		await pool.entityLearn(downSet(), action.id, controller.signal)

		expect(processManager.connectionEntityLearnOptions).toHaveBeenCalledWith(
			expect.objectContaining({ id: action.id }),
			expect.any(String),
			controller.signal
		)
	})

	test('returns false when the connection reports no learned changes', async () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		// The default mock resolves null, i.e. nothing was learned
		await expect(pool.entityLearn(downSet(), action.id, new AbortController().signal)).resolves.toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('discards learned options when aborted while the connection is learning', async () => {
		const { pool, reportChange, processManager } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		const optionsBefore = structuredClone(pool.findEntityById(action.id)?.rawOptions)
		const controller = new AbortController()
		processManager.connectionEntityLearnOptions.mockImplementation(async () => {
			// The learn is cancelled (e.g. superseded) before the connection replies
			controller.abort()
			return learnedOptions
		})
		reportChange.mockClear()

		await expect(pool.entityLearn(downSet(), action.id, controller.signal)).resolves.toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
		expect(pool.findEntityById(action.id)?.rawOptions).toEqual(optionsBefore)
	})

	test('returns false and reports no change when already aborted', async () => {
		const { pool, reportChange, processManager } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		processManager.connectionEntityLearnOptions.mockResolvedValue(learnedOptions)
		reportChange.mockClear()

		await expect(pool.entityLearn(downSet(), action.id, AbortSignal.abort())).resolves.toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
		expect(pool.findEntityById(action.id)?.rawOptions).not.toMatchObject(learnedOptions)
	})

	test('returns false when the entity is removed while learning', async () => {
		const { pool, reportChange, processManager } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		processManager.connectionEntityLearnOptions.mockImplementation(async () => {
			pool.entityRemove(downSet(), action.id)
			return learnedOptions
		})
		reportChange.mockClear()

		await expect(pool.entityLearn(downSet(), action.id, new AbortController().signal)).resolves.toBe(false)
		expect(reportChange).not.toHaveBeenCalledWith({ redraw: false })
	})

	test('returns false for an unknown entity', async () => {
		const { pool } = createPool()

		await expect(pool.entityLearn(downSet(), 'nope', new AbortController().signal)).resolves.toBe(false)
	})

	test('returns false for an unknown list', async () => {
		const { pool } = createPool()

		await expect(
			pool.entityLearn({ stepId: 'missing', setId: 'down' }, 'x', new AbortController().signal)
		).resolves.toBe(false)
	})
})

describe('EntityListPool - entitySetRawStoreResult', () => {
	test('sets the store-result target on an action without a redraw', () => {
		const { pool, reportChange } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)
		reportChange.mockClear()

		const ok = pool.entitySetRawStoreResult(downSet(), action.id, {
			type: 'custom-variable',
			variableName: { isExpression: false, value: 'myvar' },
			createIfNotExists: false,
		})

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false })
	})

	test('clears the store-result target when passed undefined', () => {
		const { pool } = createPool()
		const action = actionModel()
		pool.entityAdd(downSet(), null, action)

		expect(pool.entitySetRawStoreResult(downSet(), action.id, undefined)).toBe(true)
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetRawStoreResult(downSet(), 'nope', undefined)).toBe(false)
	})
})

describe('EntityListPool - entitySetVariableValue', () => {
	test('returns false for a feedback that is not a user-value feedback', () => {
		const { pool, reportChange } = createPool()
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		expect(pool.entitySetVariableValue('feedbacks', feedback.id, 42)).toBe(false)
		expect(reportChange).not.toHaveBeenCalled()
	})

	test('returns false for an unknown entity', () => {
		const { pool } = createPool()

		expect(pool.entitySetVariableValue('feedbacks', 'nope', 1)).toBe(false)
	})

	test('returns false for an unknown list', () => {
		const { pool } = createPool()

		expect(pool.entitySetVariableValue({ stepId: 'missing', setId: 'down' }, 'x', 1)).toBe(false)
	})
})

describe('EntityListPool - style overrides', () => {
	const override = {
		overrideId: 'ov1',
		elementId: 'el1',
		elementProperty: 'color',
		override: { isExpression: false as const, value: 0xff0000 },
	}

	test('entityReplaceStyleOverride invalidates the affected element', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		reportChange.mockClear()

		const ok = pool.entityReplaceStyleOverride('feedbacks', feedback.id, override)

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, changedElementIds: new Set(['el1']) })
	})

	test('entityReplaceStyleOverride on a disabled feedback does not redraw', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		pool.entityEnabled('feedbacks', feedback.id, false)
		reportChange.mockClear()

		const ok = pool.entityReplaceStyleOverride('feedbacks', feedback.id, override)

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: false, changedElementIds: undefined })
	})

	test('entityReplaceStyleOverride moving an override to another element invalidates both', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		pool.entityReplaceStyleOverride('feedbacks', feedback.id, override)
		reportChange.mockClear()

		pool.entityReplaceStyleOverride('feedbacks', feedback.id, { ...override, elementId: 'el2' })

		expect(reportChange).toHaveBeenCalledWith({ redraw: true, changedElementIds: new Set(['el2', 'el1']) })
	})

	test('entitySetStyleOverrides sets them in order, invalidating the elements they were and are on', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		pool.entityReplaceStyleOverride('feedbacks', feedback.id, override)
		reportChange.mockClear()
		const second = { ...override, overrideId: 'ov2', elementId: 'el3' }

		const ok = pool.entitySetStyleOverrides('feedbacks', feedback.id, [second, { ...override, elementId: 'el2' }])

		expect(ok).toBe(true)
		expect(pool.getAllEntitiesInList('feedbacks')[0].styleOverrides).toEqual([
			second,
			{ ...override, elementId: 'el2' },
		])
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, changedElementIds: new Set(['el1', 'el3', 'el2']) })
	})

	test('entityRemoveStyleOverride removes a previously added override', () => {
		const { pool, reportChange } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)
		pool.entityReplaceStyleOverride('feedbacks', feedback.id, override)
		reportChange.mockClear()

		const ok = pool.entityRemoveStyleOverride('feedbacks', feedback.id, override.overrideId)

		expect(ok).toBe(true)
		expect(reportChange).toHaveBeenCalledWith({ redraw: true, changedElementIds: new Set(['el1']) })
	})

	test('entityRemoveStyleOverride returns false when the override is not present', () => {
		const { pool } = createPool({ isLayered: true })
		const feedback = feedbackModel()
		pool.entityAdd('feedbacks', null, feedback)

		expect(pool.entityRemoveStyleOverride('feedbacks', feedback.id, 'missing')).toBe(false)
	})

	test('entityReplaceStyleOverride returns false for an unknown entity', () => {
		const { pool } = createPool({ isLayered: true })

		expect(pool.entityReplaceStyleOverride('feedbacks', 'nope', override)).toBe(false)
	})
})
