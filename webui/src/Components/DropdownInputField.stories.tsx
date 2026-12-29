import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, screen } from 'storybook/test'
import { DropdownInputField } from './DropdownInputField'
import { MenuPortalContext } from './MenuPortalContext'

const withPortal: Decorator = (Story) => (
	<MenuPortalContext.Provider value={document.body}>
		<Story />
	</MenuPortalContext.Provider>
)

const choices = [
	{ id: 'apple', label: 'Apple' },
	{ id: 'banana', label: 'Banana' },
	{ id: 'cherry', label: 'Cherry' },
	{ id: 'date', label: 'Date' },
	{ id: 'elderberry', label: 'Elderberry' },
]

const meta = {
	component: DropdownInputField,
	decorators: [withPortal],
	args: {
		htmlName: undefined,
		choices,
		value: 'apple',
		setValue: () => {},
		tooltip: '',
		disabled: false,
		searchLabelsOnly: true,
	},
	render: function Render(args) {
		const [, setArgs] = useArgs<{ value: string }>()
		return <DropdownInputField {...args} setValue={(v) => setArgs({ value: String(v) })} />
	},
} satisfies Meta<typeof DropdownInputField>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const WithAllowCustom: Story = {
	args: { allowCustom: true, value: 'my-custom-value', disableEditingCustom: false },
	argTypes: {
		disableEditingCustom: { control: 'boolean' },
	},
}

export const WithValidation: Story = {
	args: { checkValid: (v) => v !== 'banana' },
}

export const Disabled: Story = {
	args: { disabled: true },
}

export const GroupedChoices: Story = {
	args: {
		choices: [
			{
				label: 'Fruits',
				options: [
					{ id: 'apple', label: 'Apple' },
					{ id: 'banana', label: 'Banana' },
				],
			},
			{
				label: 'Veggies',
				options: [
					{ id: 'carrot', label: 'Carrot' },
					{ id: 'potato', label: 'Potato' },
				],
			},
		],
		value: 'apple',
	},
}

/** dynamicChoices 'waiting': the choices haven't arrived yet, so the saved value is shown as is */
export const DynamicChoicesSearching: Story = {
	args: { choices: [], value: 'apple', dynamicChoices: 'waiting' },
	play: async ({ canvas, userEvent }) => {
		const input = canvas.getByRole('combobox')
		await expect(input).toHaveValue('apple')
		await expect(canvas.getByText('Searching')).toBeVisible()
		await expect(input).toHaveAttribute('aria-invalid', 'false')

		await userEvent.click(input)
		await expect(await screen.findByText('Searching…')).toBeVisible()
	},
}

/** dynamicChoices 'ready': a saved value which isn't among the choices is not found, rather than invalid */
export const DynamicChoicesNotFound: Story = {
	args: { value: 'kiwi', dynamicChoices: 'ready' },
	play: async ({ canvas }) => {
		const input = canvas.getByRole('combobox')
		await expect(input).toHaveValue('kiwi')
		await expect(canvas.getByText('Not found')).toBeVisible()
		await expect(input).toHaveAttribute('aria-invalid', 'false')
	},
}

/** A value which is not one of the fixed choices is shown as is, with an invalid badge */
export const InvalidValue: Story = {
	args: { value: 'kiwi' },
	play: async ({ canvas }) => {
		const input = canvas.getByRole('combobox')
		await expect(input).toHaveValue('kiwi')
		await expect(canvas.getByText('Invalid')).toBeVisible()
		await expect(input).toHaveAttribute('aria-invalid', 'true')
	},
}
