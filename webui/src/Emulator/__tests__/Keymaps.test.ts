import { describe, expect, it } from 'vitest'
import type { EmulatorKeyMapping } from '@companion-app/shared/Model/Common.js'
import { buildEmulatorKeymap, EmulatorKeyTracker, isEmulatorKey, type EmulatorKeyEvent } from '../Keymaps.js'

function config(
	grid: boolean,
	clickers: boolean,
	mappings: EmulatorKeyMapping[]
): Parameters<typeof buildEmulatorKeymap>[0] {
	return {
		emulator_keyboard_grid_enable: grid,
		emulator_control_enable: clickers,
		emulator_key_mappings: mappings,
	}
}

function key(code: string, extra: Partial<EmulatorKeyEvent> = {}): EmulatorKeyEvent {
	return { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...extra }
}

describe('buildEmulatorKeymap', () => {
	it('maps the keyboard grid', () => {
		const keymap = buildEmulatorKeymap(config(true, false, []))
		expect(keymap.get('Digit1')).toEqual([0, 0])
		expect(keymap.get('Digit0')).toEqual([9, 0])
		expect(keymap.get('KeyQ')).toEqual([0, 1])
		expect(keymap.get('Semicolon')).toEqual([9, 2])
		expect(keymap.get('Slash')).toEqual([9, 3])
		expect(keymap.get('PageDown')).toBeUndefined()
	})

	it('is empty with everything disabled', () => {
		expect(buildEmulatorKeymap(config(false, false, [])).size).toBe(0)
	})

	it('maps the clicker keys over the grid', () => {
		const keymap = buildEmulatorKeymap(config(true, true, []))
		expect(keymap.get('PageDown')).toEqual([2, 0])
		expect(keymap.get('ArrowLeft')).toEqual([1, 0])
		// These clash with the grid, and the remotes win
		expect(keymap.get('Period')).toEqual([3, 0])
		expect(keymap.get('KeyB')).toEqual([3, 0])
		// The rest of the grid is unaffected
		expect(keymap.get('KeyQ')).toEqual([0, 1])
	})

	it('maps clicker keys without the grid', () => {
		const keymap = buildEmulatorKeymap(config(false, true, []))
		expect(keymap.get('F5')).toEqual([1, 1])
		expect(keymap.get('KeyQ')).toBeUndefined()
	})

	it('maps custom keys over everything else', () => {
		const keymap = buildEmulatorKeymap(
			config(true, true, [
				{ code: 'KeyQ', row: 3, column: 5 },
				{ code: 'PageDown', row: 1, column: 7 },
				{ code: 'Space', row: 0, column: 0 },
			])
		)
		expect(keymap.get('KeyQ')).toEqual([5, 3])
		expect(keymap.get('PageDown')).toEqual([7, 1])
		expect(keymap.get('Space')).toEqual([0, 0])
	})

	it('uses the mapping nearest the top left for a key mapped twice, whatever their order', () => {
		const a = { code: 'Space', row: 2, column: 0 }
		const b = { code: 'Space', row: 1, column: 3 }
		const c = { code: 'Space', row: 1, column: 2 }
		expect(buildEmulatorKeymap(config(false, false, [a, b, c])).get('Space')).toEqual([2, 1])
		expect(buildEmulatorKeymap(config(false, false, [c, b, a])).get('Space')).toEqual([2, 1])
	})

	it('skips incomplete or invalid custom mappings', () => {
		const keymap = buildEmulatorKeymap(
			config(false, false, [
				{ code: null, row: 1, column: 1 },
				{ code: '', row: 1, column: 1 },
				{ code: 'KeyA', row: null, column: 1 },
				{ code: 'KeyB', row: 1, column: -1 },
				{ code: 'KeyC', row: 1.5, column: 1 },
				null as unknown as EmulatorKeyMapping,
			])
		)
		expect(keymap.size).toBe(0)
	})

	it('a skipped mapping does not hide a later one for the same key', () => {
		const keymap = buildEmulatorKeymap(
			config(false, false, [
				{ code: 'KeyA', row: null, column: 1 },
				{ code: 'KeyA', row: 2, column: 1 },
			])
		)
		expect(keymap.get('KeyA')).toEqual([1, 2])
	})

	it('ignores mappings which are not an array', () => {
		const keymap = buildEmulatorKeymap(config(false, false, 'bad' as unknown as EmulatorKeyMapping[]))
		expect(keymap.size).toBe(0)
	})
})

describe('isEmulatorKey', () => {
	const keymap = buildEmulatorKeymap(config(false, false, [{ code: 'F5', row: 0, column: 0 }]))

	it('is a mapped key, including its auto-repeat', () => {
		expect(isEmulatorKey(keymap, key('F5'))).toBe(true)
		expect(isEmulatorKey(keymap, key('F5', { repeat: true }))).toBe(true)
	})

	it('is not an unmapped key, or a shortcut', () => {
		expect(isEmulatorKey(keymap, key('F6'))).toBe(false)
		expect(isEmulatorKey(keymap, key('F5', { ctrlKey: true }))).toBe(false)
	})
})

describe('EmulatorKeyTracker', () => {
	const keymap = buildEmulatorKeymap(config(true, false, []))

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
		const newKeymap = buildEmulatorKeymap(config(true, true, []))
		expect(tracker.keyDown(newKeymap, key('KeyB'))).toEqual([3, 0])
		expect(tracker.keyUp(key('KeyB'))).toEqual([3, 0])
	})

	it('releases the button pressed, even after the keymap changes', () => {
		const tracker = new EmulatorKeyTracker()
		expect(tracker.keyDown(keymap, key('KeyQ'))).toEqual([0, 1])

		const newKeymap = buildEmulatorKeymap(config(false, false, [{ code: 'KeyQ', row: 3, column: 3 }]))
		expect(tracker.keyDown(newKeymap, key('KeyW'))).toBeNull()
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
		expect(tracker.keyDown(newKeymap, key('KeyQ'))).toEqual([3, 3])
	})

	it('tracks several held keys', () => {
		const tracker = new EmulatorKeyTracker()
		tracker.keyDown(keymap, key('KeyQ'))
		tracker.keyDown(keymap, key('KeyW'))
		expect(tracker.keyUp(key('KeyW'))).toEqual([1, 1])
		expect(tracker.keyUp(key('KeyQ'))).toEqual([0, 1])
	})
})
