import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
	ActionExecutionModeSchema,
	EXECUTION_MODE_LABELS,
	type ActionExecutionMode,
} from '@companion-app/shared/Model/ActionExecutionMode.js'
import { PopoverActionMenu } from '~/Components/ActionMenu.js'
import { Popover } from '~/Components/Popover.js'
import { EXECUTION_MODES } from './ExecutionModes.js'

interface ExecutionModeButtonProps {
	value: ActionExecutionMode
	setValue: (value: ActionExecutionMode) => void
}

/**
 * Shows how a list of actions is run, as an icon in its heading, and opens a menu to change it
 */
export function ExecutionModeButton({ value, setValue }: ExecutionModeButtonProps): React.JSX.Element {
	const title = `Execution mode: ${EXECUTION_MODE_LABELS[value]}`

	return (
		<Popover.Root>
			<Popover.Trigger color={null} size="sm" caret title={title} aria-label={title}>
				<FontAwesomeIcon icon={EXECUTION_MODES[value].icon} />
			</Popover.Trigger>
			<Popover.Popup align="end">
				<PopoverActionMenu
					menuItems={ActionExecutionModeSchema.options.map((mode) => ({
						id: mode,
						label: EXECUTION_MODE_LABELS[mode],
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
