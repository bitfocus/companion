import { describe, expect, test } from 'vitest'
import { analyseNestedCalls } from '../../../lib/Controls/BuildingBlocks/NestedCalls.js'

const MAX_DEPTH = 16

function calls(graph: Record<string, string[]>) {
	return new Map(Object.entries(graph).map(([id, called]) => [id, new Set(called)]))
}

describe('analyseNestedCalls', () => {
	test('one which calls nothing', () => {
		expect(analyseNestedCalls(calls({ a: [] }), MAX_DEPTH).get('a')).toEqual({
			calledIds: new Set(),
			loop: null,
			tooDeep: false,
		})
	})

	test('finds what is called directly and through others', () => {
		const result = analyseNestedCalls(calls({ a: ['b'], b: ['c'], c: [], d: ['c'] }), MAX_DEPTH)

		expect(result.get('a')!.calledIds).toEqual(new Set(['b', 'c']))
		expect(result.get('b')!.calledIds).toEqual(new Set(['c']))
		expect(result.get('d')!.calledIds).toEqual(new Set(['c']))
		expect([...result.values()].every((analysis) => analysis.loop === null)).toBe(true)
	})

	test('finds a loop back to itself, through others', () => {
		const result = analyseNestedCalls(calls({ a: ['b'], b: ['c'], c: ['a'], d: ['a'] }), MAX_DEPTH)

		expect(result.get('a')!.loop).toEqual(['a', 'b', 'c', 'a'])
		expect(result.get('b')!.loop).toEqual(['b', 'c', 'a', 'b'])
		// d calls into the loop, but isn't part of it
		expect(result.get('d')!.loop).toBeNull()
		expect(result.get('d')!.calledIds).toEqual(new Set(['a', 'b', 'c']))
	})

	test('finds one which calls itself', () => {
		expect(analyseNestedCalls(calls({ a: ['a'] }), MAX_DEPTH).get('a')!.loop).toEqual(['a', 'a'])
	})

	test('ignores calls to ones which do not exist', () => {
		const result = analyseNestedCalls(calls({ a: ['gone'] }), MAX_DEPTH)

		expect(result.get('a')).toEqual({ calledIds: new Set(['gone']), loop: null, tooDeep: false })
	})

	test('finds a chain of calls nested too deeply', () => {
		const graph: Record<string, string[]> = {}
		for (let i = 1; i <= MAX_DEPTH + 1; i++) graph[`l${i}`] = i <= MAX_DEPTH ? [`l${i + 1}`] : []

		const result = analyseNestedCalls(calls(graph), MAX_DEPTH)

		// The first is the one too many, the second is right at the limit
		expect(result.get('l1')!.tooDeep).toBe(true)
		expect(result.get('l2')!.tooDeep).toBe(false)
	})

	test('measures the depth of a graph full of loops without trying every path', () => {
		// Each calls every other, so there are 20! paths without a loop through them
		const ids = Array.from({ length: 20 }, (_, i) => `n${i}`)
		const graph = Object.fromEntries(ids.map((id) => [id, ids.filter((other) => other !== id)]))

		const start = performance.now()
		const result = analyseNestedCalls(calls(graph), 8)

		for (const id of ids) expect(result.get(id)!.tooDeep).toBe(true)
		// It takes about 1ms, where searching each path to the end took hundreds
		expect(performance.now() - start).toBeLessThan(200)
	}, 30_000)

	test('measures the depth against the limit it is given', () => {
		const result = analyseNestedCalls(calls({ a: ['b'], b: ['c'], c: [] }), 2)

		expect(result.get('a')!.tooDeep).toBe(true)
		expect(result.get('b')!.tooDeep).toBe(false)
	})

	test.each([
		['within the limit', MAX_DEPTH, false],
		['beyond the limit', MAX_DEPTH + 1, true],
	])(
		'measures the depth of calls which branch and join again, %s, without trying every path',
		(_name, layers, tooDeep) => {
			// Each calls all of the next layer, so there are 4^layers chains of calls through them
			const width = 4
			const graph: Record<string, string[]> = {}
			for (let layer = 0; layer < layers; layer++) {
				for (let i = 0; i < width; i++) {
					graph[`${layer}-${i}`] =
						layer + 1 < layers ? Array.from({ length: width }, (_, j) => `${layer + 1}-${j}`) : []
				}
			}

			const start = performance.now()
			const result = analyseNestedCalls(calls(graph), MAX_DEPTH)

			expect(result.get('0-0')!.tooDeep).toBe(tooDeep)
			expect(result.get(`${layers - 1}-0`)!.tooDeep).toBe(false)
			expect(performance.now() - start).toBeLessThan(1000)
		},
		30_000
	)
})
