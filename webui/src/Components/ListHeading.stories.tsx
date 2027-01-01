import { faHandPointer, faPencil } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { ActionExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import { ExecutionModeButton } from '~/Controls/Components/ExecutionModeButton'
import { Button } from './Button'
import { ListHeading } from './ListHeading'

function ActionsHeading(): React.JSX.Element {
	const [executionMode, setExecutionMode] = useState<ActionExecutionMode>('concurrent')

	return (
		<ListHeading
			heading={
				<div className="flex items-center gap-2">
					<FontAwesomeIcon icon={faHandPointer} className="text-primary text-xs" />
					<span>Press actions</span>
				</div>
			}
			subheading={null}
			actions={
				<>
					<ExecutionModeButton value={executionMode} setValue={setExecutionMode} />
					<Button title="Configure" size="sm">
						<FontAwesomeIcon icon={faPencil} />
					</Button>
				</>
			}
			collapse={{ canExpandAll: false, canCollapseAll: true, expandAll: () => {}, collapseAll: () => {} }}
		/>
	)
}

const meta = {
	title: 'Components/List heading',
	component: ActionsHeading,
} satisfies Meta<typeof ActionsHeading>

export default meta
type Story = StoryObj<typeof meta>

/** The heading of a list of actions, with its buttons */
export const Default: Story = {}

/** When the heading is narrow, expand and collapse all are only icons */
export const Narrow: Story = {
	render: () => (
		<div className="w-80">
			<ActionsHeading />
		</div>
	),
}
