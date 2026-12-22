import { describe, expect, it } from 'vitest'
import { formatModuleShortName, getModuleNameParts, type ModuleNameInfo } from '../moduleNameParts.js'

const canon: ModuleNameInfo = {
	name: 'Canon: CR-N100; CR-N300; CR-N500',
	hasCustomName: false,
	manufacturer: 'Canon',
	products: ['CR-N100', 'CR-N300', 'CR-N500'],
}

describe('getModuleNameParts', () => {
	it('shows a generated name as the manufacturer, the first product and the rest', () => {
		expect(getModuleNameParts(canon, null)).toEqual({
			title: 'Canon',
			product: 'CR-N100',
			otherProducts: ['CR-N300', 'CR-N500'],
		})
	})

	it('leads with the given product when it is one of them', () => {
		expect(getModuleNameParts(canon, 'CR-N500')).toEqual({
			title: 'Canon',
			product: 'CR-N500',
			otherProducts: ['CR-N100', 'CR-N300'],
		})
		expect(getModuleNameParts(canon, 'Something else').product).toBe('CR-N100')
	})

	it('leaves a custom name as it is', () => {
		const vmix: ModuleNameInfo = {
			name: 'vMix',
			hasCustomName: true,
			manufacturer: 'StudioCoast',
			products: ['A', 'B'],
		}
		expect(getModuleNameParts(vmix, 'B')).toEqual({ title: 'vMix', product: null, otherProducts: [] })
	})

	it('uses the name when there are no products', () => {
		const generic: ModuleNameInfo = { name: 'Generic', hasCustomName: false, manufacturer: 'Generic', products: [] }
		expect(getModuleNameParts(generic, null)).toEqual({ title: 'Generic', product: null, otherProducts: [] })
	})
})

describe('formatModuleShortName', () => {
	it('gives the manufacturer, first product and a count', () => {
		expect(formatModuleShortName(canon)).toBe('Canon · CR-N100 +2')
	})

	it('drops the count for a single product', () => {
		expect(formatModuleShortName({ ...canon, products: ['CR-N100'] })).toBe('Canon · CR-N100')
	})

	it('keeps a custom name', () => {
		expect(formatModuleShortName({ ...canon, name: 'Canon PTZ', hasCustomName: true })).toBe('Canon PTZ')
	})
})
