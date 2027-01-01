import { Select } from '@base-ui/react/select'
import '~/Components/dropdown-field.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { ChevronDownIcon } from 'lucide-react'
import { useContext } from 'react'
import type { JsonValue } from 'type-fest'
import {
	ChildExecutionModeSchema,
	EXECUTION_MODE_LABELS,
	type ActionExecutionMode,
	type ChildExecutionMode,
} from '@companion-app/shared/Model/ActionExecutionMode.js'
import { MenuPortalContext } from '~/Components/MenuPortalContext.js'
import { EXECUTION_MODES, ExecutionModeContext } from './ExecutionModes.js'

/** The label of a mode, with the one inherit resolves to */
function modeLabel(mode: ChildExecutionMode, inherited: ActionExecutionMode | null): string {
	if (mode === 'inherit' && inherited) return `${EXECUTION_MODE_LABELS.inherit} (${EXECUTION_MODE_LABELS[inherited]})`
	return EXECUTION_MODE_LABELS[mode]
}

function ModeOption({ mode, inherited }: { mode: ChildExecutionMode; inherited: ActionExecutionMode | null }) {
	const resolved = mode === 'inherit' ? inherited : mode
	return (
		<span className="flex items-center gap-2">
			{/* Kept in line with the other choices when there is no mode to show */}
			{resolved ? <FontAwesomeIcon icon={EXECUTION_MODES[resolved].icon} fixedWidth /> : <span className="fa-fw" />}
			{modeLabel(mode, inherited)}
		</span>
	)
}

interface ExecutionModeFieldProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: ChildExecutionMode) => void
	disabled: boolean
}

/**
 * A dropdown of how the actions in an entity's child groups are run, with the same icons as the mode of a list
 */
export function ExecutionModeField({ id, value, setValue, disabled }: ExecutionModeFieldProps): React.JSX.Element {
	const inherited = useContext(ExecutionModeContext)
	const menuPortal = useContext(MenuPortalContext)

	const parsed = ChildExecutionModeSchema.safeParse(value)
	const current = parsed.success ? parsed.data : 'inherit'

	return (
		<div className="dropdown-field">
			<Select.Root<ChildExecutionMode>
				id={id}
				value={current}
				onValueChange={(mode) => {
					if (mode !== null && mode !== current) setValue(mode)
				}}
				items={ChildExecutionModeSchema.options.map((mode) => ({ value: mode, label: modeLabel(mode, inherited) }))}
				disabled={disabled}
			>
				<Select.Trigger className="form-input dropdown-field-select-trigger">
					<Select.Value className="dropdown-field-select-value">
						{(mode: ChildExecutionMode) => <ModeOption mode={mode} inherited={inherited} />}
					</Select.Value>
					<Select.Icon className="dropdown-field-trigger">
						<ChevronDownIcon className="dropdown-field-icon" />
					</Select.Icon>
				</Select.Trigger>
				<Select.Portal container={menuPortal ?? undefined}>
					<Select.Positioner className="dropdown-field-positioner" alignItemWithTrigger={false}>
						<Select.Popup className="dropdown-field-popup">
							<Select.List className="dropdown-field-list">
								{ChildExecutionModeSchema.options.map((mode) => (
									<Select.Item key={mode} value={mode} className="dropdown-field-item">
										<Select.ItemText>
											<ModeOption mode={mode} inherited={inherited} />
										</Select.ItemText>
									</Select.Item>
								))}
							</Select.List>
						</Select.Popup>
					</Select.Positioner>
				</Select.Portal>
			</Select.Root>
		</div>
	)
}
