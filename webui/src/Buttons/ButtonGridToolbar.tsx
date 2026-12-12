import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import {
	faArrowPointer,
	faArrowsAlt,
	faArrowsLeftRight,
	faCopy,
	faHandPointer,
	faSquareCheck,
	faTrash,
	faUpDownLeftRight,
	faXmark,
} from '@fortawesome/free-solid-svg-icons'
import { memo, useCallback } from 'react'
import { Toolbar } from '~/Components/Toolbar.js'
import { PRIMARY_MODIFIER_LABEL } from '~/util/platform.js'
import {
	useButtonGridView,
	useGridActiveToolId,
	useGridClipboard,
	useGridHint,
	useGridPressMode,
	useGridSelectionCount,
} from './ButtonGridViewContext.js'
import type { GridToolId } from './GridTools/index.js'

interface ToolDefinition {
	id: GridToolId
	label: string
	icon: IconDefinition
	title: string
	/** Set for a tool that does something irreversible or live, so it can shout about being active */
	dangerous?: boolean
}

/**
 * Select and press decide what a plain tap does; the rest are the pick-then-place tools that used to
 * live in a bar underneath the grid.
 */
const NAVIGATION_TOOLS: ToolDefinition[] = [
	{
		id: 'select',
		label: 'Select',
		icon: faArrowPointer,
		title: `Select buttons. Shift-click selects a range, ${PRIMARY_MODIFIER_LABEL}-click adds or removes one, and ${PRIMARY_MODIFIER_LABEL}+Shift-click (or Enter) presses one for real.`,
	},
	{ id: 'multi-select', label: 'Multi', icon: faSquareCheck, title: 'Tap buttons to add or remove them' },
	{ id: 'arrange', label: 'Arrange', icon: faUpDownLeftRight, title: 'Drag any button to move it' },
	{
		id: 'press',
		label: 'Press',
		icon: faHandPointer,
		title: `Press buttons for real, running their actions. To press one without leaving another tool, ${PRIMARY_MODIFIER_LABEL}+Shift-click it or press Enter.`,
		dangerous: true,
	},
]

const TRANSFER_TOOLS: ToolDefinition[] = [
	{ id: 'copy', label: 'Copy', icon: faCopy, title: 'Copy a button somewhere else' },
	{ id: 'move', label: 'Move', icon: faArrowsAlt, title: 'Move a button somewhere else' },
	{ id: 'swap', label: 'Swap', icon: faArrowsLeftRight, title: 'Swap two buttons' },
	{ id: 'delete', label: 'Delete', icon: faTrash, title: 'Clear a button', dangerous: true },
]

export const ButtonGridToolbar = memo(function ButtonGridToolbar(): React.JSX.Element {
	const { store, actions } = useButtonGridView()
	const activeToolId = useGridActiveToolId()
	const pressMode = useGridPressMode()
	const hint = useGridHint()
	const selectionCount = useGridSelectionCount()
	const clipboard = useGridClipboard()

	const selectTool = useCallback(
		(id: GridToolId) => {
			// Choosing the tool you are already in is the quickest way back to normal
			store.setTool(id === store.activeToolId ? 'select' : id, actions)
		},
		[store, actions]
	)

	const cancel = useCallback(() => store.goBack(actions), [store, actions])

	const renderTool = (tool: ToolDefinition) => {
		const active = tool.id === activeToolId

		return (
			<Toolbar.Button
				key={tool.id}
				icon={tool.icon}
				title={tool.title}
				// The toolbar carries no visible text of its own - the status says which tool is active
				ariaLabel={tool.label}
				active={active}
				pressed={active}
				tone={tool.dangerous ? 'danger' : undefined}
				onClick={() => selectTool(tool.id)}
			/>
		)
	}

	// Something to unwind: a tool part-way through, a selection to drop, press mode to leave, or a cut
	// or copy waiting to be pasted. Escape unwinds all of them, so the button that means the same
	// thing should not be greyed out for any of them.
	const canCancel = hint !== null || selectionCount > 0 || pressMode || clipboard !== null

	return (
		<div className="button-grid-toolbar">
			<Toolbar.Root orientation="horizontal">
				{/* Grouped so that a toolbar narrow enough to wrap breaks between the modes and the
				    pick-then-place tools, rather than mid-group */}
				<Toolbar.Group>{NAVIGATION_TOOLS.map(renderTool)}</Toolbar.Group>
				<Toolbar.Separator />
				<Toolbar.Group>{TRANSFER_TOOLS.map(renderTool)}</Toolbar.Group>

				{/* What the tool wants is said under the grid (GridHint), which has room for it */}
				<Toolbar.Tail>
					<Toolbar.Button
						icon={faXmark}
						title="Stop what the grid is in the middle of"
						ariaLabel="Cancel"
						onClick={cancel}
						disabled={!canCancel}
					/>
				</Toolbar.Tail>
			</Toolbar.Root>
		</div>
	)
})
