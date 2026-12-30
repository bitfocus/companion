import { Combobox } from '@base-ui/react/combobox'
import './dropdown-field.css'
import classNames from 'classnames'
import { prepare as fuzzyPrepare } from 'fuzzysort'
import { ChevronDownIcon, XIcon } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useCallback, useState } from 'react'
import type { DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { DropdownInputPopup, type DropdownChoiceWithMeta } from '~/Components/DropdownInputField/Popup.js'
import { getComboboxItemLabel, useComboboxCollection } from '~/Components/DropdownInputField/useComboboxCollection.js'
import {
	filterFuzzyItems,
	isGroupedFuzzyItems,
	prependFuzzyChoices,
	useFuzzyChoices,
	type FuzzyChoice,
	type FuzzyItems,
} from '~/Components/DropdownInputField/useFuzzyChoices.js'
import { useComputed } from '~/Resources/util.js'
import {
	getDynamicChoicesStatus,
	resolveUnknownChoice,
	type DropdownChoicesOrGroups,
	type DynamicChoicesState,
} from './DropdownChoices.js'
import { DropdownChoiceStatusIcon } from './DropdownChoiceStatusBadge.js'
import { useRegex } from './useRegex.js'

interface MultiDropdownInputFieldProps {
	htmlName: string | undefined
	/** Shown while nothing is selected, or null for none */
	placeholder: string | null
	className?: string
	choices: DropdownChoicesOrGroups
	allowCustom?: boolean
	minSelection?: number
	maxSelection?: number
	sortSelection?: boolean
	tooltip?: string
	regex?: string | RegExp
	value: DropdownChoiceId[]
	setValue: (value: DropdownChoiceId[]) => void
	checkValid?: (value: DropdownChoiceId[]) => boolean | undefined
	disabled?: boolean
	onBlur?: () => void
	/**
	 * The choices come from a running session rather than being fixed. A value which isn't among them is shown as not
	 * found, and while 'waiting' the empty list says it is searching
	 */
	dynamicChoices?: DynamicChoicesState
}

export const MultiDropdownInputField = observer(function MultiDropdownInputField({
	htmlName,
	className,
	choices,
	allowCustom,
	minSelection,
	maxSelection,
	sortSelection,
	tooltip,
	regex,
	value,
	setValue,
	checkValid,
	disabled,
	onBlur,
	placeholder,
	dynamicChoices,
}: MultiDropdownInputFieldProps) {
	if (value === undefined) value = []

	// Convert DropdownChoicesOrGroups -> base-ui Combobox format (choices may be mobx proxies)
	// Always search labels only for multi-dropdown (no id-based search needed)
	const { allItems, flatItems } = useFuzzyChoices(choices, true)

	// The popup doesn't handle groups when virtualised, so detect if there are any groups
	const hasGroups = isGroupedFuzzyItems(allItems)

	// Compile the regex (and cache)
	const compiledRegex = useRegex(regex)

	const currentValue = useComputed(() => {
		const selectedValue = Array.isArray(value) ? value : [value]
		const res: DropdownChoiceWithMeta[] = []
		for (const val of selectedValue) {
			// Intentionally loose for compatibility
			res.push(flatItems.find((o) => o.id == val) ?? resolveUnknownChoice(val, allowCustom, dynamicChoices))
		}
		if (sortSelection) {
			res.sort((a, b) => {
				const aIndex = flatItems.findIndex((o) => o.id == a.id)
				const bIndex = flatItems.findIndex((o) => o.id == b.id)
				if (aIndex !== -1 && bIndex !== -1) return aIndex - bIndex
				if (aIndex !== -1) return -1
				if (bIndex !== -1) return 1
				return String(a.label).localeCompare(String(b.label))
			})
		}
		return res
	}, [value, flatItems, allowCustom, sortSelection, dynamicChoices])

	const [inputValue, setInputValue] = useState('')

	const isValidCustom = useCallback((input: string) => !compiledRegex || !!input.match(compiledRegex), [compiledRegex])

	const syntheticItem = useComputed((): FuzzyChoice | null => {
		if (!allowCustom || !inputValue || !isValidCustom(inputValue)) return null
		if (flatItems.some((o) => o.id == inputValue)) return null
		return {
			id: inputValue,
			label: `Create "${inputValue}"`,
			fuzzy: fuzzyPrepare(inputValue),
			plusIndicator: true,
		}
	}, [allowCustom, inputValue, isValidCustom, flatItems])

	// Items master list — must include the synthetic item so base-ui can resolve it on selection
	const effectiveItems = useComputed(
		(): FuzzyItems => (syntheticItem ? prependFuzzyChoices(allItems, [syntheticItem]) : allItems),
		[syntheticItem, allItems]
	)
	const collection = useComboboxCollection(effectiveItems, getComboboxItemLabel)

	const filteredItems = useComputed((): FuzzyItems => {
		if (!inputValue) return allItems

		const result = filterFuzzyItems(allItems, inputValue)
		return syntheticItem ? prependFuzzyChoices(result, [syntheticItem]) : result
	}, [allItems, syntheticItem, inputValue])

	const onValueChange = useCallback(
		(newIds: DropdownChoiceId[]) => {
			if (typeof minSelection === 'number' && newIds.length < minSelection && newIds.length <= value.length) {
				return
			}
			if (typeof maxSelection === 'number' && newIds.length > maxSelection && newIds.length >= value.length) {
				return
			}
			setValue(newIds)
		},
		[setValue, value, minSelection, maxSelection]
	)

	const removeValue = useCallback(
		(id: DropdownChoiceId) => {
			const isAtMinimum = typeof minSelection === 'number' && value.length <= minSelection
			if (isAtMinimum) return
			setValue(value.filter((v) => v != id)) // Intentionally loose for compatibility
		},
		[setValue, value, minSelection]
	)

	const isAtMinimum = typeof minSelection === 'number' && currentValue.length <= minSelection
	const isMaxReached = typeof maxSelection === 'number' && value.length >= maxSelection

	const isInvalid = checkValid?.(currentValue.map((v) => v.id)) === false

	return (
		<div className={classNames('dropdown-field', { 'dropdown-field-invalid': isInvalid }, className)} title={tooltip}>
			<Combobox.Root<DropdownChoiceId, true, FuzzyChoice>
				multiple={true}
				virtualized={!hasGroups}
				autoHighlight
				value={value}
				items={collection}
				filteredItems={filteredItems}
				disabled={disabled}
				onValueChange={onValueChange}
				onInputValueChange={setInputValue}
			>
				<Combobox.InputGroup className="form-input dropdown-field-input-group dropdown-field-multi-input-group">
					{currentValue.map((item) => (
						<span className="dropdown-field-pill" key={String(item.id)} data-status={item.status}>
							{item.status && <DropdownChoiceStatusIcon status={item.status} className="dropdown-field-pill-status" />}
							<span className="dropdown-field-pill-label">{item.label}</span>
							{/* eslint-disable-next-line react/forbid-elements -- The pill's remove control, styled as part of the pill */}
							<button
								type="button"
								className="dropdown-field-pill-remove"
								disabled={isAtMinimum || disabled}
								onClick={(e) => {
									e.stopPropagation()
									removeValue(item.id)
								}}
								tabIndex={-1}
								aria-label={`Remove ${item.label}`}
							>
								<XIcon className="dropdown-field-pill-remove-icon" />
							</button>
						</span>
					))}
					<Combobox.Input
						className="dropdown-field-input"
						// Both, so that a label for it names and focuses the input
						id={htmlName}
						name={htmlName}
						placeholder={currentValue.length === 0 ? (placeholder ?? undefined) : undefined}
						onBlur={onBlur}
						aria-invalid={isInvalid}
					/>
					<Combobox.Trigger className="dropdown-field-trigger">
						<ChevronDownIcon className="dropdown-field-icon" />
					</Combobox.Trigger>
				</Combobox.InputGroup>

				<DropdownInputPopup
					noOptionsMessage={allowCustom ? 'Begin typing to use a custom value' : undefined}
					statusMessage={getDynamicChoicesStatus(dynamicChoices)}
					showIndicator
					disableUnselected={isMaxReached}
					virtualized={!hasGroups}
				/>
			</Combobox.Root>
		</div>
	)
})
