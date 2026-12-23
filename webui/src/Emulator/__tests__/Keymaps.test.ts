import { describe, expect, it } from 'vitest'
import { buildEmulatorKeymap, EmulatorKeyTracker, type EmulatorKeyEvent } from '../Keymaps.js'

function config(grid: boolean, remotes: boolean): Parameters<typeof buildEmulatorKeymap>[0] {
	return { emulator_keyboard_grid_enable: grid, emulator_control_enable: remotes }
}

function key(code: string, extra: Partial<EmulatorKeyEvent> = {}): EmulatorKeyEvent {
	return { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...extra }
}

describe('buildEmulatorKeymap', () => {
	it('maps the keyboard grid', () => {
		const keymap = buildEmulatorKeymap(config(true, false))
		expect(keymap.get('Digit1')).toEqual([0, 0])
		expect(keymap.get('Digit0')).toEqual([9, 0])
		expect(keymap.get('KeyQ')).toEqual([0, 1])
		expect(keymap.get('Semicolon')).toEqual([9, 2])
		expect(keymap.get('Slash')).toEqual([9, 3])
		expect(keymap.get('Period')).toEqual([8, 3])
		expect(keymap.get('PageDown')).toBeUndefined()
	})

	it('is empty with everything disabled', () => {
		expect(buildEmulatorKeymap(config(false, false)).size).toBe(0)
	})

	it('maps the remote keys without the grid', () => {
		const keymap = buildEmulatorKeymap(config(false, true))
		expect(keymap.get('F5')).toEqual([1, 1])
		expect(keymap.get('KeyQ')).toBeUndefined()
	})

	it('maps the remote keys over the grid', () => {
		const keymap = buildEmulatorKeymap(config(true, true))
		expect(keymap.get('PageDown')).toEqual([2, 0])
		expect(keymap.get('F5')).toEqual([1, 1])
		expect(keymap.get('ArrowLeft')).toEqual([1, 0])
		// These clash with the grid, and the remotes win
		expect(keymap.get('Period')).toEqual([3, 0])
		expect(keymap.get('KeyB')).toEqual([3, 0])
		// The rest of the grid is unaffected
		expect(keymap.get('KeyQ')).toEqual([0, 1])
	})
})

describe('EmulatorKeyTracker', () => {
	const keymap = buildEmulatorKeymap(config(true, false))

	it('presses and releases a button', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyUp(key('KeyQ'))).toBeNull()
	})

	it('ignores unmapped keys', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('F12'))).toBeNull()
		expect(tracker.keyUp(key('F12'))).toBeNull()
	})

	it.each(['ctrlKey', 'metaKey', 'altKey'] as const)('ignores a key pressed with %s, and its release', (modifier) => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('Digit1', { [modifier]: true }))).toBeNull()
		expect(tracker.keyUp(key('Digit1'))).toBeNull()
	})

	it('ignores auto-repeat', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyDown(keymap, key('KeyQ', { repeat: true }))).toBeNull()
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
	})

	it('presses again when a keyup was missed', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyB'))).toEqual([4, 3])

		// Released in another window, then pressed again after the keymap changed
		const newKeymap = buildEmulatorKeymap(config(true, true))
		expect(tracker.keyDown(newKeymap, key('KeyB'))).toEqual([3, 0])
		expect(tracker.keyUp(key('KeyB'))).toEqual([3, 0])
	})

	it('releases the button pressed, even after the keymap changes', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyB'))).toEqual([4, 3])

		const newKeymap = buildEmulatorKeymap(config(true, true))
		expect(tracker.keyUp(key('KeyB'))).toEqual([4, 3])
		expect(tracker.keyDown(newKeymap, key('KeyB'))).toEqual([3, 0])
	})

	it('tracks several held keys', () => {
		const tracker = new EmulatorKeyTracker()
		tracker.keyDown(keymap, key('KeyQ'))
		tracker.keyDown(keymap, key('KeyW'))
		expect(tracker.keyUp(key('KeyW'))).toEqual([1, 1])
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
	})
})
