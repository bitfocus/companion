import { describe, expect, test } from 'vitest'
import { parseColorModePreference, resolveColorMode } from '../resolveColorMode.js'

describe('parseColorModePreference', () => {
	test.each([
		['light', 'light'],
		['dark', 'dark'],
		['system', 'system'],
		[null, 'system'],
		['purple', 'system'],
	] as const)('%s reads as %s', (raw, preference) => {
		expect(parseColorModePreference(raw)).toBe(preference)
	})
})

describe('resolveColorMode', () => {
	test('an explicit choice wins over the system', () => {
		expect(resolveColorMode('light', true, null)).toBe('light')
		expect(resolveColorMode('dark', false, null)).toBe('dark')
	})

	test('system follows the system', () => {
		expect(resolveColorMode('system', true, null)).toBe('dark')
		expect(resolveColorMode('system', false, null)).toBe('light')
	})

	test('a forced color mode wins over everything', () => {
		expect(resolveColorMode('light', false, 'dark')).toBe('dark')
		expect(resolveColorMode('system', false, 'dark')).toBe('dark')
		expect(resolveColorMode('dark', true, 'light')).toBe('light')
	})
})
