import { Combobox } from '@base-ui/react/combobox'
import './dropdown-field.css'
import classNames from 'classnames'
import { ChevronDownIcon } from 'lucide-react'
import { observable, runInAction } from 'mobx'
import { observer } from 'mobx-react-lite'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { getDynamicChoicesStatus, type DropdownChoicesOrGroups, type DynamicChoicesState } from './DropdownChoices.js'
import { DropdownChoiceStatusBadge } from './DropdownChoiceStatusBadge.js'
import { DropdownInputPopup } from './DropdownInputField/Popup.js'
import { useComboboxCollection } from './DropdownInputField/useComboboxCollection.js'
import { useDropdownComboboxItems } from './DropdownInputField/useDropdownComboboxItems.js'
import { isGroupedFuzzyItems, useFuzzyChoices, type FuzzyChoice } from './DropdownInputField/useFuzzyChoices.js'
import { useRegex } from './useRegex.js'

interface DropdownInputFieldProps<TId extends DropdownChoiceId> {
	htmlName: string | undefined
	className?: string
	/** The value is always one of these ids, unless custom values are allowed */
	choices: DropdownChoicesOrGroups<TId>
	/** A custom value is typed text, so it is only allowed when any string is a valid value */
	allowCustom?: string extends TId ? boolean : false
	disableEditingCustom?: boolean
	tooltip?: string
	regex?: string | RegExp
	value: TId
	setValue: (value: TId) => void
	disabled?: boolean
	onBlur?: () => void
	checkValid?: (value: TId) => boolean | undefined
	searchLabelsOnly?: boolean
	/**
	 * The choices come from a running session rather than being fixed. A value which isn't among them is shown as not
	 * found rather than invalid, and while 'waiting' the empty list says it is searching
	 */
	dynamicChoices?: DynamicChoicesState
}

function DropdownInputFieldInner<TId extends DropdownChoiceId>({
	htmlName,
	className,
	choices,
	allowCustom,
	disableEditingCustom,
	tooltip,
	regex,
	value,
	setValue,
	disabled,
	onBlur,
	checkValid,
	searchLabelsOnly = true,
	dynamicChoices,
}: DropdownInputFieldProps<TId>): React.JSX.Element {
	const { allItems, flatItems } = useFuzzyChoices(choices, searchLabelsOnly)

	// The popup doesn't handle groups when virtualised, so detect if there are any groups
	const hasGroups = isGroupedFuzzyItems(allItems)

	// Compile the regex for custom value validation
	const compiledRegex = useRegex(regex)

	const isValidCustom = useCallback((input: string) => !compiledRegex || !!input.match(compiledRegex), [compiledRegex])

	// Input value for fuzzy filtering
	const [inputValue, setInputValue] = useState('')
	// Whether the input holds a search the user typed, rather than the value's label
	const [isSearching, setIsSearching] = useState(false)

	// In editing mode the Combobox.Input is controlled so the user can edit the raw value.
	// undefined = not in editing mode (input is uncontrolled / driven by the Combobox).
	// string   = focused in editing mode.
	const controlledInput = useRef(observable.box<string | undefined>(undefined)).current

	const triggerRef = useRef<HTMLButtonElement>(null)

	// Editing mode: when allowCustom=true and disableEditingCustom=false, focusing the field
	// pre-fills the input with the raw value so it can be edited directly like a text field.
	const isEditingMode = !disableEditingCustom && !!allowCustom

	// localDisplay mirrors the committed value but is updated synchronously on selection,
	// staying one render ahead of the parent prop. Without this, selecting "Use XX" clears
	// inputValue immediately while the parent's MobX value hasn't propagated yet, causing a
	// flash of the old label.
	const localDisplay = useRef(observable.box<DropdownChoiceId>(value)).current
	useEffect(() => runInAction(() => localDisplay.set(value)), [localDisplay, value])

	// Derive plain values for this render; observer() tracks the box reads and re-renders
	// the component whenever either box changes.
	const localDisplayValue = localDisplay.get()
	const controlledInputValue = controlledInput.get()

	const isKnownValue =
		!!allowCustom || !!dynamicChoices || flatItems.length === 0 || flatItems.some((o) => o.id == localDisplayValue)

	const { currentItem, effectiveItems, filteredItems } = useDropdownComboboxItems({
		allItems,
		flatItems,
		localDisplayValue,
		inputValue,
		controlledInputValue,
		allowCustom,
		isValidCustom,
		isEditingMode,
		dynamicChoices,
	})

	const onValueChange = useCallback(
		(newId: DropdownChoiceId | null) => {
			if (newId !== null) {
				runInAction(() => {
					localDisplay.set(newId)
					controlledInput.set(undefined)
				})
				// An id the combobox gives is from the choices, so is a TId
				setValue(newId as TId)
				setInputValue('')
				setIsSearching(false)

				// Shift focus to the trigger
				triggerRef.current?.focus()
			}
		},
		[localDisplay, controlledInput, setValue]
	)

	const onInputValueChange = useCallback(
		(v: string, eventDetails: Combobox.Root.ChangeEventDetails) => {
			setIsSearching(eventDetails.reason === 'input-change')
			// In editing mode, only update the filter state when the user is actually typing.
			// base-ui fires this with reason 'none' or 'item-press' on popup close/open and
			// item selection, passing the itemToStringLabel result (the display label). Storing
			// that label in inputValue causes the fuzzy filter to activate on the next open
			// because the label doesn't match String(localDisplayValue) (which is the raw id).
			if (!isEditingMode || eventDetails.reason === 'input-change') {
				setInputValue(v)
			}
			// Only mirror into the controlled value when the user is actually typing.
			// When base-ui resets the input (e.g. popup close, item selection), the reason
			// is 'none' or 'item-press' — in those cases we must NOT overwrite the raw id
			// that was pre-filled on focus.
			if (controlledInput.get() !== undefined && eventDetails.reason === 'input-change') {
				runInAction(() => controlledInput.set(v))
			}
		},
		[controlledInput, isEditingMode]
	)

	// On focus in editing mode: pre-fill the controlled input value with the raw id so it can be
	// edited directly. The controlled inputValue prop on Combobox.Root takes over from base-ui's
	// itemToStringLabel-based display.
	const onInputFocus = useCallback(() => {
		if (!isEditingMode) return
		const raw = localDisplay.get()
		runInAction(() => controlledInput.set(raw == null ? '' : String(raw)))
	}, [isEditingMode, localDisplay, controlledInput])

	// On blur: if in editing mode and no item was selected via onValueChange, commit the
	// current input text as the new value. In search-only mode (disableEditingCustom=true),
	// just reset the filter and focus state.
	const onInputBlur = useCallback(() => {
		const currentControlled = controlledInput.get()
		if (isEditingMode && currentControlled !== undefined) {
			const currentLocal = localDisplay.get()
			// Preserve the original value type when the text hasn't changed (e.g. focus + blur
			// with no edits). Without this, a numeric DropdownChoiceId becomes a string silently.
			const prefilled = currentLocal == null ? '' : String(currentLocal)
			const next = currentControlled === prefilled ? currentLocal : currentControlled
			// Custom text is only allowed when any string is a TId
			setValue(next as TId)
			runInAction(() => controlledInput.set(undefined))
			setInputValue('')
		} else if (!isEditingMode && allowCustom) {
			setInputValue('')
		}
		setIsSearching(false)
		onBlur?.()
	}, [isEditingMode, allowCustom, localDisplay, controlledInput, setValue, onBlur])

	// In disableEditingCustom mode, when focused the input is cleared for searching but the
	// current value is shown as a placeholder so the user knows what's selected.
	const inputPlaceholder = useMemo(() => {
		if (!disableEditingCustom || !allowCustom) return undefined
		return flatItems.find((o) => o.id == localDisplayValue)?.label ?? String(localDisplayValue)
	}, [disableEditingCustom, allowCustom, localDisplayValue, flatItems])

	const getItemLabel = useCallback(
		(item: FuzzyChoice) => (disableEditingCustom && allowCustom ? '' : item.label),
		[disableEditingCustom, allowCustom]
	)
	const collection = useComboboxCollection(effectiveItems, getItemLabel)

	// Fallback for values not in the collection
	const itemToStringLabel = useCallback(
		(id: DropdownChoiceId) => {
			if (disableEditingCustom && allowCustom) return ''
			// An unknown value shows as is, with its status beside it
			return flatItems.find((o) => o.id == id)?.label ?? String(id)
		},
		[disableEditingCustom, allowCustom, flatItems]
	)

	const isInvalid = !isKnownValue || checkValid?.(localDisplayValue as TId) === false

	// Hidden while typing a search, as it describes the value rather than the search
	const shownStatus = isSearching ? undefined : currentItem.status
	const statusId = useId()

	return (
		<div className={classNames('dropdown-field', { 'dropdown-field-invalid': isInvalid }, className)} title={tooltip}>
			<Combobox.Root<DropdownChoiceId, false, FuzzyChoice>
				virtualized={!hasGroups}
				autoHighlight
				value={localDisplayValue}
				items={collection}
				filteredItems={filteredItems}
				disabled={disabled}
				onValueChange={onValueChange}
				onInputValueChange={onInputValueChange}
				inputValue={
					isEditingMode
						? (controlledInputValue ??
							flatItems.find((o) => o.id == localDisplayValue)?.label ??
							String(localDisplayValue))
						: disableEditingCustom && allowCustom
							? inputValue
							: undefined
				}
				itemToStringLabel={itemToStringLabel}
			>
				<Combobox.InputGroup className="form-input dropdown-field-input-group input-group-borders">
					<Combobox.Input
						className={classNames('dropdown-field-input', {
							'dropdown-field-input-value-placeholder': inputPlaceholder !== undefined,
						})}
						// Both, so that a label for it names and focuses the input
						id={htmlName}
						name={htmlName}
						placeholder={inputPlaceholder}
						aria-invalid={isInvalid}
						aria-describedby={shownStatus ? statusId : undefined}
						onFocus={onInputFocus}
						onBlur={onInputBlur}
					/>
					{shownStatus && (
						<DropdownChoiceStatusBadge id={statusId} status={shownStatus} className="dropdown-field-status-badge" />
					)}
					<Combobox.Trigger className="dropdown-field-trigger" ref={triggerRef}>
						<ChevronDownIcon className="dropdown-field-icon" />
					</Combobox.Trigger>
				</Combobox.InputGroup>

				<DropdownInputPopup
					noOptionsMessage={allowCustom ? 'Begin typing to use a custom value' : undefined}
					statusMessage={getDynamicChoicesStatus(dynamicChoices)}
					showIndicator={!!allowCustom}
					virtualized={!hasGroups}
				/>
			</Combobox.Root>
		</div>
	)
}

/** A dropdown of choices. Its value is typed by the ids of the choices, so it can be an enum */
export const DropdownInputField = observer(DropdownInputFieldInner) as <TId extends DropdownChoiceId>(
	props: DropdownInputFieldProps<TId>
) => React.JSX.Element
