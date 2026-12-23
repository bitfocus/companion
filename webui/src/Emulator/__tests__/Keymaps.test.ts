import { describe, expect, it } from 'vitest'
import { EmulatorKeyTracker, keyboardKeymap, logitecKeymap, type EmulatorKeyEvent } from '../Keymaps.js'

function key(code: string, extra: Partial<EmulatorKeyEvent> = {}): EmulatorKeyEvent {
	return { code, keyCode: 0, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...extra }
}

describe('EmulatorKeyTracker', () => {
	const keymap = keyboardKeymap

	it('presses and releases a button', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyUp(key('KeyQ'))).toBeNull()
	})

	it('looks up a key by keyCode when its code is not mapped', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(logitecKeymap, key('PageDown', { keyCode: 34 }))).toEqual([2, 0])
		expect(tracker.keyUp(key('PageDown'))).toEqual([2, 0])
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
		const newKeymap = { ...keyboardKeymap, KeyB: [3, 0] as [number, number] }
		expect(tracker.keyDown(newKeymap, key('KeyB'))).toEqual([3, 0])
		expect(tracker.keyUp(key('KeyB'))).toEqual([3, 0])
	})

	it('releases the button pressed, even after the keymap changes', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyB'))).toEqual([4, 3])

		const newKeymap = { ...keyboardKeymap, KeyB: [3, 0] as [number, number] }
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
