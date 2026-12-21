import { Select } from '@base-ui/react/select'
import './dropdown-field.css'
import classNames from 'classnames'
import { ChevronDownIcon } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useMemo } from 'react'
import type { ReadonlyDeep } from 'type-fest'
import type { DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { useDropdownChoicesForSelect, type DropdownChoicesOrGroups } from './DropdownChoices.js'
import { DropdownChoiceStatusBadge } from './DropdownChoiceStatusBadge.js'
import { MenuPortalContext } from './MenuPortalContext.js'

interface SimpleDropdownInputFieldProps<TId extends DropdownChoiceId> {
	id: string | undefined
	className?: string
	/** The value is always one of these ids */
	choices: DropdownChoicesOrGroups<TId> | ReadonlyDeep<DropdownChoicesOrGroups<TId>>
	tooltip?: string
	value: TId
	setValue: (value: TId) => void
	disabled?: boolean
	checkValid?: (value: TId) => boolean | undefined
	noOptionsMessage?: string
	/** The text of the badge beside a value which is not one of the choices. Default: 'Invalid' */
	invalidLabel?: string
	onBlur?: React.FocusEventHandler<HTMLButtonElement>
}

function SimpleDropdownInputFieldInner<TId extends DropdownChoiceId>({
	id,
	className,
	choices,
	tooltip,
	value,
	setValue,
	disabled,
	checkValid,
	noOptionsMessage,
	invalidLabel,
	onBlur,
}: SimpleDropdownInputFieldProps<TId>): React.JSX.Element {
	const menuPortal = useContext(MenuPortalContext)
	const { options, flatOptions } = useDropdownChoicesForSelect(choices as DropdownChoicesOrGroups)

	const flatItems = useMemo(() => flatOptions.map((o) => ({ value: o.value, label: o.label })), [flatOptions])

	const onChange = useCallback(
		(v: DropdownChoiceId | null) => {
			// Base UI can emit null (e.g. deselect, or value={null} after choices become empty) — ignore it
			// The select only offers the choices and the current value, so what it gives is a TId
			if (v !== null) setValue(v as TId)
		},
		[setValue]
	)

	const isKnownValue = flatItems.some((o) => o.value === value) || options.length === 0
	const itemsForLookup = useMemo(
		() =>
			isKnownValue
				? flatItems
				: [
						...flatItems,
						{
							value,
							label: String(value),
						},
					],
		[isKnownValue, flatItems, value]
	)

	const noOptionsMessageFull = noOptionsMessage || 'No options available'

	const isInvalid = !isKnownValue || checkValid?.(value) === false

	return (
		<div className={classNames('dropdown-field', { 'dropdown-field-invalid': isInvalid }, className)} title={tooltip}>
			<Select.Root<DropdownChoiceId>
				id={id}
				value={options.length === 0 ? null : value}
				onValueChange={onChange}
				items={itemsForLookup}
				disabled={disabled}
			>
				<Select.Trigger className="form-input dropdown-field-select-trigger" onBlur={onBlur} aria-invalid={isInvalid}>
					<Select.Value
						className="dropdown-field-select-value"
						placeholder={options.length === 0 ? noOptionsMessageFull : 'Select...'}
					>
						{isKnownValue ? undefined : () => <UnknownValue value={value} invalidLabel={invalidLabel} />}
					</Select.Value>
					<Select.Icon className="dropdown-field-trigger">
						<ChevronDownIcon className="dropdown-field-icon" />
					</Select.Icon>
				</Select.Trigger>
				<Select.Portal container={menuPortal ?? undefined}>
					<Select.Positioner className="dropdown-field-positioner" alignItemWithTrigger={false}>
						<Select.Popup className="dropdown-field-popup">
							<Select.List className="dropdown-field-list">
								{!options.length && (
									<Select.Item key="no-options" value="" className="dropdown-field-item" disabled>
										<Select.ItemText>{noOptionsMessageFull}</Select.ItemText>
									</Select.Item>
								)}
								{!isKnownValue && (
									<Select.Item key={`bad-option-${String(value)}`} value={value} className="dropdown-field-item">
										<UnknownValue value={value} invalidLabel={invalidLabel} />
									</Select.Item>
								)}
								{options.map((item) => {
									if ('options' in item) {
										return (
											<Select.Group key={item.label} className="dropdown-field-group">
												<Select.GroupLabel className="dropdown-field-group-label">{item.label}</Select.GroupLabel>
												{item.options.map((opt) => (
													<Select.Item
														key={JSON.stringify(opt.value)}
														value={opt.value}
														className="dropdown-field-item"
														disabled={opt.disabled}
													>
														<Select.ItemText>{opt.label}</Select.ItemText>
													</Select.Item>
												))}
											</Select.Group>
										)
									}
									return (
										<Select.Item
											key={JSON.stringify(item.value)}
											value={item.value}
											className="dropdown-field-item"
											disabled={item.disabled}
										>
											<Select.ItemText>{item.label}</Select.ItemText>
										</Select.Item>
									)
								})}
							</Select.List>
						</Select.Popup>
					</Select.Positioner>
				</Select.Portal>
			</Select.Root>
		</div>
	)
}

function UnknownValue({ value, invalidLabel }: { value: DropdownChoiceId; invalidLabel: string | undefined }) {
	return (
		<>
			{String(value)}
			<DropdownChoiceStatusBadge status="invalid" label={invalidLabel} className="dropdown-field-status-badge" />
		</>
	)
}

/**
 * A simple and lightweight dropdown input field. Its value is typed by the ids of the choices, so it can be an enum.
 * Does not support searching, multi-select, custom values or other features.
 */
export const SimpleDropdownInputField = observer(SimpleDropdownInputFieldInner) as <TId extends DropdownChoiceId>(
	props: SimpleDropdownInputFieldProps<TId>
) => React.JSX.Element
