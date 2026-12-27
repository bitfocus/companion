import { beforeEach, describe, expect, it } from 'vitest'
import { shouldReloadOutdatedWebui } from '../WebuiOutdated.js'

describe('shouldReloadOutdatedWebui', () => {
	beforeEach(() => {
		window.sessionStorage.clear()
	})

	it('reloads the first time', () => {
		expect(shouldReloadOutdatedWebui(window.sessionStorage, 1_000_000)).toBe(true)
	})

	it('does not reload again within the cooldown', () => {
		expect(shouldReloadOutdatedWebui(window.sessionStorage, 1_000_000)).toBe(true)
		expect(shouldReloadOutdatedWebui(window.sessionStorage, 1_030_000)).toBe(false)
	})

	it('reloads again once the cooldown has passed', () => {
		expect(shouldReloadOutdatedWebui(window.sessionStorage, 1_000_000)).toBe(true)
		expect(shouldReloadOutdatedWebui(window.sessionStorage, 1_061_000)).toBe(true)
	})
})
