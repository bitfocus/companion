import { memo, useCallback, useEffect, useRef } from 'react'
import { Toolbar } from '~/Components/Toolbar.js'
import { useButtonGridView, useGridActiveToolId } from './ButtonGridViewContext.js'
import { GridHint } from './GridHint.js'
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

	const renderTool = (tool: GridToolDefinition) => {
		const active = tool.id === activeToolId

		return (
			<Toolbar.Button
				key={tool.id}
				icon={tool.icon}
				title={tool.description}
				// The buttons carry no visible text of their own - the hint beside them says which tool is active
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

				<GridHint />
			</Toolbar.Root>
		</div>
	)
})
