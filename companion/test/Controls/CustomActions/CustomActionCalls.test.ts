import { describe, expect, test } from 'vitest'
import { MAX_CUSTOM_ACTION_DEPTH } from '../../../lib/Controls/CustomActionRunFrame.js'
import { analyseCustomCalls } from '../../../lib/Controls/CustomActions/CustomActionCalls.js'

function calls(graph: Record<string, string[]>) {
	return new Map(Object.entries(graph).map(([id, called]) => [id, new Set(called)]))
}

describe('analyseCustomCalls', () => {
	function actions(graph: Record<string, { actions: string[]; feedbacks: string[] }>) {
		return new Map(
			Object.entries(graph).map(([id, called]) => [
				id,
				{ customActionIds: new Set(called.actions), customFeedbackIds: new Set(called.feedbacks) },
			])
		)
	}

	test('a custom action is told only of the custom actions it calls', () => {
		const result = analyseCustomCalls(
			actions({ a: { actions: ['b'], feedbacks: ['x'] }, b: { actions: [], feedbacks: [] } }),
			calls({ x: ['y'], y: [] })
		)

		expect(result.customActions.get('a')).toEqual({ calledIds: new Set(['b']), loop: null, tooDeep: false })
		expect(result.customFeedbacks.get('x')).toEqual({ calledIds: new Set(['y']), loop: null, tooDeep: false })
	})

	test('a custom action and a custom feedback with the same id are not confused', () => {
		const result = analyseCustomCalls(actions({ a: { actions: [], feedbacks: ['a'] } }), calls({ a: [] }))

		expect(result.customActions.get('a')!.loop).toBeNull()
		expect(result.customActions.get('a')!.calledIds).toEqual(new Set())
	})

	test('finds a loop of custom feedbacks, in their own ids', () => {
		const result = analyseCustomCalls(actions({ a: { actions: [], feedbacks: ['x'] } }), calls({ x: ['y'], y: ['x'] }))

		expect(result.customFeedbacks.get('x')!.loop).toEqual(['x', 'y', 'x'])
		// a uses the loop, but isn't part of it
		expect(result.customActions.get('a')!.loop).toBeNull()
	})

	test('the depth of a custom action includes the custom feedbacks it uses', () => {
		// Half of the chain is custom actions, and the rest custom feedbacks, so neither alone is too deep
		const half = MAX_CUSTOM_ACTION_DEPTH / 2
		const actionGraph: Record<string, { actions: string[]; feedbacks: string[] }> = {}
		for (let i = 1; i <= half; i++) {
			actionGraph[`a${i}`] = i < half ? { actions: [`a${i + 1}`], feedbacks: [] } : { actions: [], feedbacks: ['f1'] }
		}
		const feedbackGraph: Record<string, string[]> = {}
		for (let i = 1; i <= half + 1; i++) feedbackGraph[`f${i}`] = i <= half ? [`f${i + 1}`] : []

		const result = analyseCustomCalls(actions(actionGraph), calls(feedbackGraph))

		expect(result.customActions.get('a1')!.tooDeep).toBe(true)
		expect(result.customActions.get('a2')!.tooDeep).toBe(false)
		expect(result.customFeedbacks.get('f1')!.tooDeep).toBe(false)
	})
})
