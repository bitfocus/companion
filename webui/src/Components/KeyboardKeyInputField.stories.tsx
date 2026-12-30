import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { KeyboardKeyInputField } from './KeyboardKeyInputField.js'
import { MenuPortalContext } from './MenuPortalContext.js'

const withPortal: Decorator = (Story) => (
	<MenuPortalContext.Provider value={document.body}>
		<Story />
	</MenuPortalContext.Provider>
)

function StatefulKeyboardKey({
	initialValue,
	disabled,
}: {
	initialValue: string | null
	disabled: boolean
}): React.JSX.Element {
	const [value, setValue] = useState(initialValue)
	return (
		<div className="p-4 max-w-xs">
			<KeyboardKeyInputField id="key" value={value} setValue={setValue} disabled={disabled} />
			<pre className="mt-4 text-2xs">{JSON.stringify(value)}</pre>
		</div>
	)
}

const meta = {
	title: 'Components/KeyboardKeyInputField',
	decorators: [withPortal],
	render: (args) => <StatefulKeyboardKey {...args} />,
} satisfies Meta<typeof StatefulKeyboardKey>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
	args: { initialValue: 'PageDown', disabled: false },
}

export const Empty: Story = {
	args: { initialValue: null, disabled: false },
}

export const UnlistedKey: Story = {
	args: { initialValue: 'Lang1', disabled: false },
}

export const Disabled: Story = {
	args: { initialValue: 'KeyB', disabled: true },
}
