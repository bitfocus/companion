import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reloadOutdatedWebui, shouldReloadOutdatedWebui } from '../WebuiOutdated.js'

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

describe('reloadOutdatedWebui', () => {
	beforeEach(() => {
		window.sessionStorage.clear()
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		vi.spyOn(console, 'error').mockImplementation(() => {})
	})

	it('reloads once for repeated errors', () => {
		const reload = vi.fn()
		reloadOutdatedWebui(() => window.sessionStorage, reload)
		reloadOutdatedWebui(() => window.sessionStorage, reload)
		expect(reload).toHaveBeenCalledTimes(1)
	})

	it('does not reload when the storage is unavailable', () => {
		const reload = vi.fn()
		reloadOutdatedWebui(() => {
			throw new Error('SecurityError')
		}, reload)
		expect(reload).not.toHaveBeenCalled()
	})

	it('does not reload when the storage cannot be written', () => {
		const reload = vi.fn()
		const storage = {
			getItem: () => null,
			setItem: () => {
				throw new Error('QuotaExceededError')
			},
		} as unknown as Storage
		reloadOutdatedWebui(() => storage, reload)
		expect(reload).not.toHaveBeenCalled()
	})
})
