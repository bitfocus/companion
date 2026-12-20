import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { ButtonGridStore } from '../ButtonGridStore.js'
import { ButtonGridToolbar } from '../ButtonGridToolbar.js'
import { ButtonGridViewProvider, type ButtonGridView } from '../ButtonGridViewContext.js'
import { locationsInRectangle } from '../GridGeometry.js'
import { GridHint } from '../GridHint.js'
import type { GridToolActions } from '../GridTools/index.js'

function at(row: number, column: number, pageNumber = 1): ControlLocation {
	return { pageNumber, row, column }
}

/**
 * The toolbar changes the grid's state and the hint over the grid reports it, so what is worth checking
 * is that arming a tool, stepping through it and cancelling all show up in what the hint says.
 */
function setup() {
	const store = new ButtonGridStore()
	const actions: GridToolActions = {
		openEditor: vi.fn(),
		press: vi.fn(),
		rotate: vi.fn(),
		transfer: vi.fn(),
		clearButtons: vi.fn(),
		// Tests act on a grid where every cell holds a button unless they say otherwise
		isOccupied: vi.fn(() => true),
		pasteAt: vi.fn(),
		fitsOnGrid: vi.fn(() => true),
	}
	const view: ButtonGridView = { store, actions, onContextMenu: vi.fn() }

	const utils = render(
		<ButtonGridViewProvider value={view}>
			<ButtonGridToolbar />
			<GridHint />
		</ButtonGridViewProvider>
	)

	return { store, actions, ...utils }
}

describe('the grid toolbar', () => {
	it('offers every tool', () => {
		setup()

		for (const label of ['Select', 'Arrange', 'Press', 'Copy', 'Move', 'Swap', 'Delete']) {
			expect(screen.getByRole('button', { name: new RegExp(label) })).toBeInTheDocument()
		}
	})

	it('marks the active tool as pressed', () => {
		setup()

		expect(screen.getByRole('button', { name: /Select/ })).toHaveAttribute('aria-pressed', 'true')
		expect(screen.getByRole('button', { name: /Copy/ })).toHaveAttribute('aria-pressed', 'false')
	})

	it('describes the active tool at rest, rather than leaving an empty band', () => {
		setup()

		expect(screen.queryByText(/Press the button/)).not.toBeInTheDocument()
		expect(screen.getByText('Click to edit a button, drag to select several')).toBeInTheDocument()
		// The buttons already announce their own descriptions, so the live region stays quiet
		expect(screen.getByRole('status')).toHaveTextContent('')
		// Cancel keeps its place rather than appearing and disappearing, so the bar does not reflow
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
	})

	it('picking a tool asks for a source', () => {
		const { store } = setup()

		fireEvent.click(screen.getByRole('button', { name: /Copy/ }))

		expect(store.activeToolId).toBe('copy')
		expect(screen.getByText('Press the button you want to copy')).toBeInTheDocument()
		expect(screen.getByRole('button', { name: /Cancel/ })).toBeInTheDocument()
	})

	it('the hint follows the tool to its next step', () => {
		const { store, actions } = setup()

		fireEvent.click(screen.getByRole('button', { name: /Copy/ }))
		act(() => store.handleTap(at(1, 1), { range: false, toggle: false }, actions))

		expect(screen.getByText('Where do you want it?')).toBeInTheDocument()
	})

	it('cancel unwinds one step, then leaves the tool', () => {
		const { store, actions } = setup()

		fireEvent.click(screen.getByRole('button', { name: /Copy/ }))
		act(() => store.handleTap(at(1, 1), { range: false, toggle: false }, actions))

		fireEvent.click(screen.getByRole('button', { name: /Cancel/ }))
		expect(store.activeToolId).toBe('copy')
		expect(screen.getByText('Press the button you want to copy')).toBeInTheDocument()

		fireEvent.click(screen.getByRole('button', { name: /Cancel/ }))
		expect(store.activeToolId).toBe('select')
	})

	it('clicking the active tool again is the quick way back to select', () => {
		const { store } = setup()

		fireEvent.click(screen.getByRole('button', { name: /Press/ }))
		expect(store.activeToolId).toBe('press')

		fireEvent.click(screen.getByRole('button', { name: /Press/ }))
		expect(store.activeToolId).toBe('select')
	})

	it('shows what is selected once there is more than one', () => {
		const { store } = setup()

		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		expect(screen.getByText(/2 buttons selected/)).toBeInTheDocument()
		expect(screen.getByText(/on page 1/)).toBeInTheDocument()
	})

	it('stays quiet for a single selected button, which the editor already covers', () => {
		const { store } = setup()

		act(() => store.selectWithModifiers(at(1, 1), { range: false, toggle: false }))

		expect(screen.queryByText(/selected/)).not.toBeInTheDocument()
	})

	it('picking a transfer tool with a selection skips straight to the destination', () => {
		const { store } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		fireEvent.click(screen.getByRole('button', { name: 'Move' }))

		expect(store.activeToolId).toBe('move')
		expect(screen.getByText('Where do you want it?')).toBeInTheDocument()
	})

	it('does not repeat the transfer tools in the selection bar', () => {
		const { store } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		// The palette above already acts on the selection; a second copy of it is just more chrome
		expect(screen.getAllByRole('button', { name: /Copy/ })).toHaveLength(1)
		expect(screen.getAllByRole('button', { name: /Swap/ })).toHaveLength(1)
	})

	it('deleting offers to clear the selection, so touch has a way to do it', () => {
		const { store, actions } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

		expect(actions.clearButtons).toHaveBeenCalledWith([at(1, 1), at(1, 2)])
	})

	it('cancel drops the selection', () => {
		const { store } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

		expect(store.selectionCount).toBe(0)
	})

	it('offers cancel only when there is something to unwind', () => {
		const { store } = setup()
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()

		act(() => store.selectWithModifiers(at(1, 1), { range: false, toggle: false }))
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
	})

	it('offers cancel in press mode, which is the other way out of it', () => {
		// Escape leaves press mode, so the button that does the same thing must not be greyed out
		setup()

		fireEvent.click(screen.getByRole('button', { name: 'Press' }))

		expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
	})

	it('leaves press mode when cancelled', () => {
		const { store } = setup()
		fireEvent.click(screen.getByRole('button', { name: 'Press' }))

		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

		expect(store.activeToolId).toBe('select')
	})

	it('says when a cut or copy is waiting, rather than leaving the marks unexplained', () => {
		const { store } = setup()

		act(() => store.setClipboard([at(1, 1), at(1, 2)], 'cut'))

		expect(screen.getByText(/2 buttons cut/)).toBeInTheDocument()
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
	})

	it('reports the cut ahead of the selection it was made from', () => {
		const { store } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))
		act(() => store.setClipboard([at(1, 1), at(1, 2)], 'copy'))

		// Otherwise the copy - the half you cannot see - stays hidden behind the selection count
		expect(screen.getByText(/2 buttons copied/)).toBeInTheDocument()
	})

	it('cancel clears a pending cut', () => {
		const { store } = setup()
		act(() => store.setClipboard([at(1, 1)], 'cut'))

		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

		expect(store.clipboard).toBeNull()
	})

	it('warns of press mode under the toolbar, rather than in a banner that shoves the grid down', () => {
		setup()

		fireEvent.click(screen.getByRole('button', { name: 'Press' }))

		expect(screen.getByText(/clicking a button will run its actions/)).toBeInTheDocument()
	})

	it('teaches Escape while a tool is part-way through, leaving the button to the toolbar', () => {
		setup()

		fireEvent.click(screen.getByRole('button', { name: /Copy/ }))

		expect(screen.getByText('Esc')).toBeInTheDocument()
		expect(screen.getAllByRole('button', { name: /Cancel/ })).toHaveLength(1)
	})

	it('pastes a pending copy at the focused button', () => {
		const { store, actions } = setup()
		act(() => store.selectWithModifiers(at(2, 2), { range: false, toggle: false }))
		act(() => store.setClipboard([at(1, 1)], 'copy'))

		fireEvent.click(screen.getByRole('button', { name: /Paste/ }))

		expect(actions.pasteAt).toHaveBeenCalledWith(at(2, 2))
	})

	it('teaches the clipboard keys for a selection without adding buttons for them', () => {
		const { store } = setup()
		act(() => store.selectLocations(locationsInRectangle(at(1, 1), at(1, 2)), at(1, 1), false))

		expect(screen.getByText('Cut')).toBeInTheDocument()
		expect(screen.queryByRole('button', { name: /Cut/ })).not.toBeInTheDocument()
		expect(screen.getByText('Deselect')).toBeInTheDocument()
	})
})

describe('the hint describing a tool before it is picked', () => {
	// Leaving a tool clears its description after a moment, so the gap to the next tool doesn't flash
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('says what a hovered tool does, and goes back to the active one when the pointer leaves', () => {
		setup()
		const copy = screen.getByRole('button', { name: 'Copy' })

		fireEvent.pointerEnter(copy)
		// Named as well, since the buttons are icons and have no tooltip of their own
		expect(document.querySelector('.grid-hint-tool')).toHaveTextContent('Copy Copy a button somewhere else')
		expect(copy).not.toHaveAttribute('title')
		expect(copy).toHaveAccessibleDescription('Copy a button somewhere else')
		expect(screen.queryByText('Click to edit a button, drag to select several')).not.toBeInTheDocument()

		fireEvent.pointerLeave(copy)
		act(() => {
			vi.runOnlyPendingTimers()
		})
		expect(screen.queryByText('Copy a button somewhere else')).not.toBeInTheDocument()
		expect(screen.getByText('Click to edit a button, drag to select several')).toBeInTheDocument()
	})

	it('goes straight from one tool to the next, without the active tool in between', () => {
		setup()
		const copy = screen.getByRole('button', { name: 'Copy' })
		const move = screen.getByRole('button', { name: 'Move' })

		fireEvent.pointerEnter(copy)
		fireEvent.pointerLeave(copy)
		// In the gap between the two
		expect(screen.getByText('Copy a button somewhere else')).toBeInTheDocument()

		fireEvent.pointerEnter(move)
		act(() => {
			vi.runOnlyPendingTimers()
		})
		expect(screen.getByText('Move a button somewhere else')).toBeInTheDocument()
		expect(screen.queryByText('Click to edit a button, drag to select several')).not.toBeInTheDocument()
	})

	it('follows keyboard focus as well as the pointer', () => {
		setup()
		const swap = screen.getByRole('button', { name: 'Swap' })

		act(() => swap.focus())
		expect(screen.getByText('Swap two buttons')).toBeInTheDocument()

		act(() => swap.blur())
		act(() => {
			vi.runOnlyPendingTimers()
		})
		expect(screen.queryByText('Swap two buttons')).not.toBeInTheDocument()
	})

	it('gives way to the next step once the hovered tool is picked', () => {
		setup()
		const copy = screen.getByRole('button', { name: 'Copy' })

		fireEvent.pointerEnter(copy)
		fireEvent.click(copy)

		expect(screen.getByText('Press the button you want to copy')).toBeVisible()
		expect(screen.queryByText('Copy a button somewhere else')).not.toBeInTheDocument()
	})

	it('covers a live message while hovering, but keeps it in the live region', () => {
		const { store } = setup()
		act(() => store.setClipboard([at(1, 1)], 'copy'))

		fireEvent.pointerEnter(screen.getByRole('button', { name: 'Move' }))

		expect(screen.getByText('Move a button somewhere else')).toBeInTheDocument()
		expect(screen.getByRole('status')).toHaveTextContent('1 button copied')
		expect(screen.getByRole('status')).toHaveClass('sr-only')
	})

	it('leaves a preview set by another tool alone when the pointer leaves', () => {
		const { store } = setup()

		act(() => store.setPreviewTool('swap'))
		fireEvent.pointerLeave(screen.getByRole('button', { name: 'Copy' }))
		act(() => {
			vi.runOnlyPendingTimers()
		})

		expect(store.previewToolId).toBe('swap')
	})
})
