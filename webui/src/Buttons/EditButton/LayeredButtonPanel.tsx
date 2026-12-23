import { useCallback } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { LayeredButtonModel, NormalButtonRuntimeProps } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { useControlNotesSetter, useNotesEditor } from '~/Controls/useNotesEditor.js'
import { ControlHotPressButtons } from './ControlHotPressButtons.js'
import { EditButtonLayout } from './EditButtonLayout.js'
import { LayeredButtonEditor } from './LayeredButtonEditor/LayeredButtonEditor.js'
import { LiveStepLabel } from './LiveStep.js'
import { MakeCustomPresetButton } from './MakeCustomPresetButton.js'
import { LayeredButtonExtraTabs, useButtonEditorMainTab, type ButtonEditorPosition } from './useButtonEditorMainTab.js'

interface LayeredButtonPanelProps {
	controlId: SomeControlId
	location: ControlLocation
	config: LayeredButtonModel
	runtimeProps: NormalButtonRuntimeProps
	position: ButtonEditorPosition
}

export function LayeredButtonPanel({
	controlId,
	location,
	config,
	runtimeProps,
	position,
}: LayeredButtonPanelProps): React.JSX.Element {
	const setControlNotes = useControlNotesSetter(controlId, 'button-layered')
	const notesState = useNotesEditor(controlId, config.options.notes, setControlNotes)
	const { setPosition } = position
	const setStepId = useCallback((stepId: string | null) => setPosition('actions', stepId), [setPosition])
	const editorTabs = useButtonEditorMainTab(config.steps, LayeredButtonExtraTabs, position)

	return (
		<EditButtonLayout
			controlId={controlId}
			location={location}
			typeLabel="Regular button"
			liveStep={<LiveStepLabel steps={config.steps} currentStepId={runtimeProps.current_step_id} />}
			testControls={<ControlHotPressButtons location={location} showRotaries={config.options.rotaryActions} />}
			actions={<MakeCustomPresetButton location={location} />}
			notesState={notesState}
			editorTabs={editorTabs}
		>
			<LayeredButtonEditor
				config={config}
				controlId={controlId}
				runtimeProps={runtimeProps}
				location={location}
				inputFields={null}
				activeMainTab={editorTabs.activeTab}
				stepId={position.stepId}
				setStepId={setStepId}
			/>
		</EditButtonLayout>
	)
}
