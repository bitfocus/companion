import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import { LayeredButtonExtraTabs, useButtonEditorMainTab, type ButtonEditorPosition } from '../useButtonEditorMainTab.js'

const STORAGE_KEY = 'buttonEditor.activeMainTab'

function steps(count: number): NormalButtonSteps {
	return Object.fromEntries(Array.from({ length: count }, (_, i) => [String(i), {}])) as unknown as NormalButtonSteps
}

/** Where the URL puts the editor; it doesn't change unless a test says so */
function position(tab: string | null, stepId: string | null = null): ButtonEditorPosition {
	return { tab, stepId, setPosition: vi.fn(), setStepId: vi.fn() }
}

describe('useButtonEditorMainTab', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	it('lists Actions before the layered button tabs', () => {
		const { result } = renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, position(null)))

		expect(result.current.tabs.map((tab) => tab.id)).toEqual(['actions', 'style', 'feedbacks', 'variables', 'options'])
		expect(result.current.activeTab).toBe('actions')
	})

	it('counts the steps on the Actions tab only when there are several', () => {
		const { result, rerender } = renderHook(
			({ count }) => useButtonEditorMainTab(steps(count), LayeredButtonExtraTabs, position(null)),
			{
				initialProps: { count: 1 },
			}
		)
		expect(result.current.tabs[0].count).toBeUndefined()

		rerender({ count: 3 })
		expect(result.current.tabs[0].count).toBe(3)
	})

	it('remembers the selected tab, and moves the editor to it', () => {
		const at = position(null)
		const { result } = renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, at))

		act(() => result.current.setActiveTab('style'))
		expect(result.current.activeTab).toBe('style')
		expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toBe('style')
		expect(at.setPosition).toHaveBeenLastCalledWith('style', null)
	})

	it('falls back to Actions when the remembered tab no longer exists', () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify('gone'))
		const { result } = renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, position(null)))

		expect(result.current.activeTab).toBe('actions')
	})

	it('shows the tab asked for over the remembered one', () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify('style'))
		const { result } = renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, position('feedbacks')))

		expect(result.current.activeTab).toBe('feedbacks')
	})

	it('writes down the remembered tab when none is asked for, keeping the step', () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify('style'))
		const at = position(null, '2')
		renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, at))

		expect(at.setPosition).toHaveBeenCalledWith('style', '2')
	})

	it('shows and writes down the remembered tab in place of one this button does not have', () => {
		localStorage.setItem(STORAGE_KEY, JSON.stringify('style'))
		const at = position('nonsense')
		const { result } = renderHook(() => useButtonEditorMainTab(steps(1), LayeredButtonExtraTabs, at))

		expect(result.current.activeTab).toBe('style')
		expect(at.setPosition).toHaveBeenCalledWith('style', null)
	})
})
