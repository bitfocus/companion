import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CreateBankControlId, formatLocation } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { UserConfigGridSize } from '@companion-app/shared/Model/UserConfigModel.js'
import type { ControlCommonEvents } from '../../lib/Controls/ControlDependencies.js'
import type { ControlsController } from '../../lib/Controls/Controller.js'
import { createControlsTrpcRouter } from '../../lib/Controls/ControlsTrpcRouter.js'
import type { Logger } from '../../lib/Log/Controller.js'
import type { IPageStore } from '../../lib/Page/Store.js'
import { createCallerFactory, router as trpcRouter } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

const GRID_SIZE: UserConfigGridSize = { minColumn: 0, maxColumn: 7, minRow: 0, maxRow: 3 }

const loc = (pageNumber: number, row: number, column: number): ControlLocation => ({ pageNumber, row, column })

/** One control sitting on the grid at the start of a test */
interface Cell {
	location: ControlLocation
	controlId: string
	/** Defaults to 'button-layered' */
	type?: string
}

function setup(
	options: { cells?: Cell[]; validPages?: number[]; gridSize?: UserConfigGridSize; webButtonsEnabled?: boolean } = {}
) {
	const cells = options.cells ?? []
	const validPages = new Set(options.validPages ?? [1, 2])
	const gridSize = options.gridSize ?? GRID_SIZE

	// Backing maps for the page store, keyed by the formatted location
	const byLocation = new Map<string, string>()
	const locationOf = new Map<string, ControlLocation>()
	for (const { location, controlId } of cells) {
		byLocation.set(formatLocation(location), controlId)
		locationOf.set(controlId, location)
	}

	const pageStore = {
		getControlIdAt: (location: ControlLocation) => byLocation.get(formatLocation(location)) ?? null,
		getLocationOfControlId: (controlId: string) => locationOf.get(controlId),
		isPageValid: (pageNumber: number) => validPages.has(pageNumber),
		getPageId: (pageNumber: number) => (validPages.has(pageNumber) ? `page-${pageNumber}` : undefined),
	} as unknown as IPageStore

	// A mock control per occupied cell, tracking the calls the router makes on it
	const controlsMap = new Map<string, any>()
	for (const { controlId, type } of cells) {
		controlsMap.set(controlId, {
			type: type ?? 'button-layered',
			toJSON: vi.fn(() => ({ type: 'button', __sourceId: controlId })),
			triggerLocationHasChanged: vi.fn(),
			abortDelayedActions: vi.fn(),
			supportsOptions: true,
			optionsSetField: vi.fn(() => true),
		})
	}

	const controlsController = {
		deleteControl: vi.fn(),
		importControl: vi.fn(),
		createButtonControl: vi.fn(),
		notifyControlMovedPage: vi.fn(),
		pressControl: vi.fn(),
		rotateControl: vi.fn(),
		abortAllDelayedActions: vi.fn(),
	} as unknown as ControlsController

	const logger = {
		warn: vi.fn(),
		silly: vi.fn(),
		debug: vi.fn(),
		info: vi.fn(),
		error: vi.fn(),
	} as unknown as Logger

	const userconfig = {
		getKey: vi.fn((key: string) => {
			if (key === 'gridSize') return gridSize
			if (key === 'web_buttons_enabled') return options.webButtonsEnabled ?? true
			return undefined
		}),
	} as any

	const instanceDefinitions = {} as any

	const controlEvents = new EventEmitter()
	const emitSpy = vi.spyOn(controlEvents, 'emit')

	const router = trpcRouter(
		createControlsTrpcRouter(
			logger,
			controlsMap as any,
			pageStore,
			instanceDefinitions,
			controlEvents,
			controlsController,
			userconfig
		)
	)
	const caller = createCallerFactory(router)(createMockTrpcContext())

	/** All args a given event was emitted with, in order */
	const emitsOf = (event: keyof ControlCommonEvents): any[][] =>
		emitSpy.mock.calls.filter((call) => call[0] === event).map((call) => call.slice(1))

	/** The locations (as strings) a given event was emitted for */
	const locationsEmittedFor = (event: keyof ControlCommonEvents): string[] =>
		emitsOf(event).map(([location]) => formatLocation(location))

	return { caller, controlsController, controlsMap, logger, emitsOf, locationsEmittedFor }
}

describe('createControlsTrpcRouter', () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	describe('gridBatchTransfer', () => {
		it('rejects the whole batch when a source page is invalid', async () => {
			const { caller, controlsController, logger } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(99, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(false)
			expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('invalid page'))
			expect(controlsController.deleteControl).not.toHaveBeenCalled()
			expect(controlsController.importControl).not.toHaveBeenCalled()
		})

		it('rejects the whole batch when a destination is off the grid', async () => {
			const { caller, controlsController, logger } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 99) }],
			})

			expect(result).toBe(false)
			expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('off the grid'))
			expect(controlsController.deleteControl).not.toHaveBeenCalled()
		})

		it('rejects a batch whose only pair is a no-op (from === to)', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 0) }],
			})

			expect(result).toBe(false)
			expect(controlsController.deleteControl).not.toHaveBeenCalled()
			expect(controlsController.importControl).not.toHaveBeenCalled()
		})

		it('moves a control into an empty cell', async () => {
			const { caller, controlsController, controlsMap, emitsOf, locationsEmittedFor } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(true)
			// Nothing is overwritten, so nothing is deleted
			expect(controlsController.deleteControl).not.toHaveBeenCalled()
			// Both the source and destination slots are cleared before the control is placed
			expect(locationsEmittedFor('controlRemovedFrom').sort()).toEqual(['1/0/0', '1/0/1'])
			// The existing control is placed at the destination
			expect(emitsOf('controlPlacedAt')).toEqual([[loc(1, 0, 1), CreateBankControlId('ctrlA')]])
			expect(controlsMap.get(CreateBankControlId('ctrlA')).triggerLocationHasChanged).toHaveBeenCalledTimes(1)
			// Its running actions are stopped, rather than carrying on in the new place
			expect(controlsMap.get(CreateBankControlId('ctrlA')).abortDelayedActions).toHaveBeenCalledWith(false, null, 0)
		})

		it('leaves the actions of a moved link button running on its remote installation', async () => {
			const { caller, controlsMap } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA'), type: 'link-button' }],
			})

			await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(controlsMap.get(CreateBankControlId('ctrlA')).triggerLocationHasChanged).toHaveBeenCalledTimes(1)
			expect(controlsMap.get(CreateBankControlId('ctrlA')).abortDelayedActions).not.toHaveBeenCalled()
		})

		it('deletes the control that a move overwrites', async () => {
			const { caller, controlsController } = setup({
				cells: [
					{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') },
					{ location: loc(1, 0, 1), controlId: CreateBankControlId('ctrlB') },
				],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(true)
			expect(controlsController.deleteControl).toHaveBeenCalledTimes(1)
			expect(controlsController.deleteControl).toHaveBeenCalledWith(CreateBankControlId('ctrlB'))
		})

		it('clones the source when copying and leaves the source in place', async () => {
			const { caller, controlsController, controlsMap } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'copy',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(true)
			// A clone is serialised from the source and imported at the destination
			expect(controlsMap.get(CreateBankControlId('ctrlA')).toJSON).toHaveBeenCalled()
			expect(controlsController.importControl).toHaveBeenCalledWith(loc(1, 0, 1), {
				type: 'button',
				__sourceId: CreateBankControlId('ctrlA'),
			})
			// The source keeps its place - a copy never deletes it, or stops its actions
			expect(controlsController.deleteControl).not.toHaveBeenCalled()
			expect(controlsMap.get(CreateBankControlId('ctrlA')).abortDelayedActions).not.toHaveBeenCalled()
		})

		it('copies onto an occupied cell by discarding the occupant', async () => {
			const { caller, controlsController } = setup({
				cells: [
					{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') },
					{ location: loc(1, 0, 1), controlId: CreateBankControlId('ctrlB') },
				],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'copy',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(true)
			expect(controlsController.deleteControl).toHaveBeenCalledWith(CreateBankControlId('ctrlB'))
			expect(controlsController.importControl).toHaveBeenCalledWith(loc(1, 0, 1), {
				type: 'button',
				__sourceId: CreateBankControlId('ctrlA'),
			})
		})

		it('swaps two controls without deleting either', async () => {
			const { caller, controlsController, controlsMap, emitsOf } = setup({
				cells: [
					{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') },
					{ location: loc(1, 0, 1), controlId: CreateBankControlId('ctrlB') },
				],
			})

			const result = await caller.gridBatchTransfer({
				operation: 'swap',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(1, 0, 1) }],
			})

			expect(result).toBe(true)
			expect(controlsController.deleteControl).not.toHaveBeenCalled()

			const placed = emitsOf('controlPlacedAt').map(([location, controlId]) => [formatLocation(location), controlId])
			expect(placed).toContainEqual(['1/0/1', CreateBankControlId('ctrlA')])
			expect(placed).toContainEqual(['1/0/0', CreateBankControlId('ctrlB')])
			expect(controlsMap.get(CreateBankControlId('ctrlA')).triggerLocationHasChanged).toHaveBeenCalledTimes(1)
			expect(controlsMap.get(CreateBankControlId('ctrlB')).triggerLocationHasChanged).toHaveBeenCalledTimes(1)
			expect(controlsMap.get(CreateBankControlId('ctrlA')).abortDelayedActions).toHaveBeenCalledTimes(1)
			expect(controlsMap.get(CreateBankControlId('ctrlB')).abortDelayedActions).toHaveBeenCalledTimes(1)
		})

		it('notifies of a page change when a control moves across pages', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			await caller.gridBatchTransfer({
				operation: 'move',
				pairs: [{ fromLocation: loc(1, 0, 0), toLocation: loc(2, 0, 0) }],
			})

			expect(controlsController.notifyControlMovedPage).toHaveBeenCalledWith(CreateBankControlId('ctrlA'), 1, 2)
		})
	})

	describe('resetControls', () => {
		it('refuses to create at an off-grid location but still processes valid ones', async () => {
			const { caller, controlsController, logger } = setup()

			await caller.resetControls({
				locations: [loc(1, 0, 99), loc(1, 0, 0)],
				newType: 'button',
			})

			expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('off the grid'))
			// Only the on-grid location is created
			expect(controlsController.createButtonControl).toHaveBeenCalledTimes(1)
			expect(controlsController.createButtonControl).toHaveBeenCalledWith(loc(1, 0, 0), 'button')
		})

		it('replaces an existing control when a newType is given', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			await caller.resetControls({ locations: [loc(1, 0, 0)], newType: 'button' })

			expect(controlsController.deleteControl).toHaveBeenCalledWith(CreateBankControlId('ctrlA'))
			expect(controlsController.createButtonControl).toHaveBeenCalledWith(loc(1, 0, 0), 'button')
		})

		it('clears a control without recreating when newType is null, ignoring the grid bounds', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 99), controlId: CreateBankControlId('ctrlOff') }],
			})

			await caller.resetControls({ locations: [loc(1, 0, 99)], newType: null })

			expect(controlsController.deleteControl).toHaveBeenCalledWith(CreateBankControlId('ctrlOff'))
			expect(controlsController.createButtonControl).not.toHaveBeenCalled()
		})
	})

	describe('hotPressControl', () => {
		it('presses the control at the location', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			await caller.hotPressControl({ location: loc(1, 0, 0), direction: true, surfaceId: 'surface1' })

			expect(controlsController.pressControl).toHaveBeenCalledWith(CreateBankControlId('ctrlA'), true, {
				surfaceId: 'hot:surface1',
				pressEvents: null,
			})
		})

		it('does nothing when there is no control at the location', async () => {
			const { caller, controlsController } = setup()

			await caller.hotPressControl({ location: loc(1, 0, 0), direction: true, surfaceId: 'surface1' })

			expect(controlsController.pressControl).not.toHaveBeenCalled()
		})

		it('presses for the Web Buttons page while it is enabled', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			await caller.hotPressControl({ location: loc(1, 0, 0), direction: true, surfaceId: 'tablet' })

			expect(controlsController.pressControl).toHaveBeenCalledWith(CreateBankControlId('ctrlA'), true, {
				surfaceId: 'hot:tablet',
				pressEvents: null,
			})
		})

		it('refuses a press from the Web Buttons page when it is disabled', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
				webButtonsEnabled: false,
			})

			await expect(
				caller.hotPressControl({ location: loc(1, 0, 0), direction: true, surfaceId: 'tablet' })
			).rejects.toMatchObject({ cause: { name: 'UserError', kind: 'forbidden' } })
			expect(controlsController.pressControl).not.toHaveBeenCalled()
		})

		it('still presses from the admin interface when Web Buttons are disabled', async () => {
			const { caller, controlsController } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
				webButtonsEnabled: false,
			})

			await caller.hotPressControl({ location: loc(1, 0, 0), direction: true, surfaceId: 'grid' })

			expect(controlsController.pressControl).toHaveBeenCalled()
		})
	})

	describe('hotAbortControl', () => {
		it('aborts only the control at the location', async () => {
			const { caller, controlsController, controlsMap } = setup({
				cells: [
					{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') },
					{ location: loc(1, 0, 1), controlId: CreateBankControlId('ctrlB') },
				],
			})

			await caller.hotAbortControl({ location: loc(1, 0, 0) })

			expect(controlsMap.get(CreateBankControlId('ctrlA')).abortDelayedActions).toHaveBeenCalledWith(false, null, 0)
			expect(controlsMap.get(CreateBankControlId('ctrlB')).abortDelayedActions).not.toHaveBeenCalled()
			expect(controlsController.abortAllDelayedActions).not.toHaveBeenCalled()
		})

		it('does nothing when there is no control at the location', async () => {
			const { caller, controlsController } = setup()

			await caller.hotAbortControl({ location: loc(1, 0, 0) })

			expect(controlsController.abortAllDelayedActions).not.toHaveBeenCalled()
		})
	})

	describe('setOptionsField', () => {
		it('delegates to the control when it supports options', async () => {
			const { caller, controlsMap } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			const result = await caller.setOptionsField({
				controlId: CreateBankControlId('ctrlA'),
				change: { controlType: 'button-layered', key: 'notes', value: 'hello' },
			})

			expect(result).toBe(true)
			expect(controlsMap.get(CreateBankControlId('ctrlA')).optionsSetField).toHaveBeenCalledWith({
				controlType: 'button-layered',
				key: 'notes',
				value: 'hello',
			})
		})

		it('refuses a change for another type of control', async () => {
			const { caller, controlsMap } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			await expect(
				caller.setOptionsField({
					controlId: CreateBankControlId('ctrlA'),
					change: { controlType: 'trigger', key: 'name', value: 'hello' },
				})
			).rejects.toThrow(/is a button-layered, not a trigger/)
			expect(controlsMap.get(CreateBankControlId('ctrlA')).optionsSetField).not.toHaveBeenCalled()
		})

		it('refuses an option that type of control does not have, or a value the option does not allow', async () => {
			const { caller } = setup({
				cells: [{ location: loc(1, 0, 0), controlId: CreateBankControlId('ctrlA') }],
			})

			for (const change of [
				{ controlType: 'button-layered', key: 'text', value: 'hello' },
				{ controlType: 'button-layered', key: 'rotaryActions', value: 'yes' },
			]) {
				await expect(
					caller.setOptionsField({ controlId: CreateBankControlId('ctrlA'), change: change as any })
				).rejects.toThrow()
			}
		})

		it('returns false when the control does not exist', async () => {
			const { caller } = setup()

			const result = await caller.setOptionsField({
				controlId: CreateBankControlId('missing'),
				change: { controlType: 'button-layered', key: 'notes', value: 'hello' },
			})

			expect(result).toBe(false)
		})
	})
})
