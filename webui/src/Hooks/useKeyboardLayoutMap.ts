import { useEffect, useState } from 'react'
import type { KeyboardLayoutMap } from '~/Components/KeyboardKeyCodes.js'

interface NavigatorKeyboard extends Partial<EventTarget> {
	getLayoutMap(): Promise<KeyboardLayoutMap>
}

/** The characters the keys type in the user's layout, or null when the browser can't tell us */
export function useKeyboardLayoutMap(): KeyboardLayoutMap | null {
	const [layoutMap, setLayoutMap] = useState<KeyboardLayoutMap | null>(null)

	useEffect(() => {
		// Only chromium has the Keyboard API, and it can be blocked (eg in an iframe)
		const keyboard = (navigator as Navigator & { keyboard?: NavigatorKeyboard }).keyboard
		if (!keyboard) return

		let cancelled = false
		const load = () => {
			keyboard
				.getLayoutMap()
				.then((map) => {
					if (!cancelled) setLayoutMap(map)
				})
				.catch(() => {
					if (!cancelled) setLayoutMap(null)
				})
		}

		// Read afresh, rather than cached, as the layout can be changed at any time
		load()
		// The spec has an event for the layout changing, but not every browser fires it
		keyboard.addEventListener?.('layoutchange', load)
		return () => {
			cancelled = true
			keyboard.removeEventListener?.('layoutchange', load)
		}
	}, [])

	return layoutMap
}
