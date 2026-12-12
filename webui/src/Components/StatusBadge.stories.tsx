import type { Meta, StoryObj } from '@storybook/react-vite'
import { Spinner } from './Spinner'
import { StatusBadge, type StatusBadgeTone } from './StatusBadge'

const meta = {
	component: StatusBadge,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof StatusBadge>

export default meta
type Story = StoryObj<typeof meta>

export const Good: Story = {
	args: { tone: 'good', children: 'OK' },
}

export const WithTitle: Story = {
	args: { tone: 'warning', title: 'Connection timed out after 5s', children: 'Warning' },
}

export const CustomIndicator: Story = {
	args: { tone: 'info', indicator: <Spinner size="sm" />, children: 'Starting' },
}

const TONES: StatusBadgeTone[] = ['good', 'warning', 'error', 'info', 'neutral', 'disabled']

function ListRow({ name, crowded }: { name: string; crowded: boolean }): React.JSX.Element {
	return (
		<div className={crowded ? 'list-row list-row-crowded' : 'list-row'}>
			<div className="flex items-center justify-between gap-2 py-1">
				<span className="truncate min-w-0">{name}</span>
				<StatusBadge tone="good" title="Connected">
					Connected
				</StatusBadge>
			</div>
		</div>
	)
}

/**
 * In a list, a row's badge shrinks to its icon once the list is narrower than 24rem (32rem for a crowded row, eg a
 * trigger with its action buttons), so the row's name keeps its room. The list is a `list-rows` container.
 */
export const InANarrowList: Story = {
	args: { tone: 'good', children: 'Connected' },
	render: () => (
		<div className="flex flex-col gap-4">
			{[36, 28, 20].map((width) => (
				<div key={width} style={{ width: `${width}rem`, containerType: 'inline-size', containerName: 'list-rows' }}>
					<div className="text-xs text-muted mb-1">{width}rem</div>
					<ListRow name="Studio vision mixer" crowded={false} />
					<ListRow name="Crowded row, eg a trigger" crowded={true} />
				</div>
			))}
		</div>
	),
}

export const AllTones: Story = {
	args: { tone: 'good', children: 'Badge' },
	render: () => (
		<div className="flex flex-wrap gap-2">
			{TONES.map((tone) => (
				<StatusBadge key={tone} tone={tone}>
					{tone}
				</StatusBadge>
			))}
		</div>
	),
}
