import { validateActionSetId } from '@companion-app/shared/ControlId.js'
import { BANNED_PROPS } from '@companion-app/shared/Expressions.js'
import {
	createEmptyActionSet,
	createEmptyActionSets,
	type ActionSetId,
	type ActionSetsModel,
	type ActionStepOptions,
	type SomeActionSetModel,
} from '@companion-app/shared/Model/ActionModel.js'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import type {
	PresetDefinition,
	UIPresetDefinition,
	UIPresetGroupSimple,
	UIPresetSection,
} from '@companion-app/shared/Model/Presets.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type {
	CompanionButtonPresetDefinition,
	CompanionPresetAction,
	CompanionPresetDefinition,
} from '@companion-module/base-old'
import type { Complete } from '@companion-module/host'
import type { Logger } from '../../Log/Controller.js'
import { ConvertLegacyStyleToElements } from '../../Resources/ConvertLegacyStyleToElements.js'
import { createStableIdGenerator } from '../../Resources/IdGenerator.js'
import type { PresetEntryConversionContext } from './Thread/PresetInternalEntities.js'
import {
	convertActionsDelay,
	convertPresetFeedbacksToEntities,
	ConvertPresetStyleToDrawStyle,
} from './Thread/PresetUtils.js'

const DefaultStepOptions: Complete<ActionStepOptions> = {
	name: undefined,
}

export function ConvertPresetDefinitions(
	logger: Logger,
	connectionId: string,
	connectionUpgradeIndex: number | undefined,
	rawPresets: (CompanionPresetDefinition & { id: string })[]
): {
	presets: ReadonlyMap<string, PresetDefinition>
	uiPresets: Record<string, UIPresetSection>
} {
	if (!rawPresets || rawPresets.length === 0) {
		return {
			presets: new Map(),
			uiPresets: {},
		}
	}

	// First, lets convert all the presets to the representation we need internally
	const presets = new Map<string, PresetDefinition>()
	rawPresets.forEach((preset, i) => {
		if (preset.type !== 'button') return

		if (!preset.id) preset.id = `_tmp_id_${i}`

		const convertedPreset = ConvertPresetDefinition(logger, connectionId, connectionUpgradeIndex, preset.id, preset)
		if (convertedPreset) presets.set(convertedPreset.id, convertedPreset)
	})

	// Now, convert the ui representation
	const uiPresets: Record<string, UIPresetSection> = {}

	const sortedCategories = new Set<string>(rawPresets.map((p) => p.category)).values().toArray().sort()
	sortedCategories.forEach((category, i) => {
		if (BANNED_PROPS.has(category)) return
		// This is not very efficient, but probably good enough?
		const presetsInCategory = rawPresets.filter((p) => p.category === category)

		const groupedPresets = splitPresetsIntoGroups(presetsInCategory)
		if (groupedPresets.length === 0) return

		uiPresets[category] = {
			id: category,
			name: category,
			order: i,
			description: undefined, // Not supported
			definitions: Object.fromEntries(groupedPresets.map((g) => [g.id, g])),
			keywords: undefined,
		} satisfies Complete<UIPresetSection>
	})

	return {
		presets,
		uiPresets,
	}
}

function splitPresetsIntoGroups(presets: (CompanionPresetDefinition & { id: string })[]): UIPresetGroupSimple[] {
	const groups: UIPresetGroupSimple[] = []

	let currentGroup: UIPresetGroupSimple | null = null
	let currentIndex = 0

	for (const preset of presets) {
		if (preset.type === 'text') {
			// Start a new group with this text preset as the heading
			currentGroup = {
				type: 'simple',
				id: `unknown-${groups.length}`,
				name: preset.name,
				order: groups.length,
				description: preset.text,
				presets: {},
				keywords: undefined,
			} satisfies Complete<UIPresetGroupSimple>
			currentIndex = 0
			groups.push(currentGroup)
		} else if (preset.type === 'button') {
			if (BANNED_PROPS.has(preset.id)) continue
			// Add to current group, or create a new group without heading if needed
			if (!currentGroup) {
				currentGroup = {
					type: 'simple',
					id: 'unknown',
					name: '',
					order: 0,
					description: undefined,
					presets: {},
					keywords: undefined,
				} satisfies Complete<UIPresetGroupSimple>
				groups.push(currentGroup)
			}

			// Fill in a group id if this is the first preset in the group
			if (currentIndex === 0) currentGroup.id = `group___${preset.id}`

			currentGroup.presets[preset.id] = {
				id: preset.id,
				order: currentIndex++,
				label: preset.name,
				keywords: undefined,
			} satisfies Complete<UIPresetDefinition>
		}
	}

	return groups
}

function ConvertPresetDefinition(
	logger: Logger,
	connectionId: string,
	connectionUpgradeIndex: number | undefined,
	presetId: string,
	rawPreset: CompanionButtonPresetDefinition
): PresetDefinition | null {
	try {
		if (rawPreset.type !== 'button') return null

		// These cannot be linked, but their checksum still drives the preset preview's rebuild guard.
		const generateId = createStableIdGenerator(presetId)

		// Legacy modules predate `internal:*` preset entries and have no host-side validation of them,
		// so they must never be translated to internal entities
		const entryCtx: PresetEntryConversionContext = {
			logger,
			connectionId,
			connectionUpgradeIndex,
			allowInternalEntities: false,
			generateId,
		}

		const parsedStyle = ConvertLegacyStyleToElements(
			ConvertPresetStyleToDrawStyle(rawPreset.style),
			convertPresetFeedbacksToEntities(rawPreset.feedbacks, entryCtx),
			rawPreset.previewStyle,
			// Legacy (pre-2.0) modules do not declare per-feedback affectedProperties
			null,
			generateId,
			undefined
		)

		const presetDefinition: PresetDefinition = {
			id: presetId,
			name: rawPreset.name,
			type: rawPreset.type,
			model: {
				type: 'button-layered',
				options: {
					rotaryActions: rawPreset.options?.rotaryActions ?? false,
					stepProgression: (rawPreset.options?.stepAutoProgress ?? true) ? 'auto' : 'manual',
					stepExpression: '',
					canModifyStyleInApis: false,
					notes: '',
				},

				feedbacks: parsedStyle.feedbacks,
				style: {
					layers: parsedStyle.layers,
				},

				steps: {},
				localVariables: [],
			},
			presetExtraFeedbacks: parsedStyle.previewStyleFeedbacks,
			keywords: undefined,
		}

		if (rawPreset.steps) {
			for (let i = 0; i < rawPreset.steps.length; i++) {
				const actionSets: Record<ActionSetId, SomeActionSetModel | undefined> = createEmptyActionSets()
				const newStep: NormalButtonSteps[0] = {
					action_sets: actionSets as ActionSetsModel,
					options: structuredClone(DefaultStepOptions),
				}
				presetDefinition.model.steps[i] = newStep

				const rawStep = rawPreset.steps[i]
				if (!rawStep) continue

				if (rawStep.name) newStep.options.name = rawStep.name

				for (const [setId, set] of Object.entries(rawStep)) {
					if (setId === 'name') continue

					const setIdSafe = validateActionSetId(setId as any)
					if (setIdSafe === undefined) {
						logger.warn(`Invalid set id: ${setId}`)
						continue
					}

					const setActions: CompanionPresetAction[] = Array.isArray(set) ? set : set.actions

					if (setActions) {
						const actionSet = {
							...createEmptyActionSet(setIdSafe),
							actions: convertActionsDelay(setActions, rawPreset.options?.relativeDelay, entryCtx),
						}
						if (actionSet.type === 'duration') actionSet.runWhileHeld = !!set.options?.runWhileHeld

						actionSets[setIdSafe] = actionSet
					}
				}
			}
		}

		// Ensure that there is at least one step
		if (Object.keys(presetDefinition.model.steps).length === 0) {
			presetDefinition.model.steps[0] = {
				action_sets: createEmptyActionSets(),
				options: structuredClone(DefaultStepOptions),
			}
		}

		return presetDefinition
	} catch (e) {
		logger.warn(`Received invalid preset "${rawPreset.name}"(${presetId}): ${stringifyError(e)}`)
		return null
	}
}
