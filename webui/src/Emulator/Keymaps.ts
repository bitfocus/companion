export type KeyMap = Record<string | number, [number, number] | undefined>

/** A button of the emulator, as `[column, row]` */
export type EmulatorKeyTarget = readonly [column: number, row: number]

// Added last row for logitec controllers (PageUp, PageDown, F5, Escape, .)
export const keyboardKeymap: KeyMap = {
	Digit1: [0, 0],
	Digit2: [1, 0],
	Digit3: [2, 0],
	Digit4: [3, 0],
	Digit5: [4, 0],
	Digit6: [5, 0],
	Digit7: [6, 0],
	Digit8: [7, 0],
	Digit9: [8, 0],
	Digit0: [9, 0],
	KeyQ: [0, 1],
	KeyW: [1, 1],
	KeyE: [2, 1],
	KeyR: [3, 1],
	KeyT: [4, 1],
	KeyY: [5, 1],
	KeyU: [6, 1],
	KeyI: [7, 1],
	KeyO: [8, 1],
	KeyP: [9, 1],
	KeyA: [0, 2],
	KeyS: [1, 2],
	KeyD: [2, 2],
	KeyF: [3, 2],
	KeyG: [4, 2],
	KeyH: [5, 2],
	KeyJ: [6, 2],
	KeyK: [7, 2],
	KeyL: [8, 2],
	Semicolon: [9, 2],
	KeyZ: [0, 3],
	KeyX: [1, 3],
	KeyC: [2, 3],
	KeyV: [3, 3],
	KeyB: [4, 3],
	KeyN: [5, 3],
	KeyM: [6, 3],
	Comma: [7, 3],
	Period: [8, 3],
	Slash: [9, 3],
}

export const logitecKeymap: KeyMap = {
	33: [1, 0], // PageUp
	34: [2, 0], // PageDown
	190: [3, 0], // Period - Clashes with above
	116: [1, 1], // F5?
	27: [2, 1], // Escape
}

export const dsanMastercueKeymap: KeyMap = {
	37: [1, 0], // ArrowLeft
	39: [2, 0], // ArrowRight
	66: [3, 0], // KeyB - Clashes with above
}

export interface EmulatorKeyEvent {
	code: string
	keyCode: number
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
	keyDown(keymap: KeyMap, e: EmulatorKeyEvent): EmulatorKeyTarget | null {
		// A shortcut, such as ctrl+1 to change tab, isn't meant for the emulator
		// A fresh keydown of a held key means its keyup was missed (eg released in another window), so press again
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null

		const target = keymap[e.code] ?? keymap[e.keyCode]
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
