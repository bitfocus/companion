import { describe, expect, test } from 'vitest'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import {
	applyConfigPanelOverlay,
	ConfigPanelSessionState,
	sanitiseConfigPanelUpdate,
} from '../../../lib/Instance/Connection/ConfigPanelOverlay.js'

const fields: SomeCompanionInputField[] = [
	{ id: 'info', type: 'static-text', label: '', value: '' },
	{ id: 'device', type: 'dropdown', label: 'Device', choices: [], default: '', dynamicChoices: 'waiting' },
	{ id: 'inputs', type: 'multidropdown', label: 'Inputs', choices: [], default: [], dynamicChoices: 'waiting' },
	{ id: 'mode', type: 'dropdown', label: 'Mode', choices: [], default: '' },
	{ id: 'host', type: 'textinput', label: 'Host', default: '' },
	{ id: 'rescan', type: 'button', label: 'Rescan', disabledWhileDirty: false, pressState: 'unavailable' },
] as SomeCompanionInputField[]

describe('sanitiseConfigPanelUpdate', () => {
	test('keeps choices for dynamic dropdowns and text for static-text', () => {
		const result = sanitiseConfigPanelUpdate(fields, {
			sessionId: 1,
			choices: { device: [{ id: 'a', label: 'A' }], inputs: [] },
			text: { info: 'Found 1' },
			buttons: null,
		})

		expect(result.choices).toEqual(
			new Map<string, any>([
				['device', [{ id: 'a', label: 'A' }]],
				['inputs', []],
			])
		)
		expect(result.text).toEqual(new Map([['info', 'Found 1']]))
		expect(result.rejectedIds).toEqual([])
	})

	test('rejects fields which are not dynamic, missing, or of the wrong type', () => {
		const result = sanitiseConfigPanelUpdate(fields, {
			sessionId: 1,
			choices: { mode: [], host: [], missing: [], info: [], device: 'nope' as any },
			text: { device: 'text', missing: 'text', info: 5 as any },
			buttons: null,
		})

		expect(result.choices.size).toBe(0)
		expect(result.text.size).toBe(0)
		expect(result.rejectedIds).toEqual(['mode', 'host', 'missing', 'info', 'device', 'device', 'missing', 'info'])
	})

	test('drops malformed choices, keeping the valid ones', () => {
		const result = sanitiseConfigPanelUpdate(fields, {
			sessionId: 1,
			choices: {
				device: [
					{ id: 'a', label: 'A' },
					{ id: 2, label: 'Two', disabled: true },
					{ id: {}, label: 'Bad id' },
					{ id: 'b' },
					null,
				] as any,
			},
			text: {},
			buttons: null,
		})

		expect(result.choices.get('device')).toEqual([
			{ id: 'a', label: 'A' },
			{ id: 2, label: 'Two', disabled: true },
		])
	})
})

describe('ConfigPanelSessionState', () => {
	test('has no overlay until a session starts', () => {
		const state = new ConfigPanelSessionState(fields)

		expect(state.overlay).toBeNull()
		expect(state.applyUpdate({ sessionId: 1, choices: {}, text: { info: 'x' }, buttons: null })).toEqual({
			changed: false,
			rejectedIds: [],
		})
	})

	test('starts one session at a time, each with a new id', () => {
		const state = new ConfigPanelSessionState(fields)

		expect(state.start()).toBe(1)
		expect(state.start()).toBeNull()
		expect(state.stop()).toBe(1)
		expect(state.stop()).toBeNull()
		expect(state.start()).toBe(2)
	})

	test('forgets a session which failed to start, but not a newer one', () => {
		const state = new ConfigPanelSessionState(fields)
		const failedId = state.start()!

		expect(state.abandon(failedId)).toBe(true)
		expect(state.overlay).toBeNull()

		const newId = state.start()!
		expect(state.abandon(failedId)).toBe(false)
		expect(state.overlay).not.toBeNull()
		expect(state.stop()).toBe(newId)
	})

	test('collects the updates of the running session, replacing each field', () => {
		const state = new ConfigPanelSessionState(fields)
		const id = state.start()!

		expect(
			state.applyUpdate({ sessionId: id, choices: { device: [{ id: 'a', label: 'A' }] }, text: {}, buttons: null })
		).toEqual({
			changed: true,
			rejectedIds: [],
		})
		state.applyUpdate({
			sessionId: id,
			choices: { device: [{ id: 'b', label: 'B' }] },
			text: { info: 'Hi' },
			buttons: null,
		})

		expect(state.overlay?.choices).toEqual(new Map([['device', [{ id: 'b', label: 'B' }]]]))
		expect(state.overlay?.text).toEqual(new Map([['info', 'Hi']]))
	})

	test('reports an update with nothing valid as unchanged', () => {
		const state = new ConfigPanelSessionState(fields)
		const id = state.start()!

		expect(state.applyUpdate({ sessionId: id, choices: { mode: [] }, text: {}, buttons: null })).toEqual({
			changed: false,
			rejectedIds: ['mode'],
		})
	})

	test('drops an update from a session which has been stopped', () => {
		const state = new ConfigPanelSessionState(fields)
		const oldId = state.start()!
		state.applyUpdate({ sessionId: oldId, choices: {}, text: { info: 'old' }, buttons: null })
		state.stop()
		state.start()

		// Sent by the old session before it was stopped, but arrived after the new one started
		expect(state.applyUpdate({ sessionId: oldId, choices: {}, text: { info: 'stale' }, buttons: null }).changed).toBe(
			false
		)
		expect(state.overlay?.text.size).toBe(0)
	})
})

describe('applyConfigPanelOverlay', () => {
	test('returns the fields unchanged without a session', () => {
		expect(applyConfigPanelOverlay(fields, null)).toBe(fields)
	})

	test('shows the provided choices as ready, and leaves the rest waiting', () => {
		const result = applyConfigPanelOverlay(fields, {
			choices: new Map([['device', [{ id: 'a', label: 'A' }]]]),
			text: new Map(),
			buttons: new Set(),
			runningButtons: new Set(),
		})

		expect(result.find((f) => f.id === 'device')).toMatchObject({
			choices: [{ id: 'a', label: 'A' }],
			dynamicChoices: 'ready',
		})
		expect(result.find((f) => f.id === 'inputs')).toMatchObject({ choices: [], dynamicChoices: 'waiting' })
	})

	test('shows an empty list of choices as ready', () => {
		const result = applyConfigPanelOverlay(fields, {
			choices: new Map([['inputs', []]]),
			text: new Map(),
			buttons: new Set(),
			runningButtons: new Set(),
		})

		expect(result.find((f) => f.id === 'inputs')).toMatchObject({ choices: [], dynamicChoices: 'ready' })
	})

	test('replaces the text of static-text fields, including with an empty string', () => {
		const withText = applyConfigPanelOverlay(fields, {
			choices: new Map(),
			text: new Map([['info', 'Found 2']]),
			buttons: new Set(),
			runningButtons: new Set(),
		})
		expect(withText.find((f) => f.id === 'info')).toMatchObject({ value: 'Found 2' })

		const withEmpty = applyConfigPanelOverlay(withText, {
			choices: new Map(),
			text: new Map([['info', '']]),
			buttons: new Set(),
			runningButtons: new Set(),
		})
		expect(withEmpty.find((f) => f.id === 'info')).toMatchObject({ value: '' })
	})

	test('does not change the choices of a static dropdown', () => {
		const result = applyConfigPanelOverlay(fields, {
			choices: new Map([['mode', [{ id: 'x', label: 'X' }]]]),
			text: new Map(),
			buttons: new Set(),
			runningButtons: new Set(),
		})

		expect(result.find((f) => f.id === 'mode')).toBe(fields.find((f) => f.id === 'mode'))
	})
})

describe('config panel buttons', () => {
	test('sanitise: keeps the ids of button fields, and leaves the buttons unchanged when not sent', () => {
		const result = sanitiseConfigPanelUpdate(fields, {
			sessionId: 1,
			choices: {},
			text: {},
			buttons: ['rescan', 'host', 'missing', 5 as any],
		})

		expect(result.buttons).toEqual(new Set(['rescan']))
		expect(result.rejectedIds).toEqual(['host', 'missing', '5'])

		expect(sanitiseConfigPanelUpdate(fields, { sessionId: 1, choices: {}, text: {}, buttons: null }).buttons).toBeNull()
	})

	test('session: replaces the buttons with each list sent', () => {
		const state = new ConfigPanelSessionState(fields)
		const id = state.start()!

		expect(state.applyUpdate({ sessionId: id, choices: {}, text: {}, buttons: ['rescan'] })).toEqual({
			changed: true,
			rejectedIds: [],
		})
		expect(state.overlay?.buttons).toEqual(new Set(['rescan']))

		state.applyUpdate({ sessionId: id, choices: {}, text: { info: 'x' }, buttons: null })
		expect(state.overlay?.buttons).toEqual(new Set(['rescan']))

		state.applyUpdate({ sessionId: id, choices: {}, text: {}, buttons: [] })
		expect(state.overlay?.buttons).toEqual(new Set())
	})

	test('session: a button can be pressed once it has a handler, and only once at a time', () => {
		const state = new ConfigPanelSessionState(fields)
		expect(state.beginPress('rescan')).toBeNull()

		const id = state.start()!
		expect(state.beginPress('rescan')).toBeNull()

		state.applyUpdate({ sessionId: id, choices: {}, text: {}, buttons: ['rescan'] })
		expect(state.beginPress('rescan')?.sessionId).toBe(id)
		expect(state.overlay?.runningButtons).toEqual(new Set(['rescan']))
		expect(state.beginPress('rescan')).toBeNull()

		expect(state.endPress(id, 'rescan')).toBe(true)
		expect(state.overlay?.runningButtons).toEqual(new Set())
		expect(state.endPress(id, 'rescan')).toBe(false)
		expect(state.beginPress('rescan')?.sessionId).toBe(id)
	})

	test('session: a press waits on the session, which aborts it when stopped or abandoned', () => {
		const state = new ConfigPanelSessionState(fields)
		const id = state.start()!
		state.applyUpdate({ sessionId: id, choices: {}, text: {}, buttons: ['rescan'] })
		const stopped = state.beginPress('rescan')!

		expect(stopped.sessionEnded.aborted).toBe(false)
		state.stop()
		expect(stopped.sessionEnded.aborted).toBe(true)

		const failedId = state.start()!
		state.applyUpdate({ sessionId: failedId, choices: {}, text: {}, buttons: ['rescan'] })
		const abandoned = state.beginPress('rescan')!
		state.abandon(failedId)
		expect(abandoned.sessionEnded.aborted).toBe(true)
	})

	test('session: ending a press of a session which has been stopped changes nothing', () => {
		const state = new ConfigPanelSessionState(fields)
		const oldId = state.start()!
		state.applyUpdate({ sessionId: oldId, choices: {}, text: {}, buttons: ['rescan'] })
		state.beginPress('rescan')
		state.stop()

		const newId = state.start()!
		state.applyUpdate({ sessionId: newId, choices: {}, text: {}, buttons: ['rescan'] })
		state.beginPress('rescan')

		expect(state.endPress(oldId, 'rescan')).toBe(false)
		expect(state.overlay?.runningButtons).toEqual(new Set(['rescan']))
	})

	test('overlay: shows a button as ready once it has a handler, and running during a press', () => {
		const overlay = (buttons: string[], runningButtons: string[]) => ({
			choices: new Map(),
			text: new Map(),
			buttons: new Set(buttons),
			runningButtons: new Set(runningButtons),
		})
		const pressState = (result: SomeCompanionInputField[]) => {
			const field = result.find((f) => f.id === 'rescan')
			return field?.type === 'button' ? field.pressState : undefined
		}

		expect(pressState(applyConfigPanelOverlay(fields, null))).toBe('unavailable')
		expect(pressState(applyConfigPanelOverlay(fields, overlay([], [])))).toBe('unavailable')
		expect(pressState(applyConfigPanelOverlay(fields, overlay(['rescan'], [])))).toBe('ready')
		expect(pressState(applyConfigPanelOverlay(fields, overlay(['rescan'], ['rescan'])))).toBe('running')
		// A press keeps running after its handler is removed
		expect(pressState(applyConfigPanelOverlay(fields, overlay([], ['rescan'])))).toBe('running')
	})
})
