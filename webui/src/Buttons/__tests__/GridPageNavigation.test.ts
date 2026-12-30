import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
	getLastButtonsView,
	rememberButtonsView,
	resolveViewedPage,
	useLastButtonsPath,
} from '../GridPageNavigation.js'

beforeEach(() => {
	window.sessionStorage.clear()
})

describe('where /buttons comes back to', () => {
	it('starts at the first page when nothing has been looked at yet', () => {
		expect(getLastButtonsView()).toBe('1')
	})

	it('comes back to everything that was showing', () => {
		rememberButtonsView('7/presets/connection/abc')

		expect(getLastButtonsView()).toBe('7/presets/connection/abc')
	})

	it('gives a link which follows the page around, so it never needs correcting', () => {
		const { result } = renderHook(() => useLastButtonsPath())
		expect(result.current).toBe('/buttons/1')

		act(() => rememberButtonsView('3/pages'))

		expect(result.current).toBe('/buttons/3/pages')
	})

	it('still follows the page when session storage will not keep it', () => {
		rememberButtonsView('3/pages')
		const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('QuotaExceededError')
		})
		vi.spyOn(console, 'warn').mockImplementation(() => {})

		try {
			rememberButtonsView('4/presets')
			expect(getLastButtonsView()).toBe('4/presets')
		} finally {
			setItem.mockRestore()
			vi.mocked(console.warn).mockRestore()
		}

		rememberButtonsView('5')
		expect(getLastButtonsView()).toBe('5')
	})

	it('comes back to the page remembered before the rest of the view was', () => {
		window.sessionStorage.setItem('lastButtonsPage', '6')

		expect(getLastButtonsView()).toBe('6')
	})
})

describe('which page a URL means', () => {
	it('shows the page it names', () => {
		expect(resolveViewedPage(3, 10)).toBe(3)
	})

	it('carries on where it was left when the URL names no page', () => {
		rememberButtonsView('4/pages')

		expect(resolveViewedPage(null, 10)).toBe(4)
	})

	it('starts at the first page when the URL names none and nothing was looked at', () => {
		expect(resolveViewedPage(null, 10)).toBe(1)
	})

	it('ignores a remembered view that makes no sense, rather than showing nothing', () => {
		rememberButtonsView('somewhere')

		expect(resolveViewedPage(null, 10)).toBe(1)
	})

	it('holds at the last page for a bookmark from before some were deleted', () => {
		expect(resolveViewedPage(99, 10)).toBe(10)
	})

	it('holds at the first page for a number below it', () => {
		expect(resolveViewedPage(-5, 10)).toBe(1)
	})

	it('still names a page before any have arrived, rather than page 0', () => {
		expect(resolveViewedPage(3, 0)).toBe(1)
	})

	it('does not resume onto a page that no longer exists', () => {
		rememberButtonsView('20')

		expect(resolveViewedPage(null, 5)).toBe(5)
	})
})
