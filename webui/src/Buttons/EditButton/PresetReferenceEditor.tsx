import { faLink, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { Link } from '@tanstack/react-router'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useId } from 'react'
import { ParseControlId, type CustomPresetControlId } from '@companion-app/shared/ControlId.js'
import {
	getPresetReferenceEditableVariables,
	type PresetReferenceButtonModel,
} from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation, DropdownChoice, DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { getCustomPresetOfReference } from '@companion-app/shared/Model/CustomPresetModel.js'
import type { PresetLocalVariableInputField } from '@companion-app/shared/Model/Options.js'
import type { VariableValue } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { SimpleDropdownInputField } from '~/Components/DropdownInputFieldSimple.js'
import { Form, FormLabel } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid'
import { Note } from '~/Components/Note.js'
import VariableInputGroup from '~/Components/VariableInputGroup.js'
import { getInputFeatures } from '~/Controls/InputFeatures.js'
import { OptionsInputControl } from '~/Controls/OptionsInputControl.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { PreventDefaultHandler, useComputed } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'

interface PresetReferenceEditorProps {
	config: PresetReferenceButtonModel
	location: ControlLocation
}

/**
 * Read-only editor shown for a placed preset reference. It explains that the button is linked to a preset
 * (and whether its source, a connection or a custom preset, is currently available), lets the user switch which
 * connection it references (matched by module), and lets the user edit only the templated variable values - the only
 * editable fields on a reference.
 */
export const PresetReferenceEditor = observer(function PresetReferenceEditor({
	config,
	location,
}: PresetReferenceEditorProps) {
	const customPresetId = getCustomPresetOfReference(config.presetRef)
	const editableVariables = getPresetReferenceEditableVariables(config)

	return (
		<>
			<Note tone="neutral" icon={faLink} actions={null} className="my-2">
				This button is <strong>linked</strong> to a preset, and updates automatically when the preset changes. Use{' '}
				<strong>Edit</strong> above to unlink it into a normal, fully editable button.
			</Note>

			{customPresetId ? (
				<CustomPresetSource controlId={customPresetId} />
			) : (
				<ConnectionPresetSource
					connectionId={config.presetRef.connectionId}
					moduleId={config.presetRef.moduleId}
					location={location}
				/>
			)}

			{editableVariables.length > 0 && (
				<>
					<h5 className="mt-4">Preset variables</h5>
					<p className="text-muted small">
						These values came from the preset and can be customised. Other settings are managed by the preset.
					</p>
					<Form row className="gap-2" onSubmit={PreventDefaultHandler}>
						{editableVariables.map((variable) => (
							<PresetReferenceVariableRow key={variable.variableName} location={location} {...variable} />
						))}
					</Form>
				</>
			)}
		</>
	)
})

interface ConnectionPresetSourceProps {
	connectionId: string
	moduleId: string
	location: ControlLocation
}

/**
 * The connection a preset comes from, which is whether it is available, and which can be switched to another connection
 * of the same module
 */
const ConnectionPresetSource = observer(function ConnectionPresetSource({
	connectionId,
	moduleId,
	location,
}: ConnectionPresetSourceProps) {
	const { connections } = useContext(RootAppStoreContext)

	const connectionInfo = connections.getInfo(connectionId)
	const sourceAvailable = !!connectionInfo && connectionInfo.enabled

	const connectionChoices = useComputed<DropdownChoice[]>(
		() =>
			connections
				.getAllOfModuleId(moduleId)
				.map((c) => ({ id: c.id, label: c.enabled ? c.label : `${c.label} (disabled)` })),
		[connections, moduleId]
	)

	const setConnectionMutation = useMutationExt(trpc.controls.setPresetReferenceConnection.mutationOptions())
	const setConnection = useCallback(
		(value: DropdownChoiceId) => {
			setConnectionMutation
				.mutateAsync({ location, connectionId: String(value) })
				.catch((err) => console.error(`Failed to switch preset reference connection: ${stringifyError(err)}`))
		},
		[setConnectionMutation, location]
	)

	const connectionFieldId = useId()

	return (
		<>
			{!sourceAvailable && (
				<Note tone="warning" icon={faTriangleExclamation} actions={null} className="my-2">
					The source {connectionInfo ? 'connection is disabled' : 'connection no longer exists'}. This button is showing
					its last known state.
				</Note>
			)}

			<Form row className="gap-2" onSubmit={PreventDefaultHandler}>
				<FormLabel htmlFor={connectionFieldId} sm={4} column="sm">
					Connection
				</FormLabel>
				<Grid.Col sm={8}>
					<SimpleDropdownInputField
						id={connectionFieldId}
						choices={connectionChoices}
						value={connectionId}
						setValue={setConnection}
						badOptionPrefix="Unavailable"
						noOptionsMessage="No connections of this module"
					/>
				</Grid.Col>
			</Form>
		</>
	)
})

/**
 * The custom preset a preset comes from, which is whether it still exists, with a link to edit it
 */
const CustomPresetSource = observer(function CustomPresetSource({ controlId }: { controlId: CustomPresetControlId }) {
	const { customPresetsList } = useContext(RootAppStoreContext)

	const customPreset = customPresetsList.customPresets.get(controlId)
	const parsedId = ParseControlId(controlId)

	if (!customPreset || parsedId?.type !== 'custom-preset') {
		return (
			<Note tone="warning" icon={faTriangleExclamation} actions={null} className="my-2">
				The custom preset no longer exists. This button is showing its last known state.
			</Note>
		)
	}

	return (
		<p className="my-2">
			Custom preset:{' '}
			<Link
				to="/custom-presets/$controlId"
				params={{ controlId: parsedId.customPresetId }}
				title="Edit the custom preset"
			>
				{customPreset.name || 'Unnamed custom preset'}
			</Link>
		</p>
	)
})

interface PresetReferenceVariableRowProps {
	location: ControlLocation
	variableName: string
	label: string
	input: PresetLocalVariableInputField | undefined
	value: VariableValue
}

function PresetReferenceVariableRow({ location, variableName, label, input, value }: PresetReferenceVariableRowProps) {
	const setVariableMutation = useMutationExt(trpc.controls.setPresetReferenceVariable.mutationOptions())

	const setValue = useCallback(
		(newValue: VariableValue | undefined) => {
			setVariableMutation
				.mutateAsync({ location, variableName, value: newValue })
				.catch((e) => console.error(`Failed to set preset reference variable: ${stringifyError(e)}`))
		},
		[setVariableMutation, location, variableName]
	)

	const fieldId = useId()

	return (
		<>
			<FormLabel htmlFor={fieldId} sm={4} column="sm" title={label !== variableName ? variableName : undefined}>
				{label}
			</FormLabel>
			<Grid.Col sm={8}>
				{input ? (
					<OptionsInputControl
						inputId={fieldId}
						allowInternalFields={false}
						isLocatedInGrid
						entityType={null}
						option={input}
						value={value}
						setValue={setValue}
						localVariablesStore={null}
						features={getInputFeatures(input)}
					/>
				) : (
					<VariableInputGroup id={fieldId} value={value} setValue={setValue} />
				)}
			</Grid.Col>
		</>
	)
}
