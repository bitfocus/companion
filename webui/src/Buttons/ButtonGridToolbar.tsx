import { faXmark } from '@fortawesome/free-solid-svg-icons'
import { memo, useCallback, useEffect, useRef } from 'react'
import { Toolbar } from '~/Components/Toolbar.js'
import { useButtonGridView, useGridActiveToolId, useGridBackStep } from './ButtonGridViewContext.js'
import { NAVIGATION_TOOLS, TRANSFER_TOOLS, type GridToolDefinition } from './GridToolDefinitions.js'
import type { GridToolId } from './GridTools/index.js'

/**
 * How long a tool's description outlives the pointer leaving it. Long enough to cross the gap to the next tool,
 * whose arrival takes over, so sweeping along the bar doesn't flash back to the active tool in between.
 */
const PREVIEW_CLEAR_DELAY_MS = 150

export const ButtonGridToolbar = memo(function ButtonGridToolbar(): React.JSX.Element {
	const { store, actions } = useButtonGridView()
	const activeToolId = useGridActiveToolId()
	// Something to unwind, which Escape does too, so the button that means the same thing is greyed out only when
	// Escape has nothing to do
	const backStep = useGridBackStep()

	const selectTool = useCallback(
		(id: GridToolId) => {
			// Choosing the tool you are already in is the quickest way back to normal
			store.setTool(id === store.activeToolId ? 'select' : id, actions)
		},
		[store, actions]
	)

	const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
	const cancelClear = useCallback(() => {
		if (clearTimer.current !== null) clearTimeout(clearTimer.current)
		clearTimer.current = null
	}, [])
	useEffect(() => cancelClear, [cancelClear])

	const previewTool = useCallback(
		(id: GridToolId, previewing: boolean) => {
			cancelClear()
			if (previewing) {
				store.setPreviewTool(id)
			} else {
				clearTimer.current = setTimeout(() => {
					clearTimer.current = null
					// Only clear our own preview: the pointer can leave one tool while keyboard focus rests on another
					if (store.previewToolId === id) store.setPreviewTool(null)
				}, PREVIEW_CLEAR_DELAY_MS)
			}
		},
		[store, cancelClear]
	)

	const cancel = useCallback(() => store.goBack(actions), [store, actions])

	const renderTool = (tool: GridToolDefinition) => {
		const active = tool.id === activeToolId

		return (
			<Toolbar.Button
				key={tool.id}
				icon={tool.icon}
				title={tool.description}
				// The toolbar carries no visible text of its own - the hint under it says which tool is active
				ariaLabel={tool.label}
				active={active}
				pressed={active}
				tone={tool.dangerous ? 'danger' : undefined}
				onClick={() => selectTool(tool.id)}
				onPreviewChange={(previewing) => previewTool(tool.id, previewing)}
			/>
		)
	}

	return (
		<div className="button-grid-toolbar">
			<Toolbar.Root orientation="horizontal">
				{/* Grouped so that a toolbar narrow enough to wrap breaks between the modes and the
				    pick-then-place tools, rather than mid-group */}
				<Toolbar.Group>{NAVIGATION_TOOLS.map(renderTool)}</Toolbar.Group>
				<Toolbar.Separator />
				<Toolbar.Group>{TRANSFER_TOOLS.map(renderTool)}</Toolbar.Group>

				{/* What the tool wants is said under the toolbar (GridHint), which has room for it */}
				<Toolbar.Tail>
					<Toolbar.Button
						icon={faXmark}
						title="Stop what the grid is in the middle of"
						ariaLabel="Cancel"
						onClick={cancel}
						disabled={!backStep}
						onPreviewChange={null}
					/>
				</Toolbar.Tail>
			</Toolbar.Root>
		</div>
	)
})
