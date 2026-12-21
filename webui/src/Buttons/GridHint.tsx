import './GridHint.css'
import classNames from 'classnames'
import { memo, useCallback } from 'react'
import { formatLocation } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { Button } from '~/Components/Button.js'
import { Kbd } from '~/Components/Kbd.js'
import { IS_APPLE_PLATFORM } from '~/util/platform.js'
import type { GridClipboard } from './ButtonGridStore.js'
import {
	useButtonGridView,
	useGridActiveToolId,
	useGridBackStep,
	useGridClipboard,
	useGridFocus,
	useGridHint,
	useGridPressMode,
	useGridPreviewToolId,
	useGridSelectionCount,
	useGridSelectionPageNumber,
} from './ButtonGridViewContext.js'
import { gridToolDefinition, type GridToolDefinition } from './GridToolDefinitions.js'
import type { GridBackStep, GridToolActions, GridToolId } from './GridTools/index.js'

interface GridHintMessage {
	/** Leads the text in bold, as a tool's name leads its description */
	label: string | null
	text: string
	/** Set for a state that is live, so the hint carries the warning */
	tone: 'danger' | null
}

interface GridHintState {
	pressMode: boolean
	hint: string | null
	clipboard: GridClipboard | null
	selectionCount: number
	selectionPageNumber: number | null
}

/** What the grid is in the middle of, in a sentence, or null when it is in nothing worth saying */
function gridHintMessage({
	pressMode,
	hint,
	clipboard,
	selectionCount,
	selectionPageNumber,
}: GridHintState): GridHintMessage | null {
	if (pressMode) return { label: 'Press mode', text: 'Clicking a button runs its actions', tone: 'danger' }

	if (hint) return { label: null, text: hint, tone: null }

	// Ahead of the selection count: a pending cut or copy is an operation waiting to happen, where a
	// selection is only a highlight. It is also the half that was invisible, which is how buttons
	// ended up marked on the grid with nothing saying why.
	if (clipboard) {
		const single = clipboard.locations.length === 1
		const count = single ? '1 button' : `${clipboard.locations.length} buttons`
		return {
			label: `${count} ${clipboard.mode === 'cut' ? 'cut' : 'copied'}`,
			text: `Paste to place ${single ? 'it' : 'them'}`,
			tone: null,
		}
	}

	// A single selected button needs no words: the editor beside the grid already shows it
	if (selectionCount > 1) {
		const page = selectionPageNumber !== null ? ` on page ${selectionPageNumber}` : ''
		return { label: null, text: `${selectionCount} buttons selected${page}`, tone: null }
	}

	return null
}

/**
 * The tool to describe in place of the message: one being hovered or focused in the toolbar, or else the active
 * one when there is nothing more pressing to say, so the strip is never an empty band.
 *
 * A preview of the tool that is already active is ignored: clicking a tool leaves the pointer and focus on it,
 * and its next step (eg "Press the button you want to copy") matters more than a description of it.
 */
function describedTool(
	message: GridHintMessage | null,
	activeToolId: GridToolId,
	previewToolId: GridToolId | null
): GridToolDefinition | null {
	if (previewToolId !== null && previewToolId !== activeToolId) return gridToolDefinition(previewToolId) ?? null
	if (message) return null
	return gridToolDefinition(activeToolId) ?? null
}

interface GridShortcut {
	keys: string
	label: string
	title: string
	/**
	 * What clicking it does, or null for a key that is only taught here: the toolbar already has a button
	 * for it, and a second one would just be more chrome
	 */
	run: (() => void) | null
	disabled: boolean
}

function withModifier(key: string): string {
	return IS_APPLE_PLATFORM ? `⌘${key}` : `Ctrl+${key}`
}

/** The keyboard shortcuts that mean something right now, mirroring useGridKeyboard, apart from Escape (BackButton) */
function gridShortcuts(state: GridHintState, focus: ControlLocation | null, actions: GridToolActions): GridShortcut[] {
	const shortcuts: GridShortcut[] = []

	if (state.pressMode || state.hint) {
		// The tool has the grid; only Escape applies
	} else if (state.clipboard) {
		shortcuts.push({
			keys: withModifier('V'),
			label: 'Paste',
			title: focus ? `Paste at ${formatLocation(focus)}` : 'Select where to paste first',
			run: () => focus && actions.pasteAt(focus),
			disabled: !focus,
		})
	} else if (state.selectionCount > 1) {
		shortcuts.push(
			{ keys: withModifier('C'), label: 'Copy', title: 'Copy, to paste elsewhere', run: null, disabled: false },
			{ keys: withModifier('X'), label: 'Cut', title: 'Cut, to paste elsewhere', run: null, disabled: false },
			{ keys: IS_APPLE_PLATFORM ? '⌫' : 'Del', label: 'Clear', title: 'Clear them', run: null, disabled: false }
		)
	}

	return shortcuts
}

function ShortcutContent({ keys, label }: { keys: string; label: string }): React.JSX.Element {
	return (
		<>
			<Kbd>{keys}</Kbd>
			<span className="grid-hint-shortcut-label">{label}</span>
		</>
	)
}

/**
 * What Escape does next, as a button doing the same: the toolbar's way to cancel or exit. Not there when Escape
 * has nothing to do, rather than greyed out.
 */
function BackButton({ backStep }: { backStep: GridBackStep | null }): React.JSX.Element | null {
	const { store, actions } = useButtonGridView()
	const goBack = useCallback(() => store.goBack(actions), [store, actions])

	if (!backStep) return null

	return (
		<Button
			variant="ghost"
			size="sm"
			className="grid-hint-back inline-flex items-center gap-1.5"
			title={backStep.title}
			aria-label={backStep.label}
			aria-keyshortcuts="Escape"
			onClick={goBack}
		>
			<ShortcutContent keys="Esc" label={backStep.label} />
		</Button>
	)
}

/**
 * The grid's current instruction, at the end of the toolbar: next to the tools whose instructions it gives,
 * and covering none of the buttons it is asking about. It has a row of its own when the panel is narrow, so
 * it is said in full.
 *
 * With nothing to say, it describes the active tool instead, and while a tool is hovered or focused in the
 * toolbar, that one (see describedTool).
 *
 * Beside it, the shortcuts that apply: the ones nothing else on screen does (paste, cancel) are buttons too.
 *
 * Always there, so the grid doesn't jump as hints come and go, and screen readers hear each change.
 */
export const GridHint = memo(function GridHint(): React.JSX.Element {
	const { actions } = useButtonGridView()
	const state: GridHintState = {
		pressMode: useGridPressMode(),
		hint: useGridHint(),
		clipboard: useGridClipboard(),
		selectionCount: useGridSelectionCount(),
		selectionPageNumber: useGridSelectionPageNumber(),
	}
	const backStep = useGridBackStep()
	const focus = useGridFocus()
	const activeToolId = useGridActiveToolId()
	const previewToolId = useGridPreviewToolId()

	const message = gridHintMessage(state)
	const shortcuts = gridShortcuts(state, focus, actions)
	const tool = describedTool(message, activeToolId, previewToolId)
	const messageTitle = message && (message.label ? `${message.label}: ${message.text}` : message.text)

	return (
		<div className={classNames('grid-hint', { 'grid-hint-danger': !tool && message?.tone === 'danger' })}>
			<div
				className="grid-hint-message"
				title={tool ? `${tool.label}: ${tool.description}` : (messageTitle ?? undefined)}
			>
				{/* Stays the live region while a tool is described over it, so a screen reader still hears every
				    change of state, and not tool descriptions its buttons have already read out */}
				<span role="status" className={classNames('grid-hint-status', { 'sr-only': !!tool })}>
					<span className="grid-hint-text">
						{message?.label && <span className="grid-hint-label">{message.label}</span>} {message?.text}
					</span>
				</span>
				{tool && (
					<span className="grid-hint-tool" aria-hidden="true">
						<span className="grid-hint-text">
							<span className="grid-hint-label">{tool.label}</span> {tool.description}
						</span>
					</span>
				)}
			</div>

			{(shortcuts.length > 0 || backStep) && (
				<div className="grid-hint-shortcuts">
					{shortcuts.map((shortcut) =>
						shortcut.run ? (
							<Button
								key={shortcut.label}
								variant="ghost"
								size="sm"
								className="inline-flex items-center gap-1.5"
								title={shortcut.title}
								aria-label={shortcut.label}
								disabled={shortcut.disabled}
								onClick={shortcut.run}
							>
								<ShortcutContent keys={shortcut.keys} label={shortcut.label} />
							</Button>
						) : (
							<span key={shortcut.label} className="grid-hint-shortcut-hint" title={shortcut.title}>
								<ShortcutContent keys={shortcut.keys} label={shortcut.label} />
							</span>
						)
					)}
					<BackButton backStep={backStep} />
				</div>
			)}
		</div>
	)
})
