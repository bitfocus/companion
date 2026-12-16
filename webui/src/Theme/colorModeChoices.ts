import { faDesktop, faMoon, faSun, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import type { ColorModePreference } from './ColorModeState.js'

export interface ColorModeChoice {
	id: ColorModePreference
	label: string
	icon: IconDefinition
	description: string
}

/** The color mode choices, in the order every picker offers them */
export const COLOR_MODE_CHOICES: readonly ColorModeChoice[] = [
	{ id: 'system', label: 'System', icon: faDesktop, description: "Follow this device's light or dark setting" },
	{ id: 'light', label: 'Light', icon: faSun, description: 'Always use light mode' },
	{ id: 'dark', label: 'Dark', icon: faMoon, description: 'Always use dark mode' },
]
