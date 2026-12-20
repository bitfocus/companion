import { describe, expect, test } from 'vitest'
import type { CompanionInputFieldNumberExtended } from '@companion-app/shared/Model/Options.js'
import { translateSatelliteConfigFields } from '../../../lib/Service/Satellite/SatelliteConfigFields.js'

describe('translateSatelliteConfigFields', () => {
	test.each(['__proto__', 'constructor', 'prototype'])('drops a field with the id %s', (id) => {
		const result = translateSatelliteConfigFields([
			{ id, label: 'Bad', type: 'checkbox' },
			{ id: 'ok', label: 'Good', type: 'checkbox' },
		])
		expect(result.map((f) => f.id)).toEqual(['ok'])
	})

	test('normalises -Infinity min to no limit and sets showMinAsNegativeInfinity', () => {
		const result = translateSatelliteConfigFields([
			{ id: 'f', label: 'F', type: 'number', min: -Infinity, max: 10 },
			{ id: 'ok', label: 'Ok', type: 'number', min: 1, max: 10 },
		])

		const modified = result.find((f) => f.id === 'f') as CompanionInputFieldNumberExtended | undefined
		expect(modified).toBeDefined()
		expect(modified?.min).toBeUndefined()
		expect(modified?.showMinAsNegativeInfinity).toBe(true)

		const ok = result.find((f) => f.id === 'ok') as CompanionInputFieldNumberExtended | undefined
		expect(ok?.min).toBe(1)
		expect(ok?.max).toBe(10)
		expect(ok?.showMinAsNegativeInfinity).toBe(false)
		expect(ok?.showMaxAsPositiveInfinity).toBe(false)
	})

	test('normalises Infinity max to no limit and sets showMaxAsPositiveInfinity', () => {
		const result = translateSatelliteConfigFields([
			{ id: 'f', label: 'F', type: 'number', min: 1, max: Infinity },
			{ id: 'ok', label: 'Ok', type: 'number', min: 1, max: 10 },
		])

		const modified = result.find((f) => f.id === 'f') as CompanionInputFieldNumberExtended | undefined
		expect(modified).toBeDefined()
		expect(modified?.max).toBeUndefined()
		expect(modified?.showMaxAsPositiveInfinity).toBe(true)

		const ok = result.find((f) => f.id === 'ok') as CompanionInputFieldNumberExtended | undefined
		expect(ok?.min).toBe(1)
		expect(ok?.max).toBe(10)
		expect(ok?.showMinAsNegativeInfinity).toBe(false)
		expect(ok?.showMaxAsPositiveInfinity).toBe(false)
	})
})
