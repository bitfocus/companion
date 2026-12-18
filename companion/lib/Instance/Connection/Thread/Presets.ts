import { validateActionSetId } from '@companion-app/shared/ControlId.js'
import {
	createEmptyActionSet,
	createEmptyActionSets,
	setActionSet,
	type ActionStepOptions,
} from '@companion-app/shared/Model/ActionModel.js'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import { EntityModelType, type SomeEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import {
	exprVal,
	optionsObjectToExpressionOptions,
	type PresetLocalVariableInputField,
} from '@companion-app/shared/Model/Options.js'
import type {
	PresetDefinition,
	UIPresetDefinition,
	UIPresetGroup,
	UIPresetGroupSimple,
	UIPresetGroupTemplate,
	UIPresetSection,
} from '@companion-app/shared/Model/Presets.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type {
	CompanionButtonStepActions,
	CompanionPresetDefinition,
	CompanionPresetDefinitions,
	CompanionPresetGroup,
	CompanionPresetLocalVariable,
	CompanionPresetReference,
	CompanionPresetSection,
	Complete,
	ModuleLogger,
	SomePresetActionEntry,
} from '@companion-module/host'
import { ConvertLegacyStyleToElements } from '../../../Resources/ConvertLegacyStyleToElements.js'
import { createStableIdGenerator, type IdGenerator } from '../../../Resources/IdGenerator.js'
import { translatePresetLocalVariableInputField } from './ConfigFields.js'
import { convertPresetActionEntries, type PresetEntryConversionContext } from './PresetInternalEntities.js'
import { ConvertLayeredPresetFeedbacksToEntities, ConvertLayerPresetElements } from './PresetsLayered.js'
import { convertPresetFeedbacksToEntities, ConvertPresetStyleToDrawStyle } from './PresetUtils.js'

const DefaultStepOptions: Complete<ActionStepOptions> = {
	name: undefined,
}

export function ConvertPresetDefinitions(
	logger: ModuleLogger,
	connectionId: string,
	connectionUpgradeIndex: number | undefined,
	rawSections: CompanionPresetSection[],
	rawPresets: CompanionPresetDefinitions,
	feedbackAffectedProperties: ReadonlyMap<string, string[] | undefined> | null
): {
	presets: Record<string, PresetDefinition>
	uiPresets: Record<string, UIPresetSection>
} {
	const converter = new PresetDefinitionConverter(
		logger,
		connectionId,
		connectionUpgradeIndex,
		feedbackAffectedProperties
	)

	const uiPresets: Record<string, UIPresetSection> = {}

	try {
		// Translate all the preset definitions
		for (const [id, preset] of Object.entries(rawPresets ?? {})) {
			if (!preset) continue

			if (preset.type === 'alternatives') {
				// Try each variant until one is accepted
				let matched = false
				for (const variant of preset.variants) {
					matched = converter.convertPreset(id, variant)
					if (matched) break
				}

				if (!matched) {
					logger.warn(`Found no compatible/valid variant for "${id}"`)
				}
			} else {
				converter.convertPreset(id, preset)
			}
		}

		rawSections?.forEach?.((rawSection, i) => {
			const section = converter.convertSection(rawSection, i)
			if (!section) return

			uiPresets[section.id] = section
		})
	} catch (e) {
		logger.error(`Converting presets failed: ${stringifyError(e)}`)
		return {
			presets: {},
			uiPresets: {},
		}
	}

	// Sanity check that all referenced presets are present
	const allDefinedPresetIds = new Set(Object.keys(converter.presetDefinitions))
	const unreferencedPresetIds = allDefinedPresetIds.difference(converter.referencedPresetIds)
	if (unreferencedPresetIds.size > 0) {
		logger.warn(
			`Some preset definitions are not referenced by any preset groups, and will be ignored: ${Array.from(unreferencedPresetIds).join(', ')}`
		)
	}

	const missingReferencedPresetIds = converter.missingPresetIds.difference(allDefinedPresetIds)
	if (missingReferencedPresetIds.size > 0) {
		logger.warn(
			`Some preset references could not be found in the preset definitions: ${Array.from(missingReferencedPresetIds).join(', ')}`
		)
	}

	return {
		presets: converter.presetDefinitions,
		uiPresets,
	}
}

class PresetDefinitionConverter {
	readonly #logger: ModuleLogger
	readonly #connectionId: string
	readonly #connectionUpgradeIndex: number | undefined
	readonly #feedbackAffectedProperties: ReadonlyMap<string, string[] | undefined> | null

	readonly referencedPresetIds = new Set<string>()
	readonly missingPresetIds = new Set<string>()
	readonly presetDefinitions: Record<string, PresetDefinition> = {}

	constructor(
		logger: ModuleLogger,
		connectionId: string,
		connectionUpgradeIndex: number | undefined,
		feedbackAffectedProperties: ReadonlyMap<string, string[] | undefined> | null
	) {
		this.#logger = logger
		this.#connectionId = connectionId
		this.#connectionUpgradeIndex = connectionUpgradeIndex
		this.#feedbackAffectedProperties = feedbackAffectedProperties
	}

	convertSection(section: CompanionPresetSection, i: number): UIPresetSection | null {
		try {
			if (!section.definitions || section.definitions.length === 0) return null

			const uiSection: Complete<UIPresetSection> = {
				id: section.id,
				name: section.name || '',
				order: i,
				description: section.description,
				definitions: {},
				keywords: section.keywords,
			}

			const presetGroups = section.definitions.filter((grp) => this.isGroup(grp))
			if (presetGroups.length > 0) {
				const invalidCount = section.definitions.length - presetGroups.length
				if (invalidCount > 0) {
					this.#logger.warn(`Found preset section "${section.name}" containing ${invalidCount} invalid definitions`)
				}

				const convertedGroups = presetGroups.map((grp, i) => this.convertGroup(grp, i)).filter((v) => !!v)
				if (convertedGroups.length === 0) return null

				uiSection.definitions = Object.fromEntries(convertedGroups.map((g) => [g.id, g]))

				return uiSection
			}

			const presetDefinitions = section.definitions.filter((def) => this.isPresetReference(def))
			if (presetDefinitions.length > 0) {
				const invalidCount = section.definitions.length - presetDefinitions.length
				if (invalidCount > 0) {
					this.#logger.warn(`Found preset section "${section.name}" containing ${invalidCount} invalid definitions`)
				}

				const convertedDefinitions = presetDefinitions
					.map((presetRef, i) => this.resolvePreset(presetRef, i))
					.filter((v) => !!v)
				if (convertedDefinitions.length === 0) return null

				// Wrap in a group, for ui simplicity
				uiSection.definitions = {
					default: {
						type: 'simple',
						id: 'default',
						name: '',
						order: 0,
						description: undefined,
						presets: Object.fromEntries(convertedDefinitions.map((d) => [d.id, d])),
						keywords: undefined,
					} satisfies Complete<UIPresetGroup>,
				}

				return uiSection
			}

			this.#logger.warn(
				`Found preset section "${section.name}" containing ${section.definitions.length} invalid definitions`
			)
			return null
		} catch (e) {
			this.#logger.error(
				`An error was encountered while sanitising the ${section?.name} preset section. It has been ignored: ${stringifyError(e, true)}`
			)
			return null
		}
	}

	convertGroup(group: CompanionPresetGroup, i: number): UIPresetGroup | null {
		const groupName = group.name
		const groupType = group.type

		switch (group.type) {
			case 'simple': {
				const uiGroup: Complete<UIPresetGroupSimple> = {
					type: 'simple',
					id: group.id,
					name: group.name,
					order: i,
					description: group.description,
					presets: {},
					keywords: group.keywords,
				}

				const resolvedDefinitions = group.presets
					.map((presetRef, i) => this.resolvePreset(presetRef, i))
					.filter((v) => !!v)
				if (resolvedDefinitions.length === 0) return null

				uiGroup.presets = Object.fromEntries(resolvedDefinitions.map((d) => [d.id, d]))

				return uiGroup
			}
			case 'template': {
				const uiDefinition = this.resolvePreset(group.presetId, 0)
				if (!uiDefinition || group.templateValues.length === 0) return null

				return {
					type: 'template',
					id: group.id,
					name: group.name,
					order: i,
					description: group.description,
					keywords: group.keywords,

					definition: uiDefinition,
					templateVariableName: group.templateVariableName,
					templateValues: group.templateValues.map((templateValue) => ({
						label: templateValue.name ?? null,
						value: structuredClone(templateValue.value),
					})),
					commonVariableValues: structuredClone(group.commonVariableValues) || null,
				} satisfies Complete<UIPresetGroupTemplate>
			}
			default:
				assertNever(group)
				this.#logger.warn(`Unknown preset group "${groupName}" type: ${groupType}`)
				return null
		}
	}

	resolvePreset(presetRef: CompanionPresetReference, i: number): UIPresetDefinition | null {
		const definition = this.presetDefinitions[presetRef]
		if (!definition) {
			// Track it is missing
			this.missingPresetIds.add(presetRef)
			return null
		}

		// Track the reference
		this.referencedPresetIds.add(presetRef)

		return {
			id: presetRef,
			order: i,
			label: definition.name,
			keywords: definition.keywords,
		} satisfies Complete<UIPresetDefinition>
	}

	convertPreset(presetId: string, preset: CompanionPresetDefinition): boolean {
		const definition = ConvertPresetDefinition(
			this.#logger,
			this.#connectionId,
			this.#connectionUpgradeIndex,
			presetId,
			preset,
			this.#feedbackAffectedProperties
		)
		if (!definition) return false

		this.presetDefinitions[definition.id] = definition

		return true
	}

	isGroup(obj: { type: string } | CompanionPresetReference): obj is CompanionPresetGroup {
		if (typeof obj === 'string') return false

		const objGroup = obj as CompanionPresetGroup
		switch (objGroup.type) {
			case 'simple':
			case 'template':
				return true
			default:
				assertNever(objGroup)
				return false
		}
	}
	isPresetReference(obj: CompanionPresetGroup<any> | CompanionPresetReference): obj is CompanionPresetReference {
		return typeof obj === 'string'
	}
}

function ConvertPresetDefinition(
	logger: ModuleLogger,
	connectionId: string,
	connectionUpgradeIndex: number | undefined,
	presetId: string,
	rawPreset: CompanionPresetDefinition,
	feedbackAffectedProperties: ReadonlyMap<string, string[] | undefined> | null
): PresetDefinition | null {
	try {
		const presetType = rawPreset.type
		const presetName = rawPreset.name

		// Deterministic ids keep the content checksum stable across re-conversion. One generator per preset,
		// so a change to one preset cannot renumber (and so appear to change) another.
		const generateId = createStableIdGenerator(presetId)

		// `internal:*` entries are allowed: the host has validated and version-gated them for new-api modules
		const entryCtx: PresetEntryConversionContext = {
			logger,
			connectionId,
			connectionUpgradeIndex,
			allowInternalEntities: true,
			generateId,
		}

		switch (rawPreset.type) {
			case 'simple': {
				const parsedStyle = ConvertLegacyStyleToElements(
					ConvertPresetStyleToDrawStyle(rawPreset.style),
					convertPresetFeedbacksToEntities(rawPreset.feedbacks, entryCtx),
					rawPreset.previewStyle,
					feedbackAffectedProperties,
					generateId,
					undefined
				)

				const { steps, hasRotaryActions } = ConvertStepsForPreset(entryCtx, rawPreset.steps)
				const localVariables = ConvertLocalVariablesForPreset(
					logger,
					rawPreset.localVariables,
					connectionId,
					connectionUpgradeIndex,
					generateId
				)

				const presetDefinition: PresetDefinition = {
					id: presetId,
					name: rawPreset.name,
					type: 'button',
					model: {
						type: 'button-layered',
						options: {
							rotaryActions: hasRotaryActions,
							stepProgression: (rawPreset.options?.stepAutoProgress ?? true) ? 'auto' : 'manual',
							stepExpression: '',
							canModifyStyleInApis: false,
							notes: rawPreset.notes || '',
						},

						feedbacks: parsedStyle.feedbacks,
						style: {
							layers: parsedStyle.layers,
						},

						steps,
						localVariables: localVariables.entities,
					},
					presetExtraFeedbacks: parsedStyle.previewStyleFeedbacks,
					keywords: structuredClone(rawPreset.keywords),
					localVariableInputs: localVariables.inputs,
				}

				return presetDefinition
			}
			case 'layered': {
				const { steps, hasRotaryActions } = ConvertStepsForPreset(entryCtx, rawPreset.steps)
				const layers = ConvertLayerPresetElements(
					logger,
					connectionId,
					rawPreset.canvas,
					rawPreset.elements,
					generateId
				)
				const feedbacks = ConvertLayeredPresetFeedbacksToEntities(rawPreset.feedbacks, entryCtx)
				const localVariables = ConvertLocalVariablesForPreset(
					logger,
					rawPreset.localVariables,
					connectionId,
					connectionUpgradeIndex,
					generateId
				)

				const presetDefinition: PresetDefinition = {
					id: presetId,
					name: rawPreset.name,
					type: 'button',
					model: {
						type: 'button-layered',
						options: {
							rotaryActions: hasRotaryActions,
							stepProgression: (rawPreset.options?.stepAutoProgress ?? true) ? 'auto' : 'manual',
							stepExpression: '',
							canModifyStyleInApis: false,
							notes: rawPreset.notes || '',
						},

						style: { layers },
						feedbacks,

						steps,
						localVariables: localVariables.entities,
					},
					presetExtraFeedbacks: [], // No preview style for layered presets
					keywords: structuredClone(rawPreset.keywords),
					localVariableInputs: localVariables.inputs,
				}

				return presetDefinition
			}
			default:
				assertNever(rawPreset)
				logger.warn(`Received invalid preset "${presetName}"(${presetId}) with unsupported type "${presetType}"`)
				return null
		}
	} catch (e) {
		logger.warn(`Received invalid preset "${rawPreset.name}"(${presetId}): ${stringifyError(e)}`)
		return null
	}
}

function ConvertStepsForPreset(
	ctx: PresetEntryConversionContext,
	rawSteps: CompanionButtonStepActions[] | undefined
): { steps: NormalButtonSteps; hasRotaryActions: boolean } {
	const steps: NormalButtonSteps = {}
	let hasRotaryActions = false

	if (rawSteps) {
		for (let i = 0; i < rawSteps.length; i++) {
			const actionSets = createEmptyActionSets()
			const newStep: NormalButtonSteps[0] = {
				action_sets: actionSets,
				options: structuredClone(DefaultStepOptions),
			}
			steps[i] = newStep

			const rawStep = rawSteps[i]
			if (!rawStep) continue

			if (rawStep.name) newStep.options.name = rawStep.name

			for (const [setId, set] of Object.entries(rawStep)) {
				if (setId === 'name') continue

				const setIdSafe = validateActionSetId(setId as any)
				if (setIdSafe === undefined) {
					ctx.logger.warn(`Invalid set id: ${setId}`)
					continue
				}

				if (setIdSafe === 'rotate_left' || setIdSafe === 'rotate_right') {
					// If there are rotary actions, then enable the option
					hasRotaryActions = true
				}

				const setActions: SomePresetActionEntry[] = Array.isArray(set) ? set : set.actions

				if (setActions) {
					const actionSet = { ...createEmptyActionSet(setIdSafe), actions: convertPresetActionEntries(setActions, ctx) }
					if (actionSet.type === 'duration') actionSet.runWhileHeld = !!set.options?.runWhileHeld

					setActionSet(actionSets, setIdSafe, actionSet)
				}
			}
		}
	}

	// Ensure that there is at least one step
	if (Object.keys(steps).length === 0) {
		steps[0] = {
			action_sets: createEmptyActionSets(),
			options: structuredClone(DefaultStepOptions),
		}
	}

	return { steps, hasRotaryActions }
}

function ConvertLocalVariablesForPreset(
	logger: ModuleLogger,
	rawLocalVariables: CompanionPresetLocalVariable[] | undefined,
	connectionId: string,
	connectionUpgradeIndex: number | undefined,
	generateId: IdGenerator
): { entities: SomeEntityModel[]; inputs: Record<string, PresetLocalVariableInputField> } {
	const entities: SomeEntityModel[] = []
	const inputs: Record<string, PresetLocalVariableInputField> = {}
	if (!rawLocalVariables) return { entities, inputs }

	for (const localVariable of rawLocalVariables) {
		const localVariableType = localVariable.variableType
		switch (localVariable.variableType) {
			case 'feedback':
				entities.push({
					type: EntityModelType.Feedback,
					id: generateId(),
					connectionId: connectionId,
					definitionId: localVariable.feedbackId,
					options: structuredClone(optionsObjectToExpressionOptions(localVariable.options ?? {}, true)),
					isInverted: exprVal(false),
					headline: localVariable.headline,
					upgradeIndex: connectionUpgradeIndex,
					variableName: localVariable.variableName,
				})

				break
			case 'simple':
				entities.push({
					id: generateId(),
					type: EntityModelType.Feedback,
					definitionId: 'user_value',
					connectionId: 'internal',
					upgradeIndex: undefined,

					variableName: localVariable.variableName,
					headline: localVariable.headline,

					options: {
						persist_value: exprVal(true), // Set to persisted, to minimise user confusion over the split values
						startup_value: exprVal(localVariable.startupValue),
					},
				})

				if (localVariable.input) {
					const input = translatePresetLocalVariableInputField(
						localVariable.input,
						localVariable.variableName,
						localVariable.startupValue
					)
					if (input) inputs[localVariable.variableName] = input
				}
				break
			case 'expression':
				entities.push({
					id: generateId(),
					type: EntityModelType.Feedback,
					definitionId: 'expression_value',
					connectionId: 'internal',
					upgradeIndex: undefined,

					variableName: localVariable.variableName,
					headline: localVariable.headline,

					options: {
						expression: exprVal(localVariable.expression),
					},
				})
				break
			default:
				assertNever(localVariable)
				logger.warn(`Unknown local variable type: ${localVariableType}`)
				break
		}
	}

	return { entities, inputs }
}
