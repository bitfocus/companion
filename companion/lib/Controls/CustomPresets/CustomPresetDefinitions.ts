import type { LayeredButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type { CustomPresetCollection } from '@companion-app/shared/Model/CustomPresetModel.js'
import type { PresetLocalVariableInputField } from '@companion-app/shared/Model/Options.js'
import type { PresetDefinition, UIPresetDefinition, UIPresetSection } from '@companion-app/shared/Model/Presets.js'

/** The id of the section holding the custom presets which are not in a collection */
export const UNGROUPED_CUSTOM_PRESETS_SECTION_ID = '__ungrouped__'

/** The id of the section of a collection, which can't be that of the ungrouped section, whatever the collection id */
export function customPresetCollectionSectionId(collectionId: string): string {
	return `collection:${collectionId}`
}

/** The id of the one group in each section of custom presets */
const CUSTOM_PRESETS_GROUP_ID = 'presets'

/** What a custom preset is offered as, from the control which holds it */
export interface CustomPresetSource {
	/** The id of the custom preset, which is the id of its preset */
	readonly id: string
	readonly name: string
	readonly description: string
	readonly sortOrder: number
	readonly collectionId: string | undefined
	/** The button it places */
	readonly model: LayeredButtonModel
	/** The input field of each local variable of the button which a linked button can set, by variable name */
	readonly localVariableInputs: Record<string, PresetLocalVariableInputField>
}

export interface CustomPresetDefinitions {
	readonly presets: ReadonlyMap<string, PresetDefinition>
	readonly sections: Record<string, UIPresetSection>
}

/**
 * Build the presets and the sections of the presets list from the custom presets. Each collection is a section, named
 * by its path through its parent collections, in the order the collections are listed, followed by a section for the
 * custom presets in no collection. A section has only the custom presets directly in its collection, and one without
 * any is left out
 */
export function buildCustomPresetDefinitions(
	customPresets: Iterable<CustomPresetSource>,
	collections: readonly CustomPresetCollection[]
): CustomPresetDefinitions {
	const presets = new Map<string, PresetDefinition>()
	const presetsBySection = new Map<string, CustomPresetSource[]>()

	const sectionInfos: { id: string; name: string }[] = []
	/** The section of each collection, by collection id */
	const collectionSectionIds = new Map<string, string>()
	const addCollections = (list: readonly CustomPresetCollection[], parentNames: readonly string[]) => {
		for (const collection of [...list].sort((a, b) => a.sortOrder - b.sortOrder)) {
			const names = [...parentNames, collection.label || 'Unnamed collection']
			const sectionId = customPresetCollectionSectionId(collection.id)
			collectionSectionIds.set(collection.id, sectionId)
			sectionInfos.push({ id: sectionId, name: names.join(' / ') })
			addCollections(collection.children, names)
		}
	}
	addCollections(collections, [])
	sectionInfos.push({ id: UNGROUPED_CUSTOM_PRESETS_SECTION_ID, name: 'Ungrouped' })

	for (const customPreset of customPresets) {
		presets.set(customPreset.id, {
			id: customPreset.id,
			name: customPreset.name,
			type: 'button',
			model: customPreset.model,
			presetExtraFeedbacks: [],
			keywords: undefined,
			localVariableInputs: customPreset.localVariableInputs,
		})

		const sectionId =
			(customPreset.collectionId && collectionSectionIds.get(customPreset.collectionId)) ||
			UNGROUPED_CUSTOM_PRESETS_SECTION_ID

		let sectionPresets = presetsBySection.get(sectionId)
		if (!sectionPresets) {
			sectionPresets = []
			presetsBySection.set(sectionId, sectionPresets)
		}
		sectionPresets.push(customPreset)
	}

	// The ids come from the config, so the records are built from entries, which can't set their prototype
	const sectionEntries: [string, UIPresetSection][] = []
	sectionInfos.forEach((info, sectionIndex) => {
		const sectionPresets = presetsBySection.get(info.id)
		if (!sectionPresets) return

		const uiPresets: Record<string, UIPresetDefinition> = Object.fromEntries(
			sectionPresets
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map((customPreset, presetIndex): [string, UIPresetDefinition] => [
					customPreset.id,
					{
						id: customPreset.id,
						order: presetIndex,
						label: customPreset.name,
						keywords: customPreset.description ? [customPreset.description] : undefined,
					},
				])
		)

		sectionEntries.push([
			info.id,
			{
				id: info.id,
				name: info.name,
				order: sectionIndex,
				definitions: {
					[CUSTOM_PRESETS_GROUP_ID]: {
						type: 'simple',
						id: CUSTOM_PRESETS_GROUP_ID,
						name: '',
						order: 0,
						presets: uiPresets,
					},
				},
			},
		])
	})

	return { presets, sections: Object.fromEntries(sectionEntries) }
}
