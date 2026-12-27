import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faArrowDownShortWide, faSitemap } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ActionExecutionMode } from '@companion-app/shared/Model/ActionModel.js'
import { PopoverActionMenu } from '~/Components/ActionMenu.js'
import { Popover } from '~/Components/Popover.js'

interface ExecutionModeInfo {
	label: string
	description: string
	icon: IconDefinition
}

/** How each execution mode is shown */
const EXECUTION_MODES: Record<ActionExecutionMode, ExecutionModeInfo> = {
	concurrent: {
		label: 'Concurrent',
		description: 'Start every action at once. A wait still holds back the actions after it',
		icon: faSitemap,
	},
	sequential: {
		label: 'Sequential',
		description:
			'Start each action once the one before it has finished. An action which does not say when it finishes is taken to finish at once',
		icon: faArrowDownShortWide,
	},
}

const EXECUTION_MODE_ORDER: ActionExecutionMode[] = ['concurrent', 'sequential']

interface ExecutionModeButtonProps {
	value: ActionExecutionMode
	setValue: (value: ActionExecutionMode) => void
}

/**
 * Shows how a list of actions is run, as an icon in its heading, and opens a menu to change it
 */
export function ExecutionModeButton({ value, setValue }: ExecutionModeButtonProps): React.JSX.Element {
	const current = EXECUTION_MODES[value]
	const title = `Execution mode: ${current.label}`

	return (
		<Popover.Root>
			<Popover.Trigger color={null} size="sm" caret title={title} aria-label={title}>
				<FontAwesomeIcon icon={current.icon} />
			</Popover.Trigger>
			<Popover.Popup align="end">
				<PopoverActionMenu
					menuItems={EXECUTION_MODE_ORDER.map((mode) => ({
						id: mode,
						label: EXECUTION_MODES[mode].label,
						description: EXECUTION_MODES[mode].description,
						icon: EXECUTION_MODES[mode].icon,
						checked: mode === value,
						do: () => {
							if (mode !== value) setValue(mode)
						},
					}))}
				/>
			</Popover.Popup>
		</Popover.Root>
	)
}
