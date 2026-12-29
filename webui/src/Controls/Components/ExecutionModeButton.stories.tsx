import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import type { ActionExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import { ExecutionModeButton } from './ExecutionModeButton'

const meta = {
	title: 'Controls/Execution mode',
	component: ExecutionModeButton,
	args: {
		value: 'concurrent',
		setValue: () => {},
	},
	render: function Render() {
		const [{ value }, setArgs] = useArgs<{ value: ActionExecutionMode }>()

		return <ExecutionModeButton value={value} setValue={(newValue) => setArgs({ value: newValue })} />
	},
} satisfies Meta<typeof ExecutionModeButton>

export default meta
type Story = StoryObj<typeof meta>

/** A list whose actions all start at once, as a new list does */
export const Concurrent: Story = {}

/** A list whose actions start one after the other */
export const Sequential: Story = {
	args: { value: 'sequential' },
}
