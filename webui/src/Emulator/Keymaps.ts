import type { EmulatorConfig } from '@companion-app/shared/Model/Common.js'

/** A button of the emulator, as `[column, row]` */
export type EmulatorKeyTarget = readonly [column: number, row: number]

/** The buttons each key presses, by `KeyboardEvent.code` */
export type EmulatorKeymap = ReadonlyMap<string, EmulatorKeyTarget>

const KEYBOARD_GRID_ROWS = [
	['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'],
	['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
	['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
	['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
]

const CLICKER_KEYS: Record<string, EmulatorKeyTarget> = {
	// Logitech R400
	PageUp: [1, 0],
	PageDown: [2, 0],
	Period: [3, 0],
	F5: [1, 1],
	Escape: [2, 1],
	// DSan Mastercue
	ArrowLeft: [1, 0],
	ArrowRight: [2, 0],
	KeyB: [3, 0],
}

/** The keymap of an emulator. The remotes take priority over the keyboard grid */
export function buildEmulatorKeymap(
	config: Pick<EmulatorConfig, 'emulator_keyboard_grid_enable' | 'emulator_control_enable'>
): EmulatorKeymap {
	const keymap = new Map<string, EmulatorKeyTarget>()

	if (config.emulator_keyboard_grid_enable) {
		KEYBOARD_GRID_ROWS.forEach((codes, row) => {
			codes.forEach((code, column) => keymap.set(code, [column, row]))
		})
	}

	if (config.emulator_control_enable) {
		for (const [code, target] of Object.entries(CLICKER_KEYS)) keymap.set(code, target)
	}

	return keymap
}

export interface EmulatorKeyEvent {
	code: string
	repeat: boolean
	ctrlKey: boolean
	metaKey: boolean
	altKey: boolean
}

/**
 * Tracks the buttons held down by keys, so that releasing a key releases the button its press pressed, even if the
 * keymap has changed since
 */
export class EmulatorKeyTracker {
	readonly #held = new Map<string, EmulatorKeyTarget>()

	/** The button a keydown presses, or null if it presses nothing */
	keyDown(keymap: EmulatorKeymap, e: EmulatorKeyEvent): EmulatorKeyTarget | null {
		// A shortcut, such as ctrl+1 to change tab, isn't meant for the emulator
		// A fresh keydown of a held key means its keyup was missed (eg released in another window), so press again
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null

		const target = keymap.get(e.code)
		if (!target) return null

		this.#held.set(e.code, target)
		return target
	}

	/** The button a keyup releases, or null if its keydown didn't press one */
	keyUp(e: Pick<EmulatorKeyEvent, 'code'>): EmulatorKeyTarget | null {
		const target = this.#held.get(e.code)
		if (!target) return null

		this.#held.delete(e.code)
		return target
	}
}
