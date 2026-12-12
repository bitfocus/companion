import type { Meta, StoryObj } from '@storybook/react-vite'
import { EditPanelSaveFooter } from './EditPanelSaveFooter'

const noop = (): void => {}

const meta = {
	component: EditPanelSaveFooter,
	decorators: [
		(Story) => (
			<div style={{ width: 520, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof EditPanelSaveFooter>

export default meta
type Story = StoryObj<typeof meta>

export const NoChanges: Story = {
	args: { isDirty: false, isValid: true, isSaving: false, isBusy: false, onDiscard: noop },
}

export const UnsavedChanges: Story = {
	args: { isDirty: true, isValid: true, isSaving: false, isBusy: false, onDiscard: noop },
}

export const Invalid: Story = {
	args: { isDirty: true, isValid: false, isSaving: false, isBusy: false, onDiscard: noop },
}

export const Saving: Story = {
	args: { isDirty: true, isValid: true, isSaving: true, isBusy: false, onDiscard: noop },
}
