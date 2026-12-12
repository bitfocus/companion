import type { Meta, StoryObj } from '@storybook/react-vite'
import { ModuleName } from './ModuleName'

const meta = {
	component: ModuleName,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, width: 360, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof ModuleName>

export default meta
type Story = StoryObj<typeof meta>

const canon = {
	name: 'Canon: CR-N100; CR-N300; CR-N350; CR-N400; CR-N500; CR-N700',
	hasCustomName: false,
	manufacturer: 'Canon',
	products: ['CR-N100', 'CR-N300', 'CR-N350', 'CR-N400', 'CR-N500', 'CR-N700'],
}

export const ManyProducts: Story = {
	args: { info: canon, leadProduct: null, showManufacturer: true },
}

export const UnderManufacturerHeading: Story = {
	args: { info: canon, leadProduct: null, showManufacturer: false },
}

export const LeadBySearchMatch: Story = {
	args: { info: canon, leadProduct: 'CR-N500', showManufacturer: true },
}

export const CustomName: Story = {
	args: {
		info: { name: 'vMix', hasCustomName: true, manufacturer: 'StudioCoast', products: ['vMix'] },
		leadProduct: null,
		showManufacturer: true,
	},
}
