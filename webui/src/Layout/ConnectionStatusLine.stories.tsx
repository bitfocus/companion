import type { Meta, StoryObj } from '@storybook/react-vite'
import { ConnectionStatusLine } from './ConnectionStatusLine'

/** The live line on the startup screen and the Connection Lost overlay, while the page can't reach Companion */
const meta = {
	component: ConnectionStatusLine,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof ConnectionStatusLine>

export default meta
type Story = StoryObj<typeof meta>

/** The elapsed time counts up from when it mounts, and the host is the page's own */
export const Default: Story = {}
