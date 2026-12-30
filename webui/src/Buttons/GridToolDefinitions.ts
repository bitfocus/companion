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
} from '@fortawesome/free-solid-svg-icons'
import type { GridToolId } from './GridTools/index.js'

export interface GridToolDefinition {
	id: GridToolId
	label: string
	icon: IconDefinition
	/** What the tool does, shown after its label in the hint under the toolbar, so short */
	description: string
	/** Set for a tool that does something irreversible or live, so it can shout about being active */
	dangerous?: boolean
}

/**
 * Select and press decide what a plain tap does; the rest are the pick-then-place tools that used to
 * live in a bar underneath the grid.
 */
export const NAVIGATION_TOOLS: readonly GridToolDefinition[] = [
	{
		id: 'select',
		label: 'Select',
		icon: faArrowPointer,
		description: 'Click to edit a button, drag to select several',
	},
	{ id: 'multi-select', label: 'Multi', icon: faSquareCheck, description: 'Each click adds or removes a button' },
	{ id: 'arrange', label: 'Arrange', icon: faUpDownLeftRight, description: 'Drag any button to move it' },
	{
		id: 'press',
		label: 'Press',
		icon: faHandPointer,
		description: 'Clicking a button runs its actions',
		dangerous: true,
	},
]

export const TRANSFER_TOOLS: readonly GridToolDefinition[] = [
	{ id: 'copy', label: 'Copy', icon: faCopy, description: 'Copy a button somewhere else' },
	{ id: 'move', label: 'Move', icon: faArrowsAlt, description: 'Move a button somewhere else' },
	{ id: 'swap', label: 'Swap', icon: faArrowsLeftRight, description: 'Swap two buttons' },
	{ id: 'delete', label: 'Delete', icon: faTrash, description: 'Clear a button', dangerous: true },
]

const TOOLS_BY_ID = new Map<GridToolId, GridToolDefinition>(
	[...NAVIGATION_TOOLS, ...TRANSFER_TOOLS].map((tool) => [tool.id, tool])
)

export function gridToolDefinition(id: GridToolId): GridToolDefinition | undefined {
	return TOOLS_BY_ID.get(id)
}
