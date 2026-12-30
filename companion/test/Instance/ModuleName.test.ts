import { describe, expect, it } from 'vitest'
import { generateModuleName } from '../../lib/Instance/ModuleName.js'

describe('generateModuleName', () => {
	it('lists the products after the manufacturer', () => {
		expect(generateModuleName('Canon', ['CR-N100', 'CR-N300'])).toBe('Canon: CR-N100; CR-N300')
	})

	it('is just the manufacturer when there are no products', () => {
		expect(generateModuleName('Generic', [])).toBe('Generic')
	})

	it('is just the products when there is no manufacturer', () => {
		expect(generateModuleName(null, ['Stream Deck'])).toBe('Stream Deck')
	})
})
