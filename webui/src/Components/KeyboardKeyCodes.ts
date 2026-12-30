/** `KeyboardEvent.code`s which can be picked from a list. Modifier keys are left out, as they can't press anything */
export const KEYBOARD_KEY_CODES: readonly string[] = [
	...'1234567890'.split('').map((c) => `Digit${c}`),
	...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`),
	'Minus',
	'Equal',
	'BracketLeft',
	'BracketRight',
	'Backslash',
	'Semicolon',
	'Quote',
	'Backquote',
	'Comma',
	'Period',
	'Slash',
	'IntlBackslash',
	'Space',
	'Enter',
	'Tab',
	'Backspace',
	'Escape',
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'PageUp',
	'PageDown',
	'Home',
	'End',
	'Insert',
	'Delete',
	...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
	...'0123456789'.split('').map((c) => `Numpad${c}`),
	'NumpadAdd',
	'NumpadSubtract',
	'NumpadMultiply',
	'NumpadDivide',
	'NumpadDecimal',
	'NumpadEnter',
	'MediaPlayPause',
	'MediaStop',
	'MediaTrackNext',
	'MediaTrackPrevious',
	'AudioVolumeUp',
	'AudioVolumeDown',
	'AudioVolumeMute',
	'BrowserBack',
	'BrowserForward',
]

const SPECIAL_LABELS: Record<string, string> = {
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→',
	PageUp: 'Page Up',
	PageDown: 'Page Down',
	Escape: 'Esc',
	IntlBackslash: 'Intl \\',
	NumpadAdd: 'Numpad +',
	NumpadSubtract: 'Numpad -',
	NumpadMultiply: 'Numpad *',
	NumpadDivide: 'Numpad /',
	NumpadDecimal: 'Numpad .',
}

/** The characters printed on a key in the user's layout, from `navigator.keyboard.getLayoutMap()` */
export type KeyboardLayoutMap = ReadonlyMap<string, string>

/** A label for a `KeyboardEvent.code`: the character it types in the user's layout if known, else a tidied name */
export function keyboardKeyLabel(code: string, layout: KeyboardLayoutMap | null): string {
	const typed = layout?.get(code)
	if (typed && typed.trim()) return typed.toUpperCase()

	const special = SPECIAL_LABELS[code]
	if (special) return special

	const match = /^(?:Key|Digit)(.)$/.exec(code)
	if (match) return match[1]

	const numpad = /^Numpad(\d)$/.exec(code)
	if (numpad) return `Numpad ${numpad[1]}`

	// Split camel case: 'MediaPlayPause' -> 'Media Play Pause'
	return code.replace(/([a-z])([A-Z])/g, '$1 $2')
}
