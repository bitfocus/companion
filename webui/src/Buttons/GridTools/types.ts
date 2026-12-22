import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { ButtonGridStore } from '../ButtonGridStore.js'
import type { GridButtonModifiers } from '../GridButtonPreview.js'

export type GridToolId = 'select' | 'multi-select' | 'press' | 'arrange' | 'copy' | 'move' | 'swap' | 'delete'

/** The operations that move button content from one place to another */
export type GridTransferOperation = 'copy' | 'move' | 'swap'

/** What Escape (or the toolbar's cancel) would do next, as the grid hint describes it */
export interface GridBackStep {
	/** A tool's own step, dropping a pending cut or copy, or leaving the tool for the default one */
	kind: 'tool' | 'clipboard' | 'leave-tool'
	label: string
	title: string
}

export interface GridTransferPair {
	fromLocation: ControlLocation
	toLocation: ControlLocation
}

/**
 * The things a tool can make happen. Deliberately not held by the store - they are passed in at the
 * moment of use, so a tool can never act through a stale callback.
 */
export interface GridToolActions {
	openEditor: (location: ControlLocation) => void
	press: (location: ControlLocation, isDown: boolean) => void
	/** Turn a knob, jog or shuttle by a signed number of steps: positive is rightward (clockwise) */
	rotate: (location: ControlLocation, delta: number) => void
	/**
	 * Move buttons about. Refuses a placement that would fall off the grid and asks before replacing
	 * anything, so `onApplied` runs only once the transfer has actually been sent.
	 */
	transfer: (
		operation: GridTransferOperation,
		pairs: GridTransferPair[],
		onApplied: () => void,
		/** The server refused it or the request failed, after `onApplied` had already run */
		onFailed: () => void
	) => void
	/** Asks the user to confirm, then clears */
	clearButtons: (locations: ControlLocation[]) => void
	/** Whether there is a button here at all */
	isOccupied: (location: ControlLocation) => boolean
	/** Place whatever is on the clipboard here, warning first if that would cost anything */
	pasteAt: (location: ControlLocation) => void
	/** Whether every one of these lands on the grid, rather than off the edge of it */
	fitsOnGrid: (locations: ControlLocation[]) => boolean
}

export interface GridToolContext {
	readonly store: ButtonGridStore
	readonly actions: GridToolActions
}

/**
 * One interaction mode of the grid. Exactly one is active at a time, and it alone decides what a tap
 * means.
 *
 * Tools are objects rather than a flag on the store so that each can own its own sequence of phases.
 * "Back" means something different for each - a two-phase transfer unwinds to its source step, while
 * select just drops what is selected - and expressing that as a method beats a growing pile of
 * conditionals at the call site.
 */
export interface GridTool {
	readonly id: GridToolId

	/** What to tell the user right now, or null when the tool has nothing to say */
	hint(ctx: GridToolContext): string | null

	/** Whether taps fire buttons for real rather than being interpreted */
	readonly pressMode: boolean

	/** Whether any button can be dragged, rather than only ones that are already selected */
	readonly dragAnyButton: boolean

	/**
	 * Which set this tool's pending changes would join, so they can be drawn in that set's colour.
	 *
	 * A dashed outline says "about to change"; the colour says what it is about to become part of,
	 * matching the solid outline already on the buttons that are there.
	 */
	readonly pendingChangesJoin: 'selection' | 'held-buttons'

	/**
	 * Whether dragging a box across the grid means anything right now.
	 *
	 * A method rather than a flag because it depends on where the tool has got to, and on what is
	 * held: a transfer wants a box while it is asking which buttons to take, and once it is asking
	 * where to put them only an additive one, which can add to what it is holding but never replace
	 * it by accident.
	 *
	 * Asked as the drag starts, so a box that would mean nothing is never drawn in the first place.
	 */
	allowsMarquee(additive: boolean): boolean

	/**
	 * A box was dragged out, and these are the buttons it covered.
	 *
	 * The view works out which those are, because only it knows how it is laid out: the infinite grid answers with
	 * the rectangle of cells, and a surface with the controls the box actually touched. `anchor` is where the drag
	 * started, for the tools which measure a later range from it.
	 */
	onMarquee(
		ctx: GridToolContext,
		locations: readonly ControlLocation[],
		anchor: ControlLocation,
		additive: boolean
	): void

	/**
	 * The pointer moved over this cell, or left the grid entirely.
	 *
	 * A tool that is about to place something uses this to show where it would go, so that is visible
	 * before the click rather than after it. The modifiers come along because they can change what
	 * the click would do, and so what there is to show.
	 */
	onHover(ctx: GridToolContext, location: ControlLocation | null, modifiers: GridButtonModifiers): void

	/** Buttons this tool has picked up and is about to act on, so the grid can mark them */
	getSourceLocations(): readonly ControlLocation[]

	/**
	 * @param carriedOver what the tool being replaced had picked up and not yet put down, so changing
	 * your mind about which tool should act on them does not cost you the picking
	 */
	onEnter(ctx: GridToolContext, carriedOver: readonly ControlLocation[]): void
	onExit(ctx: GridToolContext): void

	onTap(ctx: GridToolContext, location: ControlLocation, modifiers: GridButtonModifiers): void
	/** A plain arrow moved the selection onto this cell */
	onFocusMoved(ctx: GridToolContext, location: ControlLocation): void
	onPress(ctx: GridToolContext, location: ControlLocation, isDown: boolean): void
	onRotate(ctx: GridToolContext, location: ControlLocation, delta: number): void

	/**
	 * The step onBack would unwind, or null when there is nothing left to unwind and the grid should
	 * fall back to the default tool. Returns a constant, as it is read as a store snapshot.
	 */
	backStep(ctx: GridToolContext): GridBackStep | null
	/** Unwind the step backStep describes */
	onBack(ctx: GridToolContext): void

	onPageChanged(ctx: GridToolContext, pageNumber: number): void
}

/** Shared no-op behaviour, so each tool only writes the parts it actually cares about */
export abstract class GridToolBase implements GridTool {
	abstract readonly id: GridToolId

	readonly pressMode: boolean = false
	readonly dragAnyButton: boolean = false
	readonly pendingChangesJoin: 'selection' | 'held-buttons' = 'selection'

	hint(_ctx: GridToolContext): string | null {
		return null
	}

	getSourceLocations(): readonly ControlLocation[] {
		return []
	}

	allowsMarquee(_additive: boolean): boolean {
		return false
	}

	onMarquee(
		_ctx: GridToolContext,
		_locations: readonly ControlLocation[],
		_anchor: ControlLocation,
		_additive: boolean
	): void {
		// nothing by default
	}

	onHover(_ctx: GridToolContext, _location: ControlLocation | null, _modifiers: GridButtonModifiers): void {
		// nothing by default
	}

	onEnter(ctx: GridToolContext, carriedOver: readonly ControlLocation[]): void {
		// Handed back as a selection rather than dropped: a tool that has no use for buttons in hand
		// should still not be where a set you built up quietly disappears
		if (carriedOver.length > 0) ctx.store.setSelection([...carriedOver])
	}

	onExit(_ctx: GridToolContext): void {
		// nothing by default
	}

	onTap(_ctx: GridToolContext, _location: ControlLocation, _modifiers: GridButtonModifiers): void {
		// nothing by default
	}

	onFocusMoved(_ctx: GridToolContext, _location: ControlLocation): void {
		// nothing by default
	}

	onPress(_ctx: GridToolContext, _location: ControlLocation, _isDown: boolean): void {
		// nothing by default
	}

	onRotate(_ctx: GridToolContext, _location: ControlLocation, _delta: number): void {
		// nothing by default
	}

	backStep(_ctx: GridToolContext): GridBackStep | null {
		return null
	}

	onBack(_ctx: GridToolContext): void {
		// nothing by default
	}

	onPageChanged(_ctx: GridToolContext, _pageNumber: number): void {
		// A tool keeps working across a page change by default - copying between pages depends on it
	}
}
