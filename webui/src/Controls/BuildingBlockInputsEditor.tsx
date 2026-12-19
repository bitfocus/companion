import type { AuthorableInputField } from '@companion-app/shared/Model/Options.js'
import {
	InputFieldDefinitionsEditor,
	type InputFieldDefinitionsService,
} from '~/Components/InputFieldDefinitionsEditor/InputFieldDefinitionsEditor.js'
import { LocalVariablesSupportHint } from '~/Controls/InputFeatures.js'
import { assertNever } from '~/Resources/util.js'

interface BuildingBlockInputsEditorProps {
	/** Edits the inputs, with each kind's own procedures */
	service: InputFieldDefinitionsService
	inputs: AuthorableInputField[]
	/** What the building block is used as, and is made of, such as `action` */
	usedAs: 'action' | 'feedback' | 'element' | 'preset'
	collapseStorageId: string
}

/**
 * The inputs of a building block, such as a custom action, which are the options of whatever uses it
 */
export function BuildingBlockInputsEditor({
	service,
	inputs,
	usedAs,
	collapseStorageId,
}: BuildingBlockInputsEditorProps): React.JSX.Element {
	return (
		<InputFieldDefinitionsEditor
			heading="Inputs"
			subheading={
				<>
					<p className="text-sm text-muted mb-1">
						<InputsDescription usedAs={usedAs} />
					</p>
					<LocalVariablesSupportHint subject="Inputs" />
				</>
			}
			headingActions={null}
			fields={inputs}
			service={service}
			readonly={false}
			localVariablesStore={null}
			collapseStorageId={collapseStorageId}
		/>
	)
}

function InputsDescription({ usedAs }: { usedAs: BuildingBlockInputsEditorProps['usedAs'] }): React.JSX.Element {
	switch (usedAs) {
		case 'action':
		case 'feedback':
		case 'element':
			return (
				<>
					The inputs are the options of the {usedAs}. Their values are available to the {usedAs}s as{' '}
					<code>$(options:id)</code>.
				</>
			)
		case 'preset':
			return (
				<>
					Each button placed from the preset has its own value for each input, which can be set on a linked button.
					Their values are available to the preset as <code>$(options:id)</code>.
				</>
			)
		default:
			assertNever(usedAs)
			return <></>
	}
}
