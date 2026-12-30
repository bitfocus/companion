import { formatLocation, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation, ControlLocationString } from '@companion-app/shared/Model/Common.js'

export type GridTransferOperation = 'copy' | 'move' | 'swap'

export interface GridTransferPair {
	fromLocation: ControlLocation
	toLocation: ControlLocation
}

/** What should end up at one location once the transfer is applied */
export type GridPlacement =
	| { location: ControlLocation; kind: 'empty' }
	/** An existing control moves here */
	| { location: ControlLocation; kind: 'existing'; controlId: BankControlId }
	/** A fresh control, cloned from this one, is placed here */
	| { location: ControlLocation; kind: 'clone'; sourceControlId: BankControlId }

export interface GridTransferPlan {
	/** Every location whose occupant changes, and what will be there afterwards */
	placements: GridPlacement[]
	/** Controls that end up nowhere once this is applied, and so must be deleted */
	discardedControlIds: BankControlId[]
}

export class GridTransferError extends Error {}

/**
 * Work out what a batch transfer will do, before any of it happens.
 *
 * The whole plan is computed against the *starting* state, which is what makes overlapping source
 * and destination regions well defined - nudging a block of buttons one column across reads every
 * source before it writes anything, rather than dragging the first button over the second.
 *
 * Pure, so the semantics can be tested without a controls tree.
 */
export function planGridTransfer(
	operation: GridTransferOperation,
	pairs: GridTransferPair[],
	getControlIdAt: (location: ControlLocation) => BankControlId | null
): GridTransferPlan {
	// A pair that goes nowhere is a no-op rather than an error, matching what the single-location
	// endpoints have always done
	const realPairs = pairs.filter(
		({ fromLocation, toLocation }) => formatLocation(fromLocation) !== formatLocation(toLocation)
	)

	const seenDestinations = new Set<ControlLocationString>()
	for (const { toLocation } of realPairs) {
		const key = formatLocation(toLocation)
		if (seenDestinations.has(key)) {
			throw new GridTransferError(`Two buttons cannot be placed at ${key}`)
		}
		seenDestinations.add(key)
	}

	// A button can be copied to as many places as you like, because each destination gets a new one.
	// It can only *be* in one place, though, so moving or swapping the same one twice would have it
	// claim two cells at once - and the grid would be left with two cells pointing at one control.
	if (operation !== 'copy') {
		const seenSources = new Set<ControlLocationString>()
		for (const { fromLocation } of realPairs) {
			const key = formatLocation(fromLocation)
			if (seenSources.has(key)) {
				throw new GridTransferError(`Cannot ${operation} ${key} twice`)
			}
			seenSources.add(key)
		}
	}

	// If doing a swap, empty cells need to be swapped too. For other modes, empty cells should be left alone.
	const carryingPairs =
		operation === 'swap' ? realPairs : realPairs.filter(({ fromLocation }) => !!getControlIdAt(fromLocation))

	/** What is at each location we are about to touch, read before anything moves */
	const occupantBefore = new Map<ControlLocationString, BankControlId | null>()
	const rememberOccupant = (location: ControlLocation) => {
		const key = formatLocation(location)
		if (!occupantBefore.has(key)) occupantBefore.set(key, getControlIdAt(location))
	}
	for (const { fromLocation, toLocation } of carryingPairs) {
		rememberOccupant(fromLocation)
		rememberOccupant(toLocation)
	}

	// Resolve the plan in terms of what ends up at each location
	const placementByKey = new Map<ControlLocationString, GridPlacement>()

	if (operation === 'swap') {
		const pairsBySource = new Map(carryingPairs.map((pair) => [formatLocation(pair.fromLocation), pair]))
		const destinationKeys = new Set(carryingPairs.map((pair) => formatLocation(pair.toLocation)))

		for (const { fromLocation, toLocation } of carryingPairs) {
			const fromControlId = occupantBefore.get(formatLocation(fromLocation)) ?? null
			placementByKey.set(
				formatLocation(toLocation),
				fromControlId
					? { location: toLocation, kind: 'existing', controlId: fromControlId }
					: { location: toLocation, kind: 'empty' }
			)
		}

		// A closed cycle already places every touched cell. Close each open path by moving its
		// terminal occupant back to the first source, so overlapping regions rotate without loss.
		for (const { fromLocation, toLocation } of carryingPairs) {
			const startKey = formatLocation(fromLocation)
			if (destinationKeys.has(startKey)) continue

			let terminalLocation = toLocation
			let nextPair = pairsBySource.get(formatLocation(terminalLocation))
			while (nextPair) {
				terminalLocation = nextPair.toLocation
				nextPair = pairsBySource.get(formatLocation(terminalLocation))
			}

			const terminalControlId = occupantBefore.get(formatLocation(terminalLocation)) ?? null
			placementByKey.set(
				startKey,
				terminalControlId
					? { location: fromLocation, kind: 'existing', controlId: terminalControlId }
					: { location: fromLocation, kind: 'empty' }
			)
		}
	} else {
		for (const { fromLocation, toLocation } of carryingPairs) {
			const fromControlId = occupantBefore.get(formatLocation(fromLocation)) ?? null

			if (operation === 'copy') {
				if (fromControlId) {
					placementByKey.set(formatLocation(toLocation), {
						location: toLocation,
						kind: 'clone',
						sourceControlId: fromControlId,
					})
				}
			} else if (fromControlId) {
				placementByKey.set(formatLocation(toLocation), {
					location: toLocation,
					kind: 'existing',
					controlId: fromControlId,
				})
			}
		}
	}

	// A moved-from location that nothing is being placed into is left empty
	if (operation === 'move') {
		for (const { fromLocation } of carryingPairs) {
			const key = formatLocation(fromLocation)
			if (!placementByKey.has(key)) placementByKey.set(key, { location: fromLocation, kind: 'empty' })
		}
	}

	const placements = [...placementByKey.values()]

	// Anything that was in the affected area and has not been given a new home is being overwritten
	const survivingControlIds = new Set(
		placements.flatMap((placement) => (placement.kind === 'existing' ? [placement.controlId] : []))
	)
	const discardedControlIds: BankControlId[] = []
	for (const [key, controlId] of occupantBefore) {
		if (!controlId) continue
		if (survivingControlIds.has(controlId)) continue
		// Untouched by this plan - it keeps its place
		if (!placementByKey.has(key)) continue

		discardedControlIds.push(controlId)
	}

	return { placements, discardedControlIds }
}
