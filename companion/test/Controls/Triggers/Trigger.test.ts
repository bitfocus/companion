import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CreateTriggerControlId } from '@companion-app/shared/ControlId.js'
import type { EventInstance } from '@companion-app/shared/Model/EventModel.js'
import { TriggerOptionsSchema, type TriggerModel } from '@companion-app/shared/Model/TriggerModel.js'
import type { CompanionOptionValues } from '@companion-module/host'
import { ControlTrigger } from '../../../lib/Controls/ControlTypes/Triggers/Trigger.js'
import { TriggerExecutionSource } from '../../../lib/Controls/ControlTypes/Triggers/TriggerExecutionSource.js'
import { createMockControlDependencies, type MockControlDependencies } from './Helpers.js'

const CONTROL_ID = CreateTriggerControlId('test01')

interface TriggerTestContext extends MockControlDependencies {
	trigger: ControlTrigger
}

function createTrigger(storage: TriggerModel | null = null): TriggerTestContext {
	const mocks = createMockControlDependencies()
	const trigger = new ControlTrigger(mocks.deps, CONTROL_ID, storage, false)
	trigger.start(false)
	return { ...mocks, trigger }
}

/** Create a trigger with both options.enabled and the parent collection enabled */
function createEnabledTrigger(): TriggerTestContext {
	const context = createTrigger()
	context.trigger.optionsSetField({ key: 'enabled', value: true })
	context.trigger.setCollectionEnabled(true)
	vi.runAllTimers()
	context.dbSet.mockClear()
	context.runMultipleActions.mockClear()
	return context
}

let eventCounter = 0
function makeEvent(type: string, options: CompanionOptionValues = {}, enabled = true): EventInstance {
	return { id: `ev${++eventCounter}`, type, enabled, options }
}

describe('ControlTrigger', () => {
	beforeEach(() => {
		vi.useFakeTimers({
			toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'Date'],
		})
		vi.setSystemTime(new Date(2026, 5, 8, 10, 0, 0))
	})
	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	describe('construction', () => {
		test('a new trigger persists the default model when started', () => {
			const mocks = createMockControlDependencies()
			const trigger = new ControlTrigger(mocks.deps, CONTROL_ID, null, false)

			expect(trigger.type).toBe('trigger')
			expect(mocks.dbSet).not.toHaveBeenCalled()

			trigger.start(true)
			expect(mocks.dbSet).toHaveBeenCalledWith(CONTROL_ID, {
				type: 'trigger',
				options: TriggerOptionsSchema.parse({}),
				actions: [],
				condition: [],
				events: [],
				localVariables: [],
			})
		})

		test('sets up its events when started, not when constructed', () => {
			const mocks = createMockControlDependencies()
			const listener = vi.fn()
			mocks.bus.on('trigger_enabled', listener)

			const trigger = new ControlTrigger(mocks.deps, CONTROL_ID, null, false)
			vi.runAllTimers()
			expect(listener).not.toHaveBeenCalled()

			trigger.start(false)
			expect(listener).toHaveBeenCalledWith(CONTROL_ID, false)
		})

		test('storage of the wrong type throws', () => {
			const mocks = createMockControlDependencies()

			expect(() => new ControlTrigger(mocks.deps, CONTROL_ID, { type: 'button' } as any, false)).toThrow(/Invalid type/)
		})

		test('loads options and events from storage without re-saving', () => {
			const storage: TriggerModel = {
				type: 'trigger',
				options: { name: 'My trigger', enabled: true, sortOrder: 3, notes: 'some notes', executionMode: 'concurrent' },
				actions: [],
				condition: [],
				events: [makeEvent('startup', { delay: 0 })],
				localVariables: [],
			}
			const { trigger, dbSet } = createTrigger(storage)

			expect(trigger.options.name).toBe('My trigger')
			expect(trigger.options.enabled).toBe(true)
			expect(trigger.events).toHaveLength(1)
			expect(dbSet).not.toHaveBeenCalled()
		})
	})

	describe('executeActions', () => {
		test('Test source runs the actions even when disabled', () => {
			const { trigger, runMultipleActions } = createTrigger()

			trigger.executeActions(12345, TriggerExecutionSource.Test)

			expect(runMultipleActions).toHaveBeenCalledTimes(1)
			expect(runMultipleActions).toHaveBeenCalledWith(
				[],
				expect.objectContaining({
					controlId: CONTROL_ID,
					surfaceId: CONTROL_ID,
					executionMode: 'concurrent',
				})
			)
			// A test execution is not recorded as a real one
			expect(trigger.toTriggerJSON().lastExecuted).toBe(null)
		})

		test('runs the actions in the execution mode of the trigger', () => {
			const { trigger, runMultipleActions } = createTrigger({
				type: 'trigger',
				options: { name: 'T', enabled: true, sortOrder: 0, notes: '', executionMode: 'sequential' },
				actions: [],
				condition: [],
				events: [],
				localVariables: [],
			})

			trigger.executeActions(12345, TriggerExecutionSource.Test)

			expect(runMultipleActions).toHaveBeenCalledWith([], expect.objectContaining({ executionMode: 'sequential' }))
		})

		test('a trigger stored before it had an execution mode runs concurrently', () => {
			const { trigger, runMultipleActions } = createTrigger({
				type: 'trigger',
				options: { name: 'T', enabled: true, sortOrder: 0, notes: '' } as TriggerModel['options'],
				actions: [],
				condition: [],
				events: [],
				localVariables: [],
			})

			expect(trigger.options.executionMode).toBe('concurrent')
			trigger.executeActions(12345, TriggerExecutionSource.Test)

			expect(runMultipleActions).toHaveBeenCalledWith([], expect.objectContaining({ executionMode: 'concurrent' }))
		})

		test('does nothing when the trigger is disabled', () => {
			const { trigger, runMultipleActions } = createTrigger()

			trigger.executeActions(12345, TriggerExecutionSource.Other)

			expect(runMultipleActions).not.toHaveBeenCalled()
			expect(trigger.toTriggerJSON().lastExecuted).toBe(null)
		})

		test('does nothing when enabled but the collection is disabled', () => {
			const { trigger, runMultipleActions } = createTrigger()
			trigger.optionsSetField({ key: 'enabled', value: true })
			vi.runAllTimers()

			trigger.executeActions(12345, TriggerExecutionSource.Other)

			expect(runMultipleActions).not.toHaveBeenCalled()
		})

		test('runs and records lastExecuted when fully enabled', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()

			trigger.executeActions(99999, TriggerExecutionSource.Other)

			expect(runMultipleActions).toHaveBeenCalledTimes(1)
			expect(trigger.toTriggerJSON().lastExecuted).toBe(99999)
		})

		test('a failing condition blocks execution, except for condition-change executions', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()
			vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(false)

			trigger.executeActions(1, TriggerExecutionSource.Other)
			expect(runMultipleActions).not.toHaveBeenCalled()

			trigger.executeActions(2, TriggerExecutionSource.ConditionChange)
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
		})

		test('the condition is evaluated live when an event fires', () => {
			const { trigger } = createEnabledTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(true)

			trigger.executeActions(1, TriggerExecutionSource.Other)
			expect(condition).toHaveBeenCalledWith(true)
		})
	})

	describe('options', () => {
		test('optionsSetField updates and persists the value', () => {
			const { trigger, dbSet } = createTrigger()
			dbSet.mockClear()

			expect(trigger.optionsSetField({ key: 'name', value: 'Renamed' })).toBe(true)

			expect(trigger.options.name).toBe('Renamed')
			expect(dbSet).toHaveBeenCalledTimes(1)
		})

		test('sortOrder and collectionId are rejected unless forced', () => {
			const { trigger } = createTrigger()

			expect(() => trigger.optionsSetField({ key: 'sortOrder', value: 5 })).toThrow()
			expect(() => trigger.optionsSetField({ key: 'collectionId', value: 'col1' })).toThrow()

			expect(trigger.optionsSetField({ key: 'sortOrder', value: 5 }, true)).toBe(true)
			expect(trigger.options.sortOrder).toBe(5)
		})

		test('banned properties are rejected', () => {
			const { trigger } = createTrigger()

			expect(() => trigger.optionsSetField({ key: '__proto__', value: 1 } as any)).toThrow(/not allowed/)
		})

		test('a value the option does not allow, or a key that is not an option, is rejected', () => {
			const { trigger, dbSet } = createTrigger()
			dbSet.mockClear()

			expect(trigger.optionsSetField({ key: 'enabled', value: 'sometimes' } as any)).toBe(false)
			expect(trigger.optionsSetField({ key: 'name', value: 5 } as any)).toBe(false)
			expect(trigger.optionsSetField({ key: 'sparkle', value: true } as any)).toBe(false)

			expect(trigger.options).toEqual(TriggerOptionsSchema.parse({}))
			expect(dbSet).not.toHaveBeenCalled()
		})

		test('an optional option can be cleared', () => {
			const { trigger } = createTrigger()
			trigger.optionsSetField({ key: 'collectionId', value: 'col1' }, true)

			expect(trigger.optionsSetField({ key: 'collectionId', value: undefined }, true)).toBe(true)
			expect(trigger.options.collectionId).toBeUndefined()
		})
	})

	describe('event management', () => {
		test('eventAdd registers a working event', () => {
			const { trigger, bus, dbSet, runMultipleActions } = createEnabledTrigger()

			expect(trigger.eventAdd(makeEvent('startup', { delay: 0 }))).toBe(true)
			expect(trigger.events).toHaveLength(1)
			expect(dbSet).toHaveBeenCalled()

			bus.emit('startup')
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
		})

		test('a disabled event is not started', () => {
			const { trigger, bus, runMultipleActions } = createEnabledTrigger()

			trigger.eventAdd(makeEvent('startup', { delay: 0 }, false))

			bus.emit('startup')
			vi.runAllTimers()
			expect(runMultipleActions).not.toHaveBeenCalled()
		})

		test('eventEnabled stops and restarts the event', () => {
			const { trigger, bus, runMultipleActions } = createEnabledTrigger()
			const event = makeEvent('startup', { delay: 0 })
			trigger.eventAdd(event)

			expect(trigger.eventEnabled(event.id, false)).toBe(true)
			bus.emit('startup')
			vi.runAllTimers()
			expect(runMultipleActions).not.toHaveBeenCalled()

			expect(trigger.eventEnabled(event.id, true)).toBe(true)
			bus.emit('startup')
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)

			expect(trigger.eventEnabled('unknown', true)).toBe(false)
		})

		test('eventRemove stops the event and removes it from the model', () => {
			const { trigger, bus, runMultipleActions } = createEnabledTrigger()
			const event = makeEvent('startup', { delay: 0 })
			trigger.eventAdd(event)

			expect(trigger.eventRemove(event.id)).toBe(true)
			expect(trigger.events).toHaveLength(0)

			bus.emit('startup')
			vi.runAllTimers()
			expect(runMultipleActions).not.toHaveBeenCalled()

			expect(trigger.eventRemove('unknown')).toBe(false)
		})

		test('eventDuplicate inserts a copy with a new id after the original', () => {
			const { trigger } = createEnabledTrigger()
			const first = makeEvent('startup', { delay: 250 })
			const second = makeEvent('client_connect', { delay: 0 })
			trigger.eventAdd(first)
			trigger.eventAdd(second)

			expect(trigger.eventDuplicate(first.id)).toBe(true)

			expect(trigger.events).toHaveLength(3)
			const copy = trigger.events[1]
			expect(copy.id).not.toBe(first.id)
			expect(copy.type).toBe('startup')
			expect(copy.options).toEqual({ delay: 250 })
			expect(trigger.events[2].id).toBe(second.id)

			expect(trigger.eventDuplicate('unknown')).toBe(false)
		})

		test('eventReorder moves an event', () => {
			const { trigger } = createEnabledTrigger()
			const a = makeEvent('startup', {})
			const b = makeEvent('client_connect', {})
			const c = makeEvent('computer_locked', {})
			trigger.eventAdd(a)
			trigger.eventAdd(b)
			trigger.eventAdd(c)

			expect(trigger.eventReorder(0, 2)).toBe(true)
			expect(trigger.events.map((ev) => ev.id)).toEqual([b.id, c.id, a.id])

			// out of range indices are clamped rather than throwing
			expect(trigger.eventReorder(-5, 100)).toBe(true)
		})

		test('eventSetOptions updates the option and restarts the event', () => {
			const { trigger, bus, runMultipleActions } = createEnabledTrigger()
			const event = makeEvent('startup', { delay: 0 })
			trigger.eventAdd(event)

			expect(trigger.eventSetOptions(event.id, 'delay', 500)).toBe(true)
			expect(trigger.events[0].options.delay).toBe(500)

			bus.emit('startup')
			vi.advanceTimersByTime(499)
			expect(runMultipleActions).not.toHaveBeenCalled()
			vi.advanceTimersByTime(1)
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)

			expect(trigger.eventSetOptions('unknown', 'delay', 1)).toBe(false)
			expect(() => trigger.eventSetOptions(event.id, '__proto__', 1)).toThrow(/not allowed/)
		})

		test('eventHeadline sets the headline', () => {
			const { trigger } = createEnabledTrigger()
			const event = makeEvent('startup', { delay: 0 })
			trigger.eventAdd(event)

			expect(trigger.eventHeadline(event.id, 'My headline')).toBe(true)
			expect(trigger.events[0].headline).toBe('My headline')

			expect(trigger.eventHeadline('unknown', 'nope')).toBe(false)
		})
	})

	describe('toTriggerJSON', () => {
		test('describes enabled events and skips disabled ones', () => {
			const { trigger } = createTrigger()
			trigger.eventAdd(makeEvent('interval', { seconds: 30 }))
			trigger.eventAdd(makeEvent('startup', { delay: 0 }))
			trigger.eventAdd(makeEvent('button_press', {}))
			trigger.eventAdd(makeEvent('variable_changed', { variableId: 'internal:a' }))
			trigger.eventAdd(makeEvent('computer_locked', {}))
			trigger.eventAdd(makeEvent('something_unknown', {}))
			trigger.eventAdd(makeEvent('client_connect', { delay: 0 }, false)) // disabled

			const json = trigger.toTriggerJSON()
			expect(json.description).toBe(
				[
					'Every <strong>30 seconds</strong>',
					'Startup',
					'On any button press',
					'When <strong>$(internal:a)</strong> changes',
					'On computer becoming locked',
					'Unknown event',
				].join('<br />')
			)
		})

		test('reflects the enabled state and collection state', () => {
			const { trigger } = createTrigger()

			expect(trigger.toTriggerJSON()).toMatchObject({
				type: 'trigger',
				enabled: false,
				collectionEnabled: false,
				lastExecuted: null,
			})

			trigger.setCollectionEnabled(true)
			expect(trigger.toTriggerJSON().collectionEnabled).toBe(true)
		})
	})

	describe('client change events', () => {
		test('emits an add followed by update patches', () => {
			const mocks = createMockControlDependencies()
			const listener = vi.fn()
			mocks.deps.changeEvents.on('triggerChange', listener)

			const trigger = new ControlTrigger(mocks.deps, CONTROL_ID, null, false)
			trigger.start(true)
			vi.runAllTimers()

			expect(listener).toHaveBeenCalledWith(
				CONTROL_ID,
				expect.objectContaining({
					type: 'add',
					controlId: CONTROL_ID,
					info: expect.objectContaining({ name: 'New Trigger' }),
				})
			)

			listener.mockClear()
			trigger.optionsSetField({ key: 'name', value: 'Renamed' })

			expect(listener).toHaveBeenCalledWith(
				CONTROL_ID,
				expect.objectContaining({
					type: 'update',
					controlId: CONTROL_ID,
					patch: expect.arrayContaining([expect.objectContaining({ op: 'set', path: ['name'], value: 'Renamed' })]),
				})
			)
		})
	})

	describe('condition change events', () => {
		test('fires on a false to true transition for condition_true', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(false)

			trigger.eventAdd(makeEvent('condition_true', {}))
			vi.runAllTimers()
			runMultipleActions.mockClear()

			condition.mockReturnValue(true)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)

			// Staying true does not re-fire
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
			// Edges are detected from the cached values
			expect(condition).not.toHaveBeenCalledWith(true)

			// Falling does not fire a condition_true event
			condition.mockReturnValue(false)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)

			// But the next rise fires again
			condition.mockReturnValue(true)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(2)
		})

		test('fires on a true to false transition for condition_false', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(true)

			trigger.eventAdd(makeEvent('condition_false', {}))
			vi.runAllTimers()
			runMultipleActions.mockClear()

			condition.mockReturnValue(false)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
		})

		test('rapid flapping within the debounce window is coalesced', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(false)

			trigger.eventAdd(makeEvent('condition_true', {}))
			vi.runAllTimers()
			runMultipleActions.mockClear()

			// Many redraw requests in quick succession produce a single recheck
			condition.mockReturnValue(true)
			trigger.triggerInvalidation()
			trigger.triggerInvalidation()
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
		})

		test('enabling a trigger does not fire on a stale condition edge', () => {
			const { trigger, runMultipleActions } = createTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(false)

			trigger.eventAdd(makeEvent('condition_true', {}))
			vi.runAllTimers()

			// The condition becomes true while the trigger is disabled
			condition.mockReturnValue(true)

			trigger.optionsSetField({ key: 'enabled', value: true })
			trigger.setCollectionEnabled(true)
			vi.runAllTimers()

			expect(runMultipleActions).not.toHaveBeenCalled()

			// While a real falling and rising edge afterwards still fires
			condition.mockReturnValue(false)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			condition.mockReturnValue(true)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).toHaveBeenCalledTimes(1)
		})

		test('condition events are inert while the collection is disabled', () => {
			const { trigger, runMultipleActions } = createEnabledTrigger()
			const condition = vi.spyOn(trigger.entities, 'checkConditionValue').mockReturnValue(false)

			trigger.eventAdd(makeEvent('condition_true', {}))
			vi.runAllTimers()
			runMultipleActions.mockClear()

			trigger.setCollectionEnabled(false)
			vi.runAllTimers()

			condition.mockReturnValue(true)
			trigger.triggerInvalidation()
			vi.runAllTimers()
			expect(runMultipleActions).not.toHaveBeenCalled()
		})
	})

	describe('collections', () => {
		test('checkCollectionIdIsValid keeps a valid collection', () => {
			const storage: TriggerModel = {
				type: 'trigger',
				options: {
					name: 'My trigger',
					enabled: true,
					sortOrder: 0,
					notes: '',
					collectionId: 'col1',
					executionMode: 'concurrent',
				},
				actions: [],
				condition: [],
				events: [],
				localVariables: [],
			}
			const { trigger } = createTrigger(storage)

			expect(trigger.checkCollectionIdIsValid(new Set(['col1']))).toBe(false)
			expect(trigger.options.collectionId).toBe('col1')
		})

		test('checkCollectionIdIsValid clears an invalid collection and enables the trigger', () => {
			const storage: TriggerModel = {
				type: 'trigger',
				options: {
					name: 'My trigger',
					enabled: true,
					sortOrder: 0,
					notes: '',
					collectionId: 'col1',
					executionMode: 'concurrent',
				},
				actions: [],
				condition: [],
				events: [],
				localVariables: [],
			}
			const { trigger } = createTrigger(storage)

			expect(trigger.checkCollectionIdIsValid(new Set())).toBe(true)
			expect(trigger.options.collectionId).toBe(undefined)
			expect(trigger.toTriggerJSON().collectionEnabled).toBe(true)
		})
	})

	describe('destroy', () => {
		test('stops events, reports disabled, and informs clients', () => {
			const { trigger, bus, runMultipleActions, deps } = createEnabledTrigger()
			trigger.eventAdd(makeEvent('startup', { delay: 0 }))

			const changeListener = vi.fn()
			deps.changeEvents.on('triggerChange', changeListener)
			const enabledListener = vi.fn()
			bus.on('trigger_enabled', enabledListener)

			trigger.destroy()
			vi.runAllTimers()

			expect(enabledListener).toHaveBeenCalledWith(CONTROL_ID, false)
			expect(changeListener).toHaveBeenCalledWith(CONTROL_ID, { type: 'remove', controlId: CONTROL_ID })

			bus.emit('startup')
			bus.emitTick(1000, 1000_000)
			vi.runAllTimers()
			expect(runMultipleActions).not.toHaveBeenCalled()
		})
	})
})
