import { faCopy, faDownload, faEdit, faList, faTableCells, faTrash } from '@fortawesome/free-solid-svg-icons'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { PopoverActionMenu, type MenuItemProps } from './ActionMenu'
import { Popover } from './Popover'

function PopoverMenuStory({ menuItems }: { menuItems: MenuItemProps[] }): React.JSX.Element {
	return (
		<Popover.Root>
			<Popover.Trigger>Open Menu</Popover.Trigger>
			<Popover.Popup>
				<PopoverActionMenu menuItems={menuItems} />
			</Popover.Popup>
		</Popover.Root>
	)
}

const meta = {
	component: PopoverMenuStory,
	args: {
		menuItems: [],
	},
} satisfies Meta<typeof PopoverMenuStory>

export default meta
type Story = StoryObj<typeof meta>

/** Typical menu with icons, separators and group headings */
export const Default: Story = {
	args: {
		menuItems: [
			{ label: 'Edit', icon: faEdit, do: () => console.log('edit'), tooltip: 'Edit this item' },
			{ label: 'Duplicate', icon: faCopy, do: () => console.log('duplicate') },
			{ label: 'Danger Zone', isSeparator: true },
			{ label: 'Delete', icon: faTrash, do: () => console.log('delete') },
		],
	},
}

/** Demonstrates copy-to-clipboard and external-link (inNewTab) item variants */
export const SpecialItems: Story = {
	args: {
		menuItems: [
			{
				label: 'Copy ID to clipboard',
				icon: faCopy,
				do: (): void => {},
				copyToClipboard: { text: 'item-abc-123' },
			},
			{
				label: 'Open documentation',
				icon: faDownload,
				do: () => window.open('https://companion.bitfocus.io'),
				inNewTab: true,
			},
		],
	},
}

/** Items without icons */
export const NoIcons: Story = {
	args: {
		menuItems: [
			{ label: 'Edit', icon: 'none', do: () => console.log('edit') },
			{ label: 'Delete', icon: 'none', do: () => console.log('delete') },
		],
	},
}

/** Picking one of several choices: each says more about itself, and the current one is checked */
export const Choices: Story = {
	args: {
		menuItems: [
			{
				label: 'List',
				description: 'One item per row, with its details beside it',
				icon: faList,
				checked: true,
				do: () => console.log('list'),
			},
			{
				label: 'Grid',
				description: 'Items as tiles, several to a row',
				icon: faTableCells,
				do: () => console.log('grid'),
			},
		],
	},
}
