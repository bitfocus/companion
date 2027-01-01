import { observer } from 'mobx-react-lite'
import { useCallback, useContext } from 'react'
import type { JsonValue } from 'type-fest'
import type { CollectionBase } from '@companion-app/shared/Model/Collections.js'
import type { DropdownChoice } from '@companion-app/shared/Model/Common.js'
import type { ClientConnectionConfig } from '@companion-app/shared/Model/Connections.js'
import type { InternalInputField, InternalInputFieldSurfaceSerial } from '@companion-app/shared/Model/Options.js'
import { HorizontalAlignmentInputField, VerticalAlignmentInputField } from '~/Components/AlignmentInputField.js'
import { DateInputField } from '~/Components/DateInputField.js'
import type { DropdownChoicesOrGroups } from '~/Components/DropdownChoices.js'
import { DropdownInputField } from '~/Components/DropdownInputField.js'
import { ImageInputField } from '~/Components/ImageInputField.js'
import { KeyboardKeyInputField } from '~/Components/KeyboardKeyInputField.js'
import { MultiDropdownInputField } from '~/Components/MultiDropdownInputField.js'
import { TextStylesInputField } from '~/Components/TextStylesInputField.js'
import { TimeInputField } from '~/Components/TimeInputField.js'
import VariableInputGroup from '~/Components/VariableInputGroup.js'
import { unwrapPastedVariableReference } from '~/Components/variablePaste.js'
import { VariablePickerField } from '~/Components/VariablePickerField.js'
import { groupItemsByCollection } from '~/Helpers/CollectionGrouping.js'
import { useGlobalVariableDefinitions } from '~/Hooks/useGlobalVariableDefinitions.js'
import { useComputed } from '~/Resources/util.js'
import type { GenericCollectionsStore } from '~/Stores/GenericCollectionsStore'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { ExecutionModeField } from './Components/ExecutionModeField.js'
import { EntityListActionContext, type LocalVariablesStore } from './LocalVariablesStore'
import {
	optionValueAsChoiceId,
	optionValueAsChoiceIds,
	optionValueAsString,
	optionValueAsStringOrNull,
	optionValueAsStrings,
} from './OptionFieldValues.js'

export function InternalModuleField(
	id: string | undefined,
	option: InternalInputField,
	isLocatedInGrid: boolean,
	localVariablesStore: LocalVariablesStore | null,
	readonly: boolean,
	value: JsonValue | undefined,
	setValue: (value: JsonValue | undefined) => void
): React.JSX.Element | null {
	switch (option.type) {
		case 'internal:connection_id':
			return (
				<InternalConnectionIdDropdown
					id={id}
					disabled={readonly}
					value={value}
					includeAll={option.includeAll}
					multiple={option.multiple}
					setValue={setValue}
					filterActionsRecorder={option.filterActionsRecorder}
				/>
			)
		case 'internal:page':
			return (
				<InternalPageDropdown
					id={id}
					disabled={readonly}
					isLocatedInGrid={isLocatedInGrid}
					includeDirection={option.includeDirection}
					includeStartup={option.includeStartup}
					value={value}
					setValue={setValue}
				/>
			)
		case 'internal:custom_variable':
			return (
				<InternalCustomVariableDropdown
					id={id}
					disabled={readonly}
					value={value}
					setValue={setValue}
					includeNone={option.includeNone}
				/>
			)
		case 'internal:variable_value':
			return <VariableInputGroup id={id} value={value} setValue={setValue} disabled={readonly} />
		case 'internal:variable':
			return (
				<InternalVariableDropdown
					id={id}
					disabled={readonly}
					value={value}
					setValue={setValue}
					supportsLocal={option.supportsLocal}
					localVariablesStore={localVariablesStore}
				/>
			)
		case 'internal:surface_serial':
			return (
				<InternalSurfaceBySerialDropdown
					id={id}
					disabled={readonly}
					isLocatedInGrid={isLocatedInGrid}
					value={value}
					setValue={setValue}
					includeSelf={option.includeSelf}
					listMode={option.listMode}
				/>
			)
		case 'internal:outbound_surface_id':
			return <OutboundSurfaceDropdown id={id} disabled={readonly} value={value} setValue={setValue} />
		case 'internal:surface_integration_id':
			return <SurfaceIntegrationDropdown id={id} disabled={readonly} value={value} setValue={setValue} />
		case 'internal:trigger':
			return (
				<InternalTriggerDropdown
					id={id}
					disabled={readonly}
					isLocatedInGrid={isLocatedInGrid}
					value={value}
					setValue={setValue}
					includeSelf={option.includeSelf}
				/>
			)
		case 'internal:trigger_collection':
			return <InternalTriggerCollectionDropdown id={id} disabled={readonly} value={value} setValue={setValue} />
		case 'internal:connection_collection':
			return <InternalConnectionCollectionDropdown id={id} disabled={readonly} value={value} setValue={setValue} />
		case 'internal:time':
			return <TimeInputField id={id} disabled={readonly} value={optionValueAsStringOrNull(value)} setValue={setValue} />
		case 'internal:date':
			return <DateInputField id={id} disabled={readonly} value={optionValueAsStringOrNull(value)} setValue={setValue} />
		case 'internal:horizontal-alignment':
			return (
				<HorizontalAlignmentInputField
					id={id}
					value={optionValueAsString(value)}
					setValue={setValue}
					disabled={readonly}
				/>
			)
		case 'internal:vertical-alignment':
			return (
				<VerticalAlignmentInputField
					id={id}
					value={optionValueAsString(value)}
					setValue={setValue}
					disabled={readonly}
				/>
			)
		case 'internal:text-styles':
			return (
				<TextStylesInputField id={id} value={optionValueAsStrings(value)} setValue={setValue} disabled={readonly} />
			)
		case 'internal:image-file': {
			return (
				<ImageInputField
					id={id}
					value={optionValueAsStringOrNull(value)}
					setValue={setValue}
					disabled={readonly}
					min={option.min}
				/>
			)
		}
		case 'internal:keyboard-key':
			return (
				<KeyboardKeyInputField
					id={id}
					value={optionValueAsStringOrNull(value)}
					setValue={setValue}
					disabled={readonly}
				/>
			)
		case 'internal:execution_mode':
			return <ExecutionModeField id={id} value={value} setValue={setValue} disabled={readonly} />
		default:
			// Use fallback
			return null
	}
}

interface InternalConnectionIdDropdownProps {
	id: string | undefined
	includeAll: boolean | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
	multiple: boolean
	filterActionsRecorder: boolean | undefined
}

const InternalConnectionIdDropdown = observer(function InternalConnectionIdDropdown({
	id,
	includeAll,
	value,
	setValue,
	disabled,
	multiple,
	filterActionsRecorder,
}: Readonly<InternalConnectionIdDropdownProps>) {
	const { connections } = useContext(RootAppStoreContext)

	const choices = useComputed((): DropdownChoicesOrGroups => {
		const allConnections = connections.sortedConnections()

		// Filter and convert connections to items for grouping
		const filterItem = (config: ClientConnectionConfig): boolean => {
			if (filterActionsRecorder && !config.hasRecordActionsHandler) return false
			return true
		}

		const getItemChoice = (config: ClientConnectionConfig): DropdownChoice => ({
			id: config.id,
			label: config.label ?? config.id,
		})

		const groupsOrItems = groupItemsByCollection(
			connections.rootCollections(),
			allConnections,
			getItemChoice,
			filterItem
		)

		// Add "All Connections" option at the beginning if requested
		if (includeAll) {
			const allChoice: DropdownChoice = { id: 'all', label: 'All Connections' }

			return [allChoice, ...groupsOrItems]
		}

		return groupsOrItems
	}, [connections, includeAll, filterActionsRecorder])

	if (multiple) {
		return (
			<MultiDropdownInputField
				htmlName={id}
				placeholder={null}
				disabled={disabled}
				value={optionValueAsChoiceIds(value)}
				choices={choices}
				sortSelection
				setValue={setValue}
			/>
		)
	} else {
		return (
			<DropdownInputField
				htmlName={id}
				disabled={disabled}
				value={optionValueAsChoiceId(value)}
				choices={choices}
				setValue={setValue}
			/>
		)
	}
})

interface InternalPageDropdownProps {
	id: string | undefined
	isLocatedInGrid: boolean
	includeStartup: boolean | undefined
	includeDirection: boolean | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
}

export const InternalPageDropdown = observer(function InternalPageDropdown({
	id,
	isLocatedInGrid,
	includeStartup,
	includeDirection,
	value,
	setValue,
	disabled,
}: InternalPageDropdownProps) {
	const { pages } = useContext(RootAppStoreContext)

	const choices = useComputed(() => {
		const choices: DropdownChoice[] = []
		if (isLocatedInGrid) {
			choices.push({ id: 0, label: 'This page' })
		}
		if (includeStartup) {
			choices.push({ id: 'startup', label: 'Startup page' })
		}
		if (includeDirection) {
			choices.push({ id: 'back', label: 'Back' }, { id: 'forward', label: 'Forward' })
		}

		pages.data.forEach((pageInfo, i) => {
			choices.push({ id: i + 1, label: `${i + 1} (${pageInfo.name || ''})` })
		})

		return choices
	}, [pages, isLocatedInGrid, includeStartup, includeDirection])

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface InternalPageIdDropdownProps {
	id: string | undefined
	// isLocatedInGrid: boolean
	includeStartup: boolean | undefined
	includeDirection: boolean | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
	multiple?: boolean
}

export const InternalPageIdDropdown = observer(function InternalPageDropdown({
	id,
	// isLocatedInGrid,
	includeStartup,
	includeDirection,
	value,
	setValue,
	disabled,
	multiple,
}: InternalPageIdDropdownProps) {
	const { pages } = useContext(RootAppStoreContext)

	const choices = useComputed(() => {
		const choices: DropdownChoice[] = []
		// if (isLocatedInGrid) {
		// 	choices.push({ id: 0, label: 'This page' })
		// }
		if (includeStartup) {
			choices.push({ id: 'startup', label: 'Startup page' })
		}
		if (includeDirection) {
			choices.push({ id: 'back', label: 'Back' }, { id: 'forward', label: 'Forward' })
		}

		pages.data.forEach((pageInfo, i) => {
			choices.push({ id: pageInfo.id, label: `${i + 1} (${pageInfo.name || ''})` })
		})

		return choices
	}, [pages, /*isLocatedInGrid,*/ includeStartup, includeDirection])

	if (multiple === undefined || !multiple) {
		return (
			<DropdownInputField
				htmlName={id}
				disabled={disabled}
				value={optionValueAsChoiceId(value)}
				choices={choices}
				setValue={setValue}
			/>
		)
	} else {
		return (
			<MultiDropdownInputField
				htmlName={id}
				placeholder={null}
				disabled={disabled}
				value={optionValueAsChoiceIds(value)}
				choices={choices}
				setValue={setValue}
			/>
		)
	}
})

interface InternalCustomVariableDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	includeNone: boolean | undefined
	disabled?: boolean
}

export const InternalCustomVariableDropdown = observer(function InternalCustomVariableDropdown({
	id,
	value,
	setValue,
	includeNone,
	disabled,
}: Readonly<InternalCustomVariableDropdownProps>) {
	const { variablesStore: customVariables } = useContext(RootAppStoreContext)

	const choices = useComputed((): DropdownChoicesOrGroups => {
		interface MinimalCustomVariable {
			id: string
			description: string
			collectionId: string | null
		}

		// Convert custom variables Map to array of objects with id field
		const allCustomVariables = Array.from(customVariables.customVariables.entries()).map(
			([id, info]): MinimalCustomVariable => ({
				id,
				description: info.description,
				collectionId: info.collectionId || null,
			})
		)

		const getItemChoice = (variable: MinimalCustomVariable): DropdownChoice => ({
			id: variable.id,
			label: variable.description,
		})

		const groupsOrItems = groupItemsByCollection(
			customVariables.rootCustomVariableCollections(),
			allCustomVariables,
			getItemChoice
		)

		// Add "None" option at the beginning if requested
		if (includeNone) {
			const noneChoice: DropdownChoice = { id: '', label: 'None' }
			return [noneChoice, ...groupsOrItems]
		}

		return groupsOrItems
	}, [customVariables, includeNone])

	return (
		<VariablePickerField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface InternalVariableDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
	supportsLocal: boolean
	localVariablesStore: LocalVariablesStore | null
}

const InternalVariableDropdown = observer(function InternalVariableDropdown({
	id,
	value,
	setValue,
	disabled,
	supportsLocal,
	localVariablesStore,
}: Readonly<InternalVariableDropdownProps>) {
	const baseVariableDefinitions = useGlobalVariableDefinitions()
	const localVariableDefinitions = supportsLocal
		? localVariablesStore?.getOptions({
				entityType: null,
				internalParser: true,
				isLocatedInGrid: false,
				actionContext: EntityListActionContext.NotActions,
			})
		: undefined
	const choices = useComputed(() => {
		const choices: Array<DropdownChoice> = []

		console.log('Local variable definitions', localVariableDefinitions)
		if (localVariableDefinitions) {
			for (const definition of localVariableDefinitions) {
				choices.push({
					id: definition.value,
					label: `${definition.label} (${definition.value})`,
				})
			}
		}

		for (const variable of baseVariableDefinitions) {
			const id = `${variable.connectionLabel}:${variable.name}`
			choices.push({
				id,
				label: variable.description,
			})
		}

		choices.sort((a, b) => String(a.id).localeCompare(String(b.id)))

		return choices
	}, [baseVariableDefinitions, localVariableDefinitions])

	const onPasteIntercept = useCallback((pastedValue: string) => unwrapPastedVariableReference(pastedValue), [])

	return (
		<VariablePickerField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
			regex="/^([\w-_]+):([a-zA-Z0-9-_\.]+)$/"
			allowCustom /* Allow specifying a variable which doesnt currently exist, perhaps as something is offline */
			onPasteIntercept={onPasteIntercept}
		/>
	)
})

interface InternalSurfaceBySerialDropdownProps {
	id: string | undefined
	isLocatedInGrid: boolean
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
	includeSelf: boolean | undefined
	listMode: InternalInputFieldSurfaceSerial['listMode']
}

const InternalSurfaceBySerialDropdown = observer(function InternalSurfaceBySerialDropdown({
	id,
	isLocatedInGrid,
	value,
	setValue,
	disabled,
	includeSelf,
	listMode,
}: InternalSurfaceBySerialDropdownProps) {
	const { surfaces } = useContext(RootAppStoreContext)

	const choices = useComputed(() => {
		const choices: DropdownChoice[] = []
		if (isLocatedInGrid && includeSelf) {
			choices.push({ id: 'self', label: 'Current surface' })
		}

		if (listMode === 'surfaces') {
			for (const group of surfaces.store.values()) {
				if (!group) continue

				for (const surface of group.surfaces) {
					choices.push({
						label: surface.displayName,
						id: surface.id,
					})
				}
			}
		} else {
			for (const group of surfaces.store.values()) {
				if (!group) continue

				choices.push({
					label: group.displayName,
					id: group.id,
				})

				// Also offer the individual member surfaces. Auto-groups are skipped as their id is the
				// same as their sole surface, which would produce a duplicate entry.
				if (listMode === 'groups-and-surfaces' && !group.isAutoGroup) {
					for (const surface of group.surfaces) {
						choices.push({
							label: `${group.displayName} - ${surface.displayName}`,
							id: surface.id,
						})
					}
				}
			}
		}

		return choices
	}, [surfaces, isLocatedInGrid, includeSelf, listMode])

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface SurfaceIntegrationDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
}

const SurfaceIntegrationDropdown = observer(function SurfaceIntegrationDropdown({
	id,
	value,
	setValue,
	disabled,
}: Readonly<SurfaceIntegrationDropdownProps>) {
	const { surfaceInstances } = useContext(RootAppStoreContext)

	const choices = useComputed(
		(): DropdownChoicesOrGroups =>
			groupItemsByCollection(
				surfaceInstances.rootCollections(),
				Array.from(surfaceInstances.instances.values()),
				(config): DropdownChoice => ({ id: config.id, label: config.label || config.id })
			),
		[surfaceInstances]
	)

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface OutboundSurfaceDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
}

const OutboundSurfaceDropdown = observer(function OutboundSurfaceDropdown({
	id,
	value,
	setValue,
	disabled,
}: Readonly<OutboundSurfaceDropdownProps>) {
	const { surfaces } = useContext(RootAppStoreContext)

	const choices = useComputed((): DropdownChoice[] => {
		return surfaces.outboundSurfaces
			.values()
			.map((surface) => ({
				id: surface.id,
				label: surface.displayName || surface.id,
			}))
			.toArray()
	}, [surfaces])

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface InternalTriggerDropdownProps {
	id: string | undefined
	isLocatedInGrid: boolean
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
	includeSelf: boolean | 'abort' | undefined
}

const InternalTriggerDropdown = observer(function InternalTriggerDropdown({
	id,
	isLocatedInGrid,
	value,
	setValue,
	disabled,
	includeSelf,
}: InternalTriggerDropdownProps) {
	const { triggersList } = useContext(RootAppStoreContext)

	const choices = useComputed((): DropdownChoicesOrGroups => {
		const selfChoices: DropdownChoice[] = []

		// Add self options if needed
		if (!isLocatedInGrid && includeSelf) {
			if (includeSelf === 'abort') {
				selfChoices.push({ id: 'self', label: 'Current trigger: except this run' })
				selfChoices.push({ id: 'self:only-this-run', label: 'Current trigger: only this run' })
				selfChoices.push({ id: 'self:all-runs', label: 'Current trigger: all runs' })
			} else {
				selfChoices.push({ id: 'self', label: 'Current trigger' })
			}
		}

		interface MinimalTrigger {
			id: string
			name: string
			collectionId: string | null
		}

		// Convert triggers Map to array of objects with id field
		const allTriggers = Array.from(triggersList.triggers.entries()).map(([id, trigger]): MinimalTrigger => ({
			id,
			name: trigger.name,
			collectionId: trigger.collectionId || null,
		}))

		const getItemChoice = (trigger: MinimalTrigger): DropdownChoice => ({
			id: trigger.id,
			label: trigger.name || `Trigger #${trigger.id}`,
		})

		const groupsOrItems = groupItemsByCollection(triggersList.rootCollections(), allTriggers, getItemChoice)

		// Prepend self choices at the top (before all groups)
		return [...selfChoices, ...groupsOrItems]
	}, [triggersList, isLocatedInGrid, includeSelf])

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface InternalTriggerCollectionDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
}

const InternalTriggerCollectionDropdown = observer(function InternalTriggerCollectionDropdown({
	id,
	value,
	setValue,
	disabled,
}: InternalTriggerCollectionDropdownProps) {
	const { triggersList } = useContext(RootAppStoreContext)

	const choices = useCollectionChoices(triggersList)

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

interface InternalConnectionCollectionDropdownProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: JsonValue | undefined) => void
	disabled: boolean
}

const InternalConnectionCollectionDropdown = observer(function InternalConnectionCollectionDropdown({
	id,
	value,
	setValue,
	disabled,
}: InternalConnectionCollectionDropdownProps) {
	const { connections } = useContext(RootAppStoreContext)

	const choices = useCollectionChoices(connections)

	return (
		<DropdownInputField
			htmlName={id}
			disabled={disabled}
			value={optionValueAsChoiceId(value)}
			choices={choices}
			setValue={setValue}
		/>
	)
})

function useCollectionChoices<T>(listStore: GenericCollectionsStore<T>): DropdownChoice[] {
	return useComputed(() => {
		const choices: DropdownChoice[] = []

		const processCollections = (collections: CollectionBase<T>[], parentPath: string[]) => {
			for (const collection of collections) {
				const label = collection.label || `Collection #${collection.id}`
				const fullPath = [...parentPath, label].join(' / ')

				choices.push({
					id: collection.id,
					label: fullPath,
				})

				if (collection.children) {
					processCollections(collection.children, [...parentPath, label])
				}
			}
		}
		processCollections(listStore.rootCollections(), [])

		return choices
	}, [listStore])
}
