import type { Meta, StoryObj } from '@storybook/react-vite'
import { StepList } from './StepList'

const meta = {
	component: StepList,
	decorators: [
		(Story) => (
			<div className="p-6 max-w-md">
				<Story />
			</div>
		),
	],
	args: {
		steps: [
			{ id: 'contact', label: 'Contact the Satellite', state: 'done' },
			{ id: 'login', label: 'Log in to the Satellite as admin', state: 'done' },
			{
				id: 'key',
				label: 'Check its key matches the one it announced',
				state: 'done',
				detail: '3D:74:35:9E:38:A8:42:5A:57:D8:71:6F:E3:C0:8D:EA:FF:0B:68:32:57:17:5E:FC:07:E6:8D:35:2B:46:2F',
				detailMonospace: true,
			},
			{ id: 'configure', label: 'Point it at Companion', state: 'done' },
			{ id: 'connect', label: 'Wait for it to connect', state: 'active', time: '4s' },
			{ id: 'logout', label: 'Log out', state: 'pending' },
		],
	},
} satisfies Meta<typeof StepList>

export default meta
type Story = StoryObj<typeof meta>

export const InProgress: Story = {}

export const Failed: Story = {
	args: {
		steps: [
			{ id: 'contact', label: 'Contact the Satellite', state: 'done' },
			{ id: 'configure', label: 'Point it at Companion', state: 'done' },
			{
				id: 'connect',
				label: 'Wait for it to connect',
				state: 'failed',
				time: '15s',
				detail: "It didn't connect. Check it can reach Companion at 192.168.1.10, or choose another address",
			},
		],
	},
}

export const Done: Story = {
	args: {
		steps: [
			{ id: 'contact', label: 'Contact the Satellite', state: 'done' },
			{ id: 'configure', label: 'Point it at Companion', state: 'done' },
			{ id: 'connect', label: 'Wait for it to connect', state: 'done', time: '3s' },
		],
	},
}
