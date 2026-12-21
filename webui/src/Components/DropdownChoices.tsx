import type { Writable } from 'type-fest'
import type { DropdownChoice, DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { useComputed } from '~/Resources/util'
import type { DropdownChoiceWithMeta } from './DropdownInputField/Popup.js'

export interface GroupBase<Option> {
	readonly options: readonly Option[]
	readonly label?: string
}

export interface DropdownChoiceGroup<TId extends DropdownChoiceId = DropdownChoiceId> {
	label: string
	options: DropdownChoice<TId>[]
}

export type DropdownChoicesOrGroups<TId extends DropdownChoiceId = DropdownChoiceId> =
	| DropdownChoice<TId>[]
	| DropdownChoiceGroup<TId>[]
	| Array<DropdownChoice<TId> | DropdownChoiceGroup<TId>>
	| Record<string, DropdownChoice<TId>>

/**
 * The state of choices which come from a running session rather than the definition: 'waiting' until the session
 * has provided them, then 'ready'
 */
export type DynamicChoicesState = 'waiting' | 'ready'

/** Why a selected value is shown although it is not one of the choices */
export type DropdownChoiceStatus = 'invalid' | 'searching' | 'not-found'

/** The status of a value which is not one of the choices, when custom values are not allowed */
export function getUnknownChoiceStatus(dynamicChoices: DynamicChoicesState | undefined): DropdownChoiceStatus {
	switch (dynamicChoices) {
		case undefined:
			return 'invalid'
		case 'waiting':
			return 'searching'
		case 'ready':
			return 'not-found'
		default:
			assertNever(dynamicChoices)
			return 'invalid'
	}
}

/** The choice to show for a selected value which is not one of the choices */
export function resolveUnknownChoice(
	id: DropdownChoiceId,
	allowCustom: boolean | undefined,
	dynamicChoices: DynamicChoicesState | undefined
): DropdownChoiceWithMeta {
	const label = String(id)
	if (allowCustom || id === '' || id === undefined || id === null) return { id, label }
	return { id, label, status: getUnknownChoiceStatus(dynamicChoices) }
}

/** The status shown above the choices while dynamic choices are still being searched for */
export function getDynamicChoicesStatus(dynamicChoices: DynamicChoicesState | undefined): string | undefined {
	return dynamicChoices === 'waiting' ? 'Searching…' : undefined
}

export interface DropdownChoiceInt {
	value: DropdownChoiceId
	label: string
	disabled?: boolean
}

export type OptionsOrGroupsInt = readonly (DropdownChoiceInt | GroupBase<DropdownChoiceInt>)[]

export function useDropdownChoicesForSelect(choices: DropdownChoicesOrGroups): {
	options: OptionsOrGroupsInt
	flatOptions: DropdownChoiceInt[]
} {
	return useComputed(() => {
		if (Array.isArray(choices)) {
			const options: Writable<OptionsOrGroupsInt> = []
			const flatOptions: DropdownChoiceInt[] = []
			for (const item of choices) {
				if ('options' in item) {
					// Grouped choices
					const group: GroupBase<DropdownChoiceInt> = {
						label: String(item.label),
						options: item.options.map((choice): DropdownChoiceInt => ({
							value: choice.id,
							label: String(choice.label),
							disabled: choice.disabled,
						})),
					}
					options.push(group)
					flatOptions.push(...group.options)
				} else {
					// Flat choice
					const option: DropdownChoiceInt = { value: item.id, label: String(item.label), disabled: item.disabled }
					options.push(option)
					flatOptions.push(option)
				}
			}

			return {
				options,
				flatOptions,
			}
		} else if (typeof choices === 'object') {
			const options = Object.values(choices).map((choice): DropdownChoiceInt => ({
				value: choice.id,
				label: String(choice.label),
				disabled: choice.disabled,
			}))
			return {
				options,
				flatOptions: options,
			}
		} else {
			return {
				options: [],
				flatOptions: [],
			}
		}
	}, [choices])
}
