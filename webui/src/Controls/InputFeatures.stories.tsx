import type { Meta, StoryObj } from '@storybook/react-vite'
import { FormLabel } from '~/Components/Form.js'
import { InputFeatureIcons } from './InputFeatures'

const meta = {
	component: InputFeatureIcons,
	render: (args) => (
		<FormLabel htmlFor={undefined} column="sm">
			Text
			<InputFeatureIcons {...args} />
		</FormLabel>
	),
} satisfies Meta<typeof InputFeatureIcons>

export default meta
type Story = StoryObj<typeof meta>

export const AllVariables: Story = {
	args: { variables: 'all' },
}

export const GlobalVariablesOnly: Story = {
	args: { variables: 'global' },
}

export const NoFeatures: Story = {
	args: {},
}
