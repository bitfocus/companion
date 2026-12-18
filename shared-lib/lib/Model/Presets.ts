import type { ObjectPatch } from '../Diff.js'
import type { LayeredButtonModel } from './ButtonModel.js'
import type { SomeEntityModel } from './EntityModel.js'
import type { PresetLocalVariableInputField } from './Options.js'
import type { VariableValue, VariableValues } from './Variables.js'

export interface PresetDefinition {
	id: string
	name: string
	type: 'button'
	model: LayeredButtonModel
	presetExtraFeedbacks: SomeEntityModel[]
	keywords: string[] | undefined
	/** The input fields of the local variables the user can edit on a linked preset, keyed by variable name */
	localVariableInputs: Record<string, PresetLocalVariableInputField>

	/**
	 * Lazily-computed, content-based checksum of this preset (memoised on first access). Reference and preview
	 * controls read it - via the model produced by `convertPresetTo*ControlModel` - to detect whether a
	 * `updatePresets` actually changed the preset. Reset naturally because the whole definition is replaced when
	 * a connection re-reports its presets.
	 */
	checksum?: string
}

export interface UIPresetSection {
	id: string
	name: string
	order: number
	description?: string
	definitions: Record<string, UIPresetGroup>
	keywords?: string[]
}

/**
 * The presets for a single connection, as viewed by the ui.
 * Carries connection-level metadata alongside the sections so the ui/backend don't have to look up the
 * module manifest to know what the connection supports.
 */
export interface UIPresetSections {
	/** Whether this connection's module supports being placed as a live preset reference (linked preset) */
	supportsReferences: boolean
	sections: Record<string, UIPresetSection>
}

export interface UIPresetGroupBase {
	id: string
	name: string
	order: number
	description?: string
	keywords?: string[]
}
export interface UIPresetGroupSimple extends UIPresetGroupBase {
	type: 'simple'
	presets: Record<string, UIPresetDefinition>
}
export interface UIPresetGroupTemplate extends UIPresetGroupBase {
	type: 'template'

	definition: UIPresetDefinition

	// Templating
	templateVariableName: string
	templateValues: {
		label: string | null
		value?: VariableValue
	}[]

	commonVariableValues: VariableValues | null
}

export type UIPresetGroup = UIPresetGroupSimple | UIPresetGroupTemplate

export interface UIPresetDefinition {
	id: string
	order: number
	label: string
	keywords?: string[]
}

export type UIPresetDefinitionUpdate =
	| UIPresetDefinitionUpdateInit
	| UIPresetDefinitionUpdateAdd
	| UIPresetDefinitionUpdateRemove
	| UIPresetDefinitionUpdatePatch

export interface UIPresetDefinitionUpdateInit {
	type: 'init'
	definitions: Record<string, UIPresetSections>
}
export interface UIPresetDefinitionUpdateAdd {
	type: 'add'
	connectionId: string
	definitions: UIPresetSections
}
export interface UIPresetDefinitionUpdateRemove {
	type: 'remove'
	connectionId: string
}
export interface UIPresetDefinitionUpdatePatch {
	type: 'patch'
	connectionId: string
	patch: ObjectPatch<UIPresetSections>
}
