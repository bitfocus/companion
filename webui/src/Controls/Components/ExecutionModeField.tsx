import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useContext } from 'react'
import type { JsonValue } from 'type-fest'
import {
	ChildExecutionModeSchema,
	EXECUTION_MODE_LABELS,
	type ActionExecutionMode,
	type ChildExecutionMode,
} from '@companion-app/shared/Model/ActionExecutionMode.js'
import { PopoverActionMenu } from '~/Components/ActionMenu.js'
import { Popover } from '~/Components/Popover.js'
import { EXECUTION_MODES, ExecutionModeContext } from './ExecutionModes.js'

/** The label of a mode, with the one inherit resolves to */
function modeLabel(mode: ChildExecutionMode, inherited: ActionExecutionMode | null): string {
	if (mode === 'inherit' && inherited) return `${EXECUTION_MODE_LABELS.inherit} (${EXECUTION_MODE_LABELS[inherited]})`
	return EXECUTION_MODE_LABELS[mode]
}

interface ExecutionModeFieldProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: ChildExecutionMode) => void
	disabled: boolean
}

/**
 * Picks how the actions in an entity's child groups are run, with the same icons as the mode of a list
 */
export function ExecutionModeField({ id, value, setValue, disabled }: ExecutionModeFieldProps): React.JSX.Element {
	const inherited = useContext(ExecutionModeContext)

	const parsed = ChildExecutionModeSchema.safeParse(value)
	const current = parsed.success ? parsed.data : 'inherit'
	const resolved = current === 'inherit' ? inherited : current

	return (
		<Popover.Root>
			<Popover.Trigger id={id} color={null} size="sm" caret disabled={disabled}>
				{resolved && <FontAwesomeIcon icon={EXECUTION_MODES[resolved].icon} className="me-2" />}
				{modeLabel(current, inherited)}
			</Popover.Trigger>
			<Popover.Popup align="start">
				<PopoverActionMenu
					menuItems={ChildExecutionModeSchema.options.map((mode) => {
						const modeResolved = mode === 'inherit' ? inherited : mode
						return {
							id: mode,
							label: modeLabel(mode, inherited),
							description:
								mode === 'inherit'
									? 'Run them in the mode of the actions this is in'
									: EXECUTION_MODES[mode].description,
							icon: modeResolved ? EXECUTION_MODES[modeResolved].icon : undefined,
							checked: mode === current,
							do: () => {
								if (mode !== current) setValue(mode)
							},
						}
					})}
				/>
			</Popover.Popup>
		</Popover.Root>
	)
}
