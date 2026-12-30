import { useCallback, useId, useMemo, useState } from 'react'
import type { CustomPresetControlId } from '@companion-app/shared/ControlId.js'
import type { NormalButtonRuntimeProps } from '@companion-app/shared/Model/ButtonModel.js'
import type { CustomPresetModel, CustomPresetOptions } from '@companion-app/shared/Model/CustomPresetModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { toCompanionInputField, type SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { ButtonEditorTabBar } from '~/Buttons/EditButton/ButtonEditorTabs.js'
import { LayeredButtonEditor } from '~/Buttons/EditButton/LayeredButtonEditor/LayeredButtonEditor.js'
import {
	LayeredButtonExtraTabs,
	useButtonEditorTabs,
	type ButtonEditorExtraTabs,
	type ButtonEditorMainTabState,
} from '~/Buttons/EditButton/useButtonEditorMainTab.js'
import { FormLabel } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid.js'
import type { InputFieldDefinitionsService } from '~/Components/InputFieldDefinitionsEditor/InputFieldDefinitionsEditor.js'
import { TextInputFieldSimple } from '~/Components/TextInputField.js'
import { BuildingBlockInputsEditor } from '~/Controls/BuildingBlockInputsEditor.js'
import { AddNoteButton, NotesStrip } from '~/Controls/Notes.js'
import { useBuildingBlockInputsService } from '~/Controls/useBuildingBlockInputsService.js'
import { useControlOptionsSetter } from '~/Controls/useControlOptionsSetter.js'
import { useControlNotesSetter, useNotesEditor } from '~/Controls/useNotesEditor.js'
import { useControlConfig } from '~/Hooks/useControlConfig.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { LoadingRetryOrError } from '~/Resources/Loading.js'
import { assertNever } from '~/Resources/util.js'
import { CUSTOM_PRESET_EDIT_TAB_PATHS, type CustomPresetEditTab } from './customPresetEditTabs.js'
import { CustomPresetUsesEditor } from './UsesEditor.js'
import './EditPanel.css'

interface EditCustomPresetPanelProps {
	controlId: CustomPresetControlId
	activeTab: CustomPresetEditTab
	setActiveTab: (tab: CustomPresetEditTab) => void
}

export function EditCustomPresetPanel({
	controlId,
	activeTab,
	setActiveTab,
}: EditCustomPresetPanelProps): React.JSX.Element {
	const { controlConfig, error: configError, reloadConfig } = useControlConfig(controlId)

	const loadError = configError ?? null
	const dataReady = !loadError && !!controlConfig

	return (
		<div className="flex flex-col flex-1 min-h-0 overflow-hidden">
			<LoadingRetryOrError dataReady={dataReady} error={loadError} doRetry={reloadConfig} design="pulse" />
			{controlConfig && (
				<CustomPresetPanelContent
					config={controlConfig.config}
					runtimeProps={controlConfig.runtime}
					controlId={controlId}
					activeTab={activeTab}
					setActiveTab={setActiveTab}
				/>
			)}
		</div>
	)
}

interface CustomPresetPanelContentProps {
	config: CustomPresetModel
	runtimeProps: NormalButtonRuntimeProps
	controlId: CustomPresetControlId
	activeTab: CustomPresetEditTab
	setActiveTab: (tab: CustomPresetEditTab) => void
}

function CustomPresetPanelContent({
	config,
	runtimeProps,
	controlId,
	activeTab,
	setActiveTab,
}: CustomPresetPanelContentProps): React.ReactNode {
	const setControlNotes = useControlNotesSetter(controlId, 'custom-preset')
	const notesState = useNotesEditor(controlId, config.options.notes, setControlNotes)

	const inputFields = useMemo(() => config.inputs.map(toCompanionInputField), [config.inputs])
	const inputsService = useBuildingBlockInputsService(controlId)

	// The tabs of a button, its inputs, and the buttons which are linked to it
	const extraTabs = useMemo(
		(): ButtonEditorExtraTabs[] => [
			...LayeredButtonExtraTabs,
			{ id: 'inputs', name: 'Inputs', position: 'end', count: config.inputs.length || undefined },
			{ id: 'uses', name: 'Uses', position: 'end' },
		],
		[config.inputs.length]
	)
	const tabs = useButtonEditorTabs(config.steps, extraTabs)
	const editorTabs = useMemo(
		(): ButtonEditorMainTabState => ({
			tabs,
			activeTab,
			setActiveTab: (tab) => {
				if (isCustomPresetEditTab(tab)) setActiveTab(tab)
			},
		}),
		[tabs, activeTab, setActiveTab]
	)

	return (
		<div className="custom-preset-edit-panel">
			<div className="px-3 pt-2 shrink-0">
				<CustomPresetDetails config={config} controlId={controlId} />
				<div className="flex justify-end">
					<AddNoteButton state={notesState} />
				</div>

				<MyErrorBoundary>
					<NotesStrip key={controlId} state={notesState} />
				</MyErrorBoundary>

				<div className="mt-1">
					<ButtonEditorTabBar {...editorTabs} />
				</div>
			</div>

			<div className="custom-preset-editor">
				<CustomPresetTabContent
					config={config}
					runtimeProps={runtimeProps}
					controlId={controlId}
					activeTab={activeTab}
					inputFields={inputFields}
					inputsService={inputsService}
				/>
			</div>
		</div>
	)
}

interface CustomPresetTabContentProps {
	config: CustomPresetModel
	runtimeProps: NormalButtonRuntimeProps
	controlId: CustomPresetControlId
	activeTab: CustomPresetEditTab
	inputFields: SomeCompanionInputField[]
	inputsService: InputFieldDefinitionsService
}

function CustomPresetTabContent({
	config,
	runtimeProps,
	controlId,
	activeTab,
	inputFields,
	inputsService,
}: CustomPresetTabContentProps): React.ReactNode {
	const [stepId, setStepId] = useState<string | null>(null)

	// Each input is a local variable of a placed button, so can't have the name of one of the preset's
	const localVariableNames = useMemo(
		() =>
			new Set(
				config.localVariables.flatMap((entity) =>
					entity.type === EntityModelType.Feedback && entity.variableName ? [entity.variableName] : []
				)
			),
		[config.localVariables]
	)

	switch (activeTab) {
		case 'inputs':
			return (
				<MyErrorBoundary>
					<BuildingBlockInputsEditor
						service={inputsService}
						inputs={config.inputs}
						takenIds={localVariableNames}
						usedAs="preset"
						collapseStorageId={`custom_preset_inputs_${controlId}`}
					/>
				</MyErrorBoundary>
			)
		case 'uses':
			return (
				<MyErrorBoundary>
					<CustomPresetUsesEditor controlId={controlId} />
				</MyErrorBoundary>
			)
		case 'actions':
		case 'style':
		case 'feedbacks':
		case 'variables':
		case 'options':
			return (
				<LayeredButtonEditor
					config={config}
					controlId={controlId}
					runtimeProps={runtimeProps}
					location={null}
					inputFields={inputFields}
					activeMainTab={activeTab}
					stepId={stepId}
					setStepId={setStepId}
				/>
			)
		default:
			assertNever(activeTab)
			return null
	}
}

function CustomPresetDetails({ config, controlId }: { config: CustomPresetModel; controlId: CustomPresetControlId }) {
	const setOptionInner = useControlOptionsSetter(controlId, 'custom-preset')
	const nameId = useId()
	const descriptionId = useId()

	const setOption = useCallback(
		<K extends keyof CustomPresetOptions>(key: K, value: CustomPresetOptions[K]) => {
			setOptionInner(key, value).catch((e) => {
				console.error(`Set ${key} failed: ${stringifyError(e)}`)
			})
		},
		[setOptionInner]
	)

	return (
		<Grid.Row className="sm:gap-2">
			<FormLabel htmlFor={nameId} sm={4} column="sm">
				Name
			</FormLabel>
			<Grid.Col sm={8}>
				<TextInputFieldSimple
					id={nameId}
					value={config.options.name}
					setValue={(value) => setOption('name', value)}
					placeholder="Custom preset name"
				/>
			</Grid.Col>

			<FormLabel htmlFor={descriptionId} sm={4} column="sm">
				Description
			</FormLabel>
			<Grid.Col sm={8}>
				<TextInputFieldSimple
					id={descriptionId}
					value={config.options.description}
					setValue={(value) => setOption('description', value)}
					placeholder="Helps to find it when searching the presets"
				/>
			</Grid.Col>
		</Grid.Row>
	)
}

function isCustomPresetEditTab(tab: string): tab is CustomPresetEditTab {
	return Object.hasOwn(CUSTOM_PRESET_EDIT_TAB_PATHS, tab)
}
