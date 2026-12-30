import { describe, expect, it } from 'vitest'
import { formatLocation } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { UserConfigGridSize } from '@companion-app/shared/Model/UserConfigModel.js'
import { planGridDrop } from '../GridDragDrop.js'
import { previewPlacements } from '../GridGeometry.js'

const GRID_SIZE: UserConfigGridSize = { minRow: 0, maxRow: 3, minColumn: 0, maxColumn: 7 }

function at(row: number, column: number, pageNumber = 1): ControlLocation {
	return { pageNumber, row, column }
}

function occupiedAt(...locations: ControlLocation[]) {
	const keys = new Set(locations.map(formatLocation))
	return (location: ControlLocation) => keys.has(formatLocation(location))
}

/** The grid itself, where every cell exists */
const EVERY_CELL = () => true

/** Viewing as a surface, where only the cells it names do */
function onlyCells(...locations: ControlLocation[]) {
	const keys = new Set(locations.map(formatLocation))
	return (location: ControlLocation) => keys.has(formatLocation(location))
}

describe('planGridDrop', () => {
	it('moves a single button to where it was dropped', () => {
		const plan = planGridDrop(at(1, 1), at(2, 3), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1)), EVERY_CELL)

		expect(plan).toEqual({
			operation: 'move',
			pairs: [{ fromLocation: at(1, 1), toLocation: at(2, 3) }],
			overwrittenLocations: [],
			fitsOnGrid: true,
		})
	})

	it('refuses a drop onto a cell the view does not have', () => {
		// Viewing as a surface, where the cell dropped on is one of the holes between its controls
		const plan = planGridDrop(
			at(1, 1),
			at(2, 3),
			[at(1, 1)],
			GRID_SIZE,
			occupiedAt(at(1, 1)),
			onlyCells(at(1, 1), at(2, 4))
		)

		expect(plan?.fitsOnGrid).toBe(false)
	})

	it('allows a drop onto a cell the view does have', () => {
		const plan = planGridDrop(
			at(1, 1),
			at(2, 3),
			[at(1, 1)],
			GRID_SIZE,
			occupiedAt(at(1, 1)),
			onlyCells(at(1, 1), at(2, 3))
		)

		expect(plan?.fitsOnGrid).toBe(true)
	})

	it('does nothing when dropped back where it started', () => {
		expect(planGridDrop(at(1, 1), at(1, 1), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1)), EVERY_CELL)).toBeNull()
	})

	it('swaps when one button lands on another', () => {
		const plan = planGridDrop(at(1, 1), at(2, 3), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1), at(2, 3)), EVERY_CELL)

		expect(plan?.operation).toBe('swap')
	})

	it('keeps a region in shape, with the dragged cell under the cursor', () => {
		// Dragging the bottom-right of a 2x2 block: the rest follows at its own offset
		const sources = [at(1, 1), at(1, 2), at(2, 1), at(2, 2)]
		const plan = planGridDrop(at(2, 2), at(3, 5), sources, GRID_SIZE, occupiedAt(...sources), EVERY_CELL)

		expect(plan?.pairs).toEqual([
			{ fromLocation: at(1, 1), toLocation: at(2, 4) },
			{ fromLocation: at(1, 2), toLocation: at(2, 5) },
			{ fromLocation: at(2, 1), toLocation: at(3, 4) },
			{ fromLocation: at(2, 2), toLocation: at(3, 5) },
		])
	})

	it('reports a drop that would hang off the grid, rather than vanishing', () => {
		// Still described, so the cells can be shown as a refused landing spot while it is being held
		const sources = [at(1, 6), at(1, 7)]
		const plan = planGridDrop(at(1, 6), at(1, 7), sources, GRID_SIZE, occupiedAt(...sources), EVERY_CELL)

		expect(plan?.fitsOnGrid).toBe(false)
		expect(plan?.pairs).toHaveLength(2)
	})

	it('will not drop only the buttons that fit', () => {
		const sources = [at(0, 0), at(1, 0), at(2, 0), at(3, 0)]

		expect(planGridDrop(at(0, 0), at(1, 0), sources, GRID_SIZE, occupiedAt(...sources), EVERY_CELL)?.fitsOnGrid).toBe(
			false
		)
	})

	it('fits when the whole region lands on the grid', () => {
		expect(planGridDrop(at(1, 1), at(2, 3), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1)), EVERY_CELL)?.fitsOnGrid).toBe(
			true
		)
	})

	it('reports the cells it would land on', () => {
		const sources = [at(0, 0), at(0, 1)]
		const plan = planGridDrop(
			at(0, 0),
			at(2, 0),
			sources,
			GRID_SIZE,
			occupiedAt(...sources, at(2, 0), at(2, 1)),
			EVERY_CELL
		)

		expect(plan?.overwrittenLocations).toEqual([at(2, 0), at(2, 1)])
	})

	it('does not count a cell the region is vacating as overwritten', () => {
		// Nudging a pair one column right: the second lands where the first was
		const sources = [at(0, 0), at(0, 1)]
		const plan = planGridDrop(at(0, 0), at(0, 1), sources, GRID_SIZE, occupiedAt(at(0, 0), at(0, 1)), EVERY_CELL)

		expect(plan?.overwrittenLocations).toEqual([])
	})

	it('swaps a whole region too - the displaced buttons go where the dragged ones came from', () => {
		const sources = [at(0, 0), at(0, 1)]
		const plan = planGridDrop(at(0, 0), at(2, 0), sources, GRID_SIZE, occupiedAt(...sources, at(2, 0)), EVERY_CELL)

		expect(plan?.operation).toBe('swap')
	})

	it('moves rather than swaps when a region is nudged onto part of itself', () => {
		// A cell that is both a source and a destination cannot be both ends of a trade
		const sources = [at(0, 0), at(0, 1)]
		const plan = planGridDrop(at(0, 0), at(0, 1), sources, GRID_SIZE, occupiedAt(...sources, at(0, 2)), EVERY_CELL)

		expect(plan?.operation).toBe('move')
		expect(plan?.overwrittenLocations).toEqual([at(0, 2)])
	})

	it('still moves onto empty cells, where there is nothing to trade with', () => {
		const sources = [at(0, 0), at(0, 1)]
		const plan = planGridDrop(at(0, 0), at(2, 0), sources, GRID_SIZE, occupiedAt(...sources), EVERY_CELL)

		expect(plan?.operation).toBe('move')
	})

	it('leaves the gaps in a selection where they are, rather than wiping what they land on', () => {
		// A 1x3 selection with a hole in the middle, dropped over three buttons
		const sources = [at(0, 0), at(0, 1), at(0, 2)]
		const plan = planGridDrop(
			at(0, 0),
			at(2, 0),
			sources,
			GRID_SIZE,
			occupiedAt(at(0, 0), at(0, 2), at(2, 0), at(2, 1), at(2, 2)),
			EVERY_CELL
		)

		// The hole still sets where the third button lands, but has nothing of its own to place
		expect(plan?.pairs).toEqual([
			{ fromLocation: at(0, 0), toLocation: at(2, 0) },
			{ fromLocation: at(0, 2), toLocation: at(2, 2) },
		])
		// So the button under the hole is not counted as being replaced - it will still be there
		expect(plan?.overwrittenLocations).toEqual([at(2, 0), at(2, 2)])
	})

	it('is nothing at all when the selection was empty cells only', () => {
		expect(
			planGridDrop(at(0, 0), at(2, 0), [at(0, 0), at(0, 1)], GRID_SIZE, occupiedAt(at(2, 0)), EVERY_CELL)
		).toBeNull()
	})

	it('drops onto another page', () => {
		const plan = planGridDrop(at(1, 1, 1), at(1, 1, 4), [at(1, 1, 1)], GRID_SIZE, occupiedAt(at(1, 1, 1)), EVERY_CELL)

		expect(plan?.pairs).toEqual([{ fromLocation: at(1, 1, 1), toLocation: at(1, 1, 4) }])
	})
})

describe('previewPlacements', () => {
	it('says which button lands on each destination', () => {
		const plan = planGridDrop(at(1, 1), at(2, 3), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1)), EVERY_CELL)!

		expect(previewPlacements(plan.operation, plan.pairs)).toEqual(new Map([['1/2/3', at(1, 1)]]))
	})

	it('describes both ends of a swap, so the displaced button is shown too', () => {
		const plan = planGridDrop(at(1, 1), at(2, 3), [at(1, 1)], GRID_SIZE, occupiedAt(at(1, 1), at(2, 3)), EVERY_CELL)!
		expect(plan.operation).toBe('swap')

		expect(previewPlacements(plan.operation, plan.pairs)).toEqual(
			new Map([
				['1/2/3', at(1, 1)],
				['1/1/1', at(2, 3)],
			])
		)
	})

	it('previews overlapping swaps as a rotation of every touched cell', () => {
		const pairs = [
			{ fromLocation: at(0, 0), toLocation: at(0, 1) },
			{ fromLocation: at(0, 1), toLocation: at(0, 2) },
		]

		expect(previewPlacements('swap', pairs)).toEqual(
			new Map([
				['1/0/1', at(0, 0)],
				['1/0/2', at(0, 1)],
				['1/0/0', at(0, 2)],
			])
		)
	})

	it('previews every cell in a closed swap cycle', () => {
		const pairs = [
			{ fromLocation: at(0, 0), toLocation: at(0, 1) },
			{ fromLocation: at(0, 1), toLocation: at(0, 2) },
			{ fromLocation: at(0, 2), toLocation: at(0, 0) },
		]

		expect(previewPlacements('swap', pairs)).toEqual(
			new Map([
				['1/0/0', at(0, 2)],
				['1/0/1', at(0, 0)],
				['1/0/2', at(0, 1)],
			])
		)
	})

	it('covers every cell of a region', () => {
		const sources = [at(1, 1), at(1, 2)]
		const plan = planGridDrop(at(1, 1), at(3, 1), sources, GRID_SIZE, occupiedAt(...sources), EVERY_CELL)!

		expect([...previewPlacements(plan.operation, plan.pairs).keys()].sort()).toEqual(['1/3/1', '1/3/2'])
	})
})
