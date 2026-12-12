import { faAdd, faFileExport } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Button } from '~/Components/Button'
import { PageToolbar } from './PageToolbar'

const meta = {
	component: PageToolbar,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, maxWidth: 640, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof PageToolbar>

export default meta
type Story = StoryObj<typeof meta>

export const Actions: Story = {
	args: {
		children: (
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<Button color="primary" size="sm">
					<FontAwesomeIcon icon={faAdd} className="me-1.5" /> Add Trigger
				</Button>
				<Button color="secondary" size="sm">
					<FontAwesomeIcon icon={faFileExport} className="me-1.5" /> Export All
				</Button>
			</div>
		),
	},
}

export const Description: Story = {
	args: {
		children: (
			<p className="text-xs text-muted mb-0">
				Network endpoints for controlling Companion remotely. Select one to change its settings.
			</p>
		),
	},
}
