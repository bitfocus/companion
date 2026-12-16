/** What the user chose. `system` follows the operating system's light/dark setting, live */
export type ColorModePreference = 'system' | 'light' | 'dark'
/** The color mode actually shown */
export type ResolvedColorMode = 'light' | 'dark'

/**
 * Where the choice is kept: per browser, so each station can differ, and so it can be read before the app loads.
 * The inline script in index.html reads the same key, to apply the color mode before first paint.
 */
export const COLOR_MODE_STORAGE_KEY = 'companion_color_mode'

export function parseColorModePreference(raw: string | null): ColorModePreference {
	return raw === 'light' || raw === 'dark' ? raw : 'system'
}

/** `forced` is set by a page that always shows one color mode (the emulator and tablet views), whatever the choice */
export function resolveColorMode(
	preference: ColorModePreference,
	systemPrefersDark: boolean,
	forced: ResolvedColorMode | null
): ResolvedColorMode {
	if (forced) return forced
	if (preference === 'system') return systemPrefersDark ? 'dark' : 'light'
	return preference
}
