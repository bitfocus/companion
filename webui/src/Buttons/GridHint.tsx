import './GridHint.css'
import { faHandPointer } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import { memo } from 'react'
import { formatLocation } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { Button } from '~/Components/Button.js'
import { Kbd } from '~/Components/Kbd.js'
import { IS_APPLE_PLATFORM } from '~/util/platform.js'
import type { GridClipboard } from './ButtonGridStore.js'
import {
	useButtonGridView,
	useGridBackStep,
	useGridClipboard,
	useGridFocus,
	useGridHint,
	useGridPressMode,
	useGridSelectionCount,
	useGridSelectionPageNumber,
} from './ButtonGridViewContext.js'
import type { GridBackStep, GridToolActions } from './GridTools/index.js'

interface GridHintMessage {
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
	/** What Escape does next */
	backStep: GridBackStep | null
}

/** What the grid is in the middle of, in a sentence, or null when it is in nothing worth saying */
function gridHintMessage({
	pressMode,
	hint,
	clipboard,
	selectionCount,
	selectionPageNumber,
}: GridHintState): GridHintMessage | null {
	if (pressMode) return { text: 'Press mode — clicking a button will run its actions', tone: 'danger' }

	if (hint) return { text: hint, tone: null }

	// Ahead of the selection count: a pending cut or copy is an operation waiting to happen, where a
	// selection is only a highlight. It is also the half that was invisible, which is how buttons
	// ended up marked on the grid with nothing saying why.
	if (clipboard) {
		const single = clipboard.locations.length === 1
		const count = single ? '1 button' : `${clipboard.locations.length} buttons`
		return {
			text: `${count} ${clipboard.mode === 'cut' ? 'cut' : 'copied'} — paste to place ${single ? 'it' : 'them'}`,
			tone: null,
		}
	}

	// A single selected button needs no words: the editor beside the grid already shows it
	if (selectionCount > 1) {
		const page = selectionPageNumber !== null ? ` on page ${selectionPageNumber}` : ''
		return { text: `${selectionCount} buttons selected${page}`, tone: null }
	}

	return null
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

/** The keyboard shortcuts that mean something right now, mirroring useGridKeyboard */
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

	// Only shown beside something else to do: a lone selection needs no words (see gridHintMessage)
	if (state.backStep && (shortcuts.length > 0 || state.pressMode || state.hint)) {
		shortcuts.push({
			keys: 'Esc',
			label: state.backStep.label,
			title: state.backStep.title,
			run: null,
			disabled: false,
		})
	}

	return shortcuts
}

/**
 * The grid's current instruction, in a strip under the grid: near where the eye already is, the full width
 * of the panel so it is said in full, and covering none of the buttons it is asking about.
 *
 * Beside it, the shortcuts that apply: the ones nothing else on screen does (paste) are buttons too.
 *
 * Always there, so the grid doesn't jump as hints come and go, and screen readers hear each change.
 */
function ShortcutContent({ shortcut }: { shortcut: GridShortcut }): React.JSX.Element {
	return (
		<>
			<Kbd>{shortcut.keys}</Kbd>
			<span className="grid-hint-shortcut-label">{shortcut.label}</span>
		</>
	)
}

export const GridHint = memo(function GridHint(): React.JSX.Element {
	const { actions } = useButtonGridView()
	const state: GridHintState = {
		pressMode: useGridPressMode(),
		hint: useGridHint(),
		clipboard: useGridClipboard(),
		selectionCount: useGridSelectionCount(),
		selectionPageNumber: useGridSelectionPageNumber(),
		backStep: useGridBackStep(),
	}
	const focus = useGridFocus()

	const message = gridHintMessage(state)
	const shortcuts = gridShortcuts(state, focus, actions)

	return (
		<div className={classNames('grid-hint', { 'grid-hint-danger': message?.tone === 'danger' })}>
			<div className="grid-hint-message" role="status" title={message?.text}>
				{message?.tone === 'danger' && <FontAwesomeIcon icon={faHandPointer} />}
				<span className="grid-hint-text">{message?.text}</span>
			</div>

			{shortcuts.length > 0 && (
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
								<ShortcutContent shortcut={shortcut} />
							</Button>
						) : (
							<span key={shortcut.label} className="grid-hint-shortcut-hint" title={shortcut.title}>
								<ShortcutContent shortcut={shortcut} />
							</span>
						)
					)}
				</div>
			)}
		</div>
	)
})
