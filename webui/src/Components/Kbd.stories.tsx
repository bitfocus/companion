import type { Meta, StoryObj } from '@storybook/react-vite'
import { Kbd } from './Kbd'

const meta = {
	component: Kbd,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof Kbd>

export default meta
type Story = StoryObj<typeof meta>

export const Single: Story = {
	args: { children: 'Esc' },
}

export const InText: Story = {
	args: { children: 'Esc' },
	render: () => (
		<p className="text-sm text-muted">
			<Kbd>⌘</Kbd> <Kbd>V</Kbd> to paste, <Kbd>↑</Kbd> <Kbd>↓</Kbd> to navigate, <Kbd>Esc</Kbd> to close
		</p>
	),
}
