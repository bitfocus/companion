import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { pendingAfterFailure, pendingAfterValue, usePendingValue, type PendingEdits } from '../usePendingValue.js'

const edits = (...values: number[]): PendingEdits<number> => ({
	sent: values.map((v) => JSON.stringify(v)),
	value: values[values.length - 1],
})

describe('pendingAfterValue', () => {
	it('keeps later edits when an earlier echo arrives, and retires the earlier ones', () => {
		expect(pendingAfterValue(edits(1, 2, 3), '1')).toEqual({ sent: ['2', '3'], value: 3 })
		expect(pendingAfterValue(edits(1, 2, 3), '2')).toEqual({ sent: ['3'], value: 3 })
	})

	it('ends the edits when the latest echo arrives', () => {
		expect(pendingAfterValue(edits(1, 2), '2')).toBeNull()
	})

	it('ends the edits on a change from elsewhere', () => {
		expect(pendingAfterValue(edits(1, 2), '7')).toBeNull()
	})

	it('treats a value matching an edit already echoed as a change from elsewhere', () => {
		// 1 and 2 are echoed, then another client changes it back to 1
		const afterFirst = pendingAfterValue(edits(1, 2), '1')
		const afterSecond = pendingAfterValue(afterFirst, '2')
		expect(pendingAfterValue(afterSecond, '1')).toBeNull()
	})
})

describe('pendingAfterFailure', () => {
	it('shows the value again when the latest save fails', () => {
		expect(pendingAfterFailure(edits(1, 2), '2')).toBeNull()
	})

	it('keeps a newer edit when an older save fails', () => {
		expect(pendingAfterFailure(edits(1, 2), '1')).toEqual({ sent: ['2'], value: 2 })
	})

	it('ignores a failure of an edit no longer pending', () => {
		const pending = edits(2)
		expect(pendingAfterFailure(pending, '1')).toBe(pending)
	})
})

describe('usePendingValue', () => {
	it('shows each edit until its echo arrives, then the value', () => {
		const setValue = vi.fn()
		const { result, rerender } = renderHook(({ value }) => usePendingValue(value, setValue), {
			initialProps: { value: 0 },
		})

		act(() => result.current[1](1))
		act(() => result.current[1](2))
		expect(result.current[0]).toBe(2)

		rerender({ value: 1 })
		expect(result.current[0]).toBe(2)

		rerender({ value: 2 })
		expect(result.current[0]).toBe(2)

		rerender({ value: 5 })
		expect(result.current[0]).toBe(5)
	})

	it('shows the value again when the save fails', async () => {
		const { result } = renderHook(() => usePendingValue(0, async () => Promise.reject(new Error('failed'))))

		await act(async () => result.current[1](1))
		expect(result.current[0]).toBe(0)
	})
})
