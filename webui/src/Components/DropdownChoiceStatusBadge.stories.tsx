import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { DropdownChoiceStatusBadge } from './DropdownChoiceStatusBadge'

const meta = {
	component: DropdownChoiceStatusBadge,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof DropdownChoiceStatusBadge>

export default meta
type Story = StoryObj<typeof meta>

/** The value is not one of the fixed choices */
export const Invalid: Story = {
	args: { status: 'invalid' },
	play: async ({ canvas }) => {
		await expect(canvas.getByText('Invalid')).toBeVisible()
	},
}

/** The choices come from the connection, and haven't arrived yet */
export const Searching: Story = {
	args: { status: 'searching' },
}

/** The choices come from the connection, and the value isn't among them */
export const NotFound: Story = {
	args: { status: 'not-found' },
}

/** A field can name the problem more precisely */
export const CustomLabel: Story = {
	args: { status: 'invalid', label: 'Unavailable' },
	play: async ({ canvas }) => {
		await expect(canvas.getByText('Unavailable')).toBeVisible()
	},
}
