import { action, autorun, computed, makeObservable, observable } from 'mobx'
import { useLayoutEffect } from 'react'
import { safeGetLocalStorage, safeSetLocalStorage } from '~/Helpers/SafeStorage.js'
import {
	COLOR_MODE_STORAGE_KEY,
	parseColorModePreference,
	resolveColorMode,
	type ColorModePreference,
	type ResolvedColorMode,
} from './resolveColorMode.js'

export type { ResolvedColorMode, ColorModePreference } from './resolveColorMode.js'

const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

class ColorModeStore {
	preference: ColorModePreference
	systemPrefersDark: boolean
	/** Number of mounted pages that always show dark mode */
	forceDarkCount = 0

	constructor() {
		this.preference = parseColorModePreference(safeGetLocalStorage(COLOR_MODE_STORAGE_KEY))

		// Absent only outside a browser (jsdom in tests), where there is no system setting to follow
		const systemQuery = typeof window.matchMedia === 'function' ? window.matchMedia(SYSTEM_DARK_QUERY) : null
		this.systemPrefersDark = systemQuery?.matches ?? false

		makeObservable(this, {
			preference: observable,
			systemPrefersDark: observable,
			forceDarkCount: observable,
			resolved: computed,
			setPreference: action,
			pushForceDark: action,
			popForceDark: action,
		})

		systemQuery?.addEventListener(
			'change',
			action((e: MediaQueryListEvent) => {
				this.systemPrefersDark = e.matches
			})
		)

		// Another tab changed the choice
		window.addEventListener(
			'storage',
			action((e: StorageEvent) => {
				if (e.key === COLOR_MODE_STORAGE_KEY) this.preference = parseColorModePreference(e.newValue)
			})
		)

		autorun(() => applyColorMode(this.resolved))
	}

	get resolved(): ResolvedColorMode {
		return resolveColorMode(this.preference, this.systemPrefersDark, this.forceDarkCount > 0 ? 'dark' : null)
	}

	setPreference(preference: ColorModePreference): void {
		this.preference = preference
		safeSetLocalStorage(COLOR_MODE_STORAGE_KEY, preference)
	}

	pushForceDark(): void {
		this.forceDarkCount++
	}

	popForceDark(): void {
		this.forceDarkCount--
	}
}

/** Show a color mode: the tokens follow `data-theme` (named as the user guide, built with Docusaurus, sets it, so both can share tokens), and `color-scheme` gives native controls and scrollbars the same */
function applyColorMode(mode: ResolvedColorMode): void {
	const root = document.documentElement
	root.dataset.theme = mode
	root.style.colorScheme = mode

	// The browser chrome (mobile address bar, PWA title bar) matches the app frame
	const frameColour = getComputedStyle(root).getPropertyValue('--color-app-frame-bg').trim()
	if (frameColour) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', frameColour)
}

export const colorModeStore = new ColorModeStore()

/** Always show dark mode while the calling page is mounted, whatever the user chose */
export function useForceDarkMode(): void {
	useLayoutEffect(() => {
		colorModeStore.pushForceDark()
		return () => colorModeStore.popForceDark()
	}, [])
}
