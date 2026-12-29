import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import type { ActionExecutionMode, ChildExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import { ExecutionModeField } from './ExecutionModeField'
import { ExecutionModeContext } from './ExecutionModes'

interface StoryArgs {
	value: ChildExecutionMode
	/** The mode of the actions the field is in */
	inherited: ActionExecutionMode | null
	disabled: boolean
}

const meta = {
	title: 'Controls/Execution mode field',
	args: {
		value: 'inherit',
		inherited: 'sequential',
		disabled: false,
	},
	argTypes: {
		value: { control: 'inline-radio', options: ['inherit', 'concurrent', 'sequential'] },
		inherited: { control: 'inline-radio', options: ['concurrent', 'sequential', null] },
	},
	render: function Render() {
		const [{ value, inherited, disabled }, setArgs] = useArgs<StoryArgs>()

		return (
			<ExecutionModeContext.Provider value={inherited}>
				<ExecutionModeField
					id="execution-mode"
					value={value}
					setValue={(newValue) => setArgs({ value: newValue })}
					disabled={disabled}
				/>
			</ExecutionModeContext.Provider>
		)
	},
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

/** A group which runs its actions in the mode of the actions it is in, as a new group does */
export const Inherit: Story = {}

/** A group which sets its own mode */
export const Concurrent: Story = {
	args: { value: 'concurrent' },
}

/** Outside a list of actions, where there is no mode to inherit */
export const InheritUnknown: Story = {
	args: { inherited: null },
}
