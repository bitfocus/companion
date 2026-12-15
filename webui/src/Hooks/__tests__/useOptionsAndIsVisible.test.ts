import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { usePlainOptionsVisibility } from '../useOptionsAndIsVisible.js'

function dropdown(id: string, extra: Partial<SomeCompanionInputField> = {}): SomeCompanionInputField {
	return {
		id,
		type: 'dropdown',
		label: id,
		default: 'a',
		choices: [
			{ id: 'a', label: 'A' },
			{ id: 'b', label: 'B' },
		],
		...extra,
	} as SomeCompanionInputField
}

describe('usePlainOptionsVisibility', () => {
	it('lets an expression read any plain value', () => {
		const options = [
			dropdown('mode'),
			dropdown('level', { isVisibleUi: { type: 'expression', fn: '$(options:mode) == "b"', data: undefined } }),
		]

		const { result, rerender } = renderHook(({ values }) => usePlainOptionsVisibility(options, values), {
			initialProps: { values: { mode: 'a', level: 'a' } },
		})
		expect(result.current.get('level')).toBe(false)

		rerender({ values: { mode: 'b', level: 'a' } })
		expect(result.current.get('level')).toBe(true)
	})

	it('gives a function every value', () => {
		const options = [
			dropdown('mode'),
			dropdown('level', {
				isVisibleUi: { type: 'function', fn: '(options) => options.mode === "b"', data: undefined },
			}),
		]

		const { result } = renderHook(() => usePlainOptionsVisibility(options, { mode: 'a', level: 'a' }))

		expect(result.current.get('level')).toBe(false)
	})

	it('has nothing to say without any values', () => {
		const options = [dropdown('level', { isVisibleUi: { type: 'function', fn: '() => false', data: undefined } })]

		const { result } = renderHook(() => usePlainOptionsVisibility(options, null))

		expect(result.current.size).toBe(0)
	})
})
