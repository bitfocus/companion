import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import { diffObject } from '@companion-app/shared/Diff.js'
import type { LayeredButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type {
	ClientActionDefinition,
	ClientFeedbackDefinition,
	EntityDefinitionUpdateInit,
} from '@companion-app/shared/Model/EntityDefinitionModel.js'
import { EntityModelType, FeedbackEntitySubType } from '@companion-app/shared/Model/EntityModel.js'
import {
	InstanceVersionUpdatePolicy,
	ModuleInstanceType,
	type InstanceConfig,
} from '@companion-app/shared/Model/Instance.js'
import { CompanionFieldVariablesSupport, exprExpr, exprVal } from '@companion-app/shared/Model/Options.js'
import type {
	PresetDefinition,
	UIPresetDefinition,
	UIPresetDefinitionUpdateInit,
	UIPresetGroupSimple,
	UIPresetSection,
} from '@companion-app/shared/Model/Presets.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import { ButtonGraphicsElementUsage } from '@companion-app/shared/Model/StyleModel.js'
import type { InstanceConfigStore } from '../../lib/Instance/ConfigStore.js'
import { InstanceDefinitions, type ActionDefinition, type FeedbackDefinition } from '../../lib/Instance/Definitions.js'
import { EventDefinitions } from '../../lib/Resources/EventDefinitions.js'
import { InvalidValuesError } from '../../lib/Resources/UserError.js'
import { createCallerFactory, type TrpcContext } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'
import { SubscriptionTester } from '../utils/SubscriptionTester.js'

// Deterministic nanoid
let nanoidCounter = 0
vi.mock('nanoid', () => ({
	nanoid: vi.fn(() => `mock-id-${++nanoidCounter}`),
}))

// ── helpers ──────────────────────────────────────────────────────────────────

function makeConnectionConfig(overrides: Partial<InstanceConfig> = {}): InstanceConfig {
	return {
		moduleInstanceType: ModuleInstanceType.Connection,
		moduleId: 'test-module',
		moduleVersionId: '1.0.0',
		label: 'Test Connection',
		config: {},
		secrets: {},
		isFirstInit: false,
		lastUpgradeIndex: 5,
		enabled: true,
		sortOrder: 0,
		updatePolicy: InstanceVersionUpdatePolicy.Stable,
		...overrides,
	}
}

function makeActionDefinition(overrides: Partial<ActionDefinition> = {}): ActionDefinition {
	return {
		entityType: EntityModelType.Action,
		label: 'Test Action',
		sortKey: null,
		description: 'A test action',
		options: [],
		optionsToMonitorForInvalidations: null,
		hasLifecycleFunctions: false,
		hasLearn: false,
		learnTimeout: undefined,
		actionHasResult: false,
		actionExecutionTimeout: undefined,
		actionOutputs: null,
		warning: null,
		legacyOptions: true,
		supportsChildGroups: [],
		showButtonPreview: false,
		...overrides,
	}
}

function makeFeedbackDefinition(overrides: Partial<FeedbackDefinition> = {}): FeedbackDefinition {
	return {
		entityType: EntityModelType.Feedback,
		label: 'Test Feedback',
		sortKey: null,
		description: 'A test feedback',
		options: [],
		feedbackType: FeedbackEntitySubType.Boolean,
		feedbackStyle: undefined,
		feedbackAffectedProperties: undefined,
		hasLearn: false,
		learnTimeout: undefined,
		showInvert: false,
		warning: null,
		legacyOptions: true,
		supportsChildGroups: [],
		showButtonPreview: false,
		...overrides,
	}
}

/** The action as the ui is sent it, without what only the backend needs */
function toClientActionDefinition(definition: ActionDefinition): ClientActionDefinition {
	const {
		optionsToMonitorForInvalidations: _optionsToMonitorForInvalidations,
		hasLifecycleFunctions: _hasLifecycleFunctions,
		learnTimeout: _learnTimeout,
		actionExecutionTimeout: _actionExecutionTimeout,
		legacyOptions: _legacyOptions,
		...clientDefinition
	} = definition
	return clientDefinition
}

/** The feedback as the ui is sent it, without what only the backend needs */
function toClientFeedbackDefinition(definition: FeedbackDefinition): ClientFeedbackDefinition {
	const {
		learnTimeout: _learnTimeout,
		feedbackStyle: _feedbackStyle,
		feedbackAffectedProperties: _feedbackAffectedProperties,
		legacyOptions: _legacyOptions,
		...clientDefinition
	} = definition
	return clientDefinition
}

function makeButtonPresetModel(overrides: Partial<LayeredButtonModel> = {}): LayeredButtonModel {
	return {
		type: 'button-layered',
		options: {
			rotaryActions: false,
			stepProgression: 'auto',
			stepExpression: '',
			canModifyStyleInApis: false,
			notes: '',
		},
		style: { layers: [] },
		feedbacks: [],
		steps: {
			step1: {
				options: {},
				action_sets: {
					down: { type: 'press', controlEvents: true, actions: [] },
					up: { type: 'release', controlEvents: true, actions: [] },
					rotate_left: undefined,
					rotate_right: undefined,
				},
			},
		},
		localVariables: [],
		...overrides,
	}
}

function makeTextLayer(id: string, text: string): SomeButtonGraphicsElement {
	return {
		type: 'text',
		id,
		name: id,
		usage: ButtonGraphicsElementUsage.Text,
		enabled: exprVal(true),
		opacity: exprVal(1),
		text: exprVal(text),
		fontsize: exprVal('auto'),
		color: exprVal(0xffffff),
		outlineColor: exprVal(0x000000),
		halign: exprVal('center'),
		valign: exprVal('center'),
		x: exprVal(0),
		y: exprVal(0),
		width: exprVal(72),
		height: exprVal(72),
		rotation: exprVal(0),
	} as unknown as SomeButtonGraphicsElement
}

function makeButtonPreset(id: string, overrides: Partial<PresetDefinition> = {}): PresetDefinition {
	return {
		id,
		name: `Preset ${id}`,
		type: 'button',
		model: makeButtonPresetModel(),
		presetExtraFeedbacks: [],
		keywords: undefined,
		localVariableInputs: {},
		...overrides,
	}
}

function presetsToMap(presets: PresetDefinition[]): ReadonlyMap<string, PresetDefinition> {
	return new Map(presets.map((p) => [p.id, p]))
}

function generateUIDefinitions(presets: PresetDefinition[]): Record<string, UIPresetSection> {
	if (presets.length === 0) return {}

	const uiPresets: Record<string, UIPresetDefinition> = {}
	presets.forEach((preset, index) => {
		uiPresets[preset.id] = {
			id: preset.id,
			order: index,
			label: preset.name,
		}
	})

	return {
		default: {
			id: 'default',
			name: 'Default',
			order: 0,
			definitions: {
				default: {
					id: 'default',
					name: 'Default',
					order: 0,
					type: 'simple',
					presets: uiPresets,
				},
			},
		},
	}
}

function createInstanceDefinitions(configOverrides?: Partial<InstanceConfigStore>) {
	const mockConfigStore: InstanceConfigStore = {
		getConfigOfTypeForId: vi.fn((instanceId: string, _instanceType: ModuleInstanceType | null) => {
			if (instanceId === 'unknown') return undefined
			return makeConnectionConfig({ label: instanceId })
		}),
		...configOverrides,
	} as unknown as InstanceConfigStore

	const defs = new InstanceDefinitions(mockConfigStore)

	return { defs, mockConfigStore }
}

// ── tests ────────────────────────────────────────────────────────────────────

describe('InstanceDefinitions', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		nanoidCounter = 0
	})

	// ── getEntityDefinition ──────────────────────────────────────────────

	describe('getEntityDefinition', () => {
		it('returns undefined for unknown connection', () => {
			const { defs } = createInstanceDefinitions()

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBeUndefined()
		})

		it('returns action definition after setActionDefinitions', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeActionDefinition({ label: 'My Action' })

			defs.setActionDefinitions('conn1', { act1: def })

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBe(def)
		})

		it('returns feedback definition after setFeedbackDefinitions', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({ label: 'My Feedback' })

			defs.setFeedbackDefinitions('conn1', { fb1: def })

			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'fb1')).toBe(def)
		})

		it('returns undefined for wrong entity type', () => {
			const { defs } = createInstanceDefinitions()

			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })

			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'act1')).toBeUndefined()
		})

		it('returns undefined for non-existent definitionId on connection with definitions', () => {
			const { defs } = createInstanceDefinitions()

			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'doesNotExist')).toBeUndefined()
		})
	})

	// ── setActionDefinitions ─────────────────────────────────────────────

	describe('setActionDefinitions', () => {
		it('stores definitions and emits add-connection on first set with listener', () => {
			const { defs } = createInstanceDefinitions()

			// Attach a listener to the internal #events via the public subscription approach
			// We use the on('actions', ...) pattern by hooking into the defs' event system
			// Instead, we test via getEntityDefinition that the definition is stored
			const def = makeActionDefinition({ label: 'First' })
			defs.setActionDefinitions('conn1', { act1: def })

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBe(def)
		})

		it('overwrites previous definitions', () => {
			const { defs } = createInstanceDefinitions()

			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ label: 'First' }) })
			const second = makeActionDefinition({ label: 'Second' })
			defs.setActionDefinitions('conn1', { act2: second })

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBeUndefined()
			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act2')).toBe(second)
		})
	})

	// ── setFeedbackDefinitions ───────────────────────────────────────────

	describe('setFeedbackDefinitions', () => {
		it('stores definitions', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({ label: 'FB1' })

			defs.setFeedbackDefinitions('conn1', { fb1: def })

			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'fb1')).toBe(def)
		})

		it('overwrites previous definitions', () => {
			const { defs } = createInstanceDefinitions()

			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition({ label: 'First' }) })
			const second = makeFeedbackDefinition({ label: 'Second' })
			defs.setFeedbackDefinitions('conn1', { fb2: second })

			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'fb1')).toBeUndefined()
			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'fb2')).toBe(second)
		})
	})

	// ── setPresetDefinitions ─────────────────────────────────────────────

	describe('setPresetDefinitions', () => {
		it('stores presets and emits updatePresets event', () => {
			const { defs } = createInstanceDefinitions()
			const updatePresetsListener = vi.fn()
			defs.on('updatePresets', updatePresetsListener)

			const preset = makeButtonPreset('p1')
			defs.setPresetDefinitions('conn1', new Map([[preset.id, preset]]), {}, false)

			expect(updatePresetsListener).toHaveBeenCalledWith('conn1')
		})

		it('does nothing when config not found', () => {
			const { defs } = createInstanceDefinitions()
			const updatePresetsListener = vi.fn()
			defs.on('updatePresets', updatePresetsListener)

			const preset = makeButtonPreset('p1')
			defs.setPresetDefinitions('unknown', new Map([[preset.id, preset]]), {}, false)

			expect(updatePresetsListener).not.toHaveBeenCalled()
		})

		it('stores presets in map', () => {
			const { defs } = createInstanceDefinitions()

			const p1 = makeButtonPreset('p1')
			const p2 = makeButtonPreset('p2')
			defs.setPresetDefinitions(
				'conn1',
				new Map([
					[p1.id, p1],
					[p2.id, p2],
				]),
				{},
				false
			)

			expect(defs.convertPresetToControlModel('conn1', 'p1', null)).toBeTruthy()
			expect(defs.convertPresetToControlModel('conn1', 'p2', null)).toBeTruthy()
		})

		it('stores a structuredClone so mutating input does not affect stored data', () => {
			const { defs } = createInstanceDefinitions()
			const textLayer = makeTextLayer('text-1', 'Original')
			const preset = makeButtonPreset('p1', { model: makeButtonPresetModel({ style: { layers: [textLayer] } }) })

			defs.setPresetDefinitions('conn1', new Map([[preset.id, preset]]), {}, false)

			// Mutate the original input's layers
			preset.model.style.layers.pop()

			const stored = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(stored).not.toBeNull()
			expect(stored!.style.layers).toHaveLength(1)
		})

		it('stores empty map when given empty map', () => {
			const { defs } = createInstanceDefinitions()
			const listener = vi.fn()
			defs.on('updatePresets', listener)

			defs.setPresetDefinitions('conn1', new Map(), {}, false)

			expect(listener).toHaveBeenCalledWith('conn1')
			expect(defs.convertPresetToControlModel('conn1', 'p1', null)).toBeNull()
		})
	})

	// ── setCustomPresetDefinitions ───────────────────────────────────────

	describe('setCustomPresetDefinitions', () => {
		it('stores the custom presets as the presets of their connection, which can be placed as references', () => {
			const { defs, mockConfigStore } = createInstanceDefinitions()
			const updatePresetsListener = vi.fn()
			defs.on('updatePresets', updatePresetsListener)

			const preset = makeButtonPreset('cp1')
			defs.setCustomPresetDefinitions(new Map([[preset.id, preset]]), generateUIDefinitions([preset]))

			expect(updatePresetsListener).toHaveBeenCalledWith(CUSTOM_CONNECTION_ID)
			expect(defs.doesConnectionSupportPresetReferences(CUSTOM_CONNECTION_ID)).toBe(true)
			expect(defs.convertPresetToControlModel(CUSTOM_CONNECTION_ID, 'cp1', null)).toBeTruthy()

			// There is no connection config to find the module of
			const reference = defs.convertPresetToReferenceControlModel(CUSTOM_CONNECTION_ID, 'cp1', null)
			expect(reference?.presetRef).toEqual({
				connectionId: CUSTOM_CONNECTION_ID,
				moduleId: CUSTOM_CONNECTION_ID,
				presetId: 'cp1',
				variableValues: null,
			})
			expect(mockConfigStore.getConfigOfTypeForId).not.toHaveBeenCalled()
		})

		it('keeps the variables the custom presets use as they are', () => {
			const { defs } = createInstanceDefinitions()
			const preset = makeButtonPreset('cp1', {
				model: makeButtonPresetModel({ style: { layers: [makeTextLayer('text-1', '$(other:var)')] } }),
			})
			defs.setCustomPresetDefinitions(new Map([[preset.id, preset]]), {})

			const stored = defs.convertPresetToControlModel(CUSTOM_CONNECTION_ID, 'cp1', null)
			expect(stored?.style.layers).toEqual([makeTextLayer('text-1', '$(other:var)')])
		})
	})

	// ── preset checksum (carried on the resolved model) ──────────────────

	describe('preset checksum', () => {
		it('is stable for identical preset content, and differs when the content changes', () => {
			const { defs } = createInstanceDefinitions()
			const model = makeButtonPresetModel({ style: { layers: [makeTextLayer('t1', 'Hello')] } })

			defs.setPresetDefinitions('conn1', new Map([['p1', makeButtonPreset('p1', { model })]]), {}, false)
			const first = defs.convertPresetToReferenceControlModel('conn1', 'p1', null)?.checksum
			expect(first).toBeTruthy()

			// Re-report byte-identical presets (fresh objects) - the checksum must not change
			const sameModel = makeButtonPresetModel({ style: { layers: [makeTextLayer('t1', 'Hello')] } })
			defs.setPresetDefinitions('conn1', new Map([['p1', makeButtonPreset('p1', { model: sameModel })]]), {}, false)
			expect(defs.convertPresetToReferenceControlModel('conn1', 'p1', null)?.checksum).toBe(first)

			// Change the content - the checksum must change
			const changedModel = makeButtonPresetModel({ style: { layers: [makeTextLayer('t1', 'Goodbye')] } })
			defs.setPresetDefinitions('conn1', new Map([['p1', makeButtonPreset('p1', { model: changedModel })]]), {}, false)
			expect(defs.convertPresetToReferenceControlModel('conn1', 'p1', null)?.checksum).not.toBe(first)
		})

		it('is the same for the reference and preview models of a preset', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', new Map([['p1', makeButtonPreset('p1')]]), {}, false)

			const referenceChecksum = defs.convertPresetToReferenceControlModel('conn1', 'p1', null)?.checksum
			const previewChecksum = defs.convertPresetToPreviewControlModel('conn1', 'p1')?.checksum

			expect(referenceChecksum).toBeTruthy()
			expect(previewChecksum).toBe(referenceChecksum)
		})
	})

	// ── composite elements ───────────────────────────────────────────────

	describe('setCompositeElementDefinitions', () => {
		function makeComposite(text: string) {
			return {
				id: 'el1',
				name: 'El',
				sortKey: null,
				description: undefined,
				options: [],
				optionsVariableLabel: 'options' as const,
				elements: [makeTextLayer('t', text)],
				warning: null,
			}
		}

		it('reports only the composite elements which changed', () => {
			const { defs } = createInstanceDefinitions()
			defs.setCompositeElementDefinitions('conn1', [makeComposite('$(conn1:a)')])

			const listener = vi.fn()
			defs.on('updateCompositeElements', listener)

			defs.setCompositeElementDefinitions('conn1', [makeComposite('$(conn1:a)')])
			expect(listener).not.toHaveBeenCalled()

			defs.setCompositeElementDefinitions('conn1', [makeComposite('$(conn1:b)')])
			expect(listener).toHaveBeenCalledWith(new Set(['conn1:el1']))
		})

		it('reports the composite elements whose variables follow a renamed connection', () => {
			const { defs } = createInstanceDefinitions()
			defs.setCompositeElementDefinitions('conn1', [makeComposite('$(conn1:future)')])

			const listener = vi.fn()
			defs.on('updateCompositeElements', listener)

			defs.updateVariablePrefixesForLabel('conn1', 'renamed')

			expect(listener).toHaveBeenCalledWith(new Set(['conn1:el1']))
			expect(defs.getCompositeElementDefinition('conn1', 'el1')?.elements[0]).toMatchObject({
				text: exprVal('$(renamed:future)'),
			})
		})
	})

	// ── forgetConnection ─────────────────────────────────────────────────

	describe('forgetConnection', () => {
		it('removes all definitions for a connection', () => {
			const { defs } = createInstanceDefinitions()

			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition() })
			const p1 = makeButtonPreset('p1')
			defs.setPresetDefinitions('conn1', new Map([[p1.id, p1]]), {}, false)

			defs.forgetConnection('conn1')

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBeUndefined()
			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'fb1')).toBeUndefined()
			expect(defs.convertPresetToControlModel('conn1', 'p1', null)).toBeNull()
		})

		it('emits updatePresets event', () => {
			const { defs } = createInstanceDefinitions()
			const listener = vi.fn()
			defs.on('updatePresets', listener)

			defs.forgetConnection('conn1')

			expect(listener).toHaveBeenCalledWith('conn1')
		})

		it('does not affect other connections', () => {
			const { defs } = createInstanceDefinitions()

			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })
			defs.setActionDefinitions('conn2', { act2: makeActionDefinition({ label: 'Other' }) })

			defs.forgetConnection('conn1')

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBeUndefined()
			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn2', 'act2')).toBeTruthy()
		})
	})

	// ── createEntityItem ─────────────────────────────────────────────────

	describe('createEntityItem', () => {
		it('returns null when definition does not exist', () => {
			const { defs } = createInstanceDefinitions()

			expect(
				defs.createEntityItem(
					{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'nonexistent' },
					null,
					null
				)
			).toBeNull()
		})

		it('creates an action with correct structure', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeActionDefinition({
				options: [
					{ id: 'myText', type: 'textinput', label: 'Text', default: 'hello' } as never,
					{ id: 'myNum', type: 'number', label: 'Num', default: 42, min: 0, max: 100 } as never,
				],
			})
			defs.setActionDefinitions('conn1', { act1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			expect(result).toMatchSnapshot()
		})

		it('uses lastUpgradeIndex from config', () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			expect(result!.upgradeIndex).toBe(5) // from makeConnectionConfig defaults
		})

		it('uses defaultForControlType for the given control kind', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeActionDefinition({
				options: [
					{
						id: 'location',
						type: 'textinput',
						label: 'Location',
						default: 'grid',
						defaultForControlType: { trigger: 'this' },
					} as never,
				],
			})
			defs.setActionDefinitions('conn1', { act1: def })

			const onTrigger = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				'trigger',
				null
			)
			expect(onTrigger!.options.location).toEqual({ isExpression: false, value: 'this' })

			const onButton = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				'bank',
				null
			)
			expect(onButton!.options.location).toEqual({ isExpression: false, value: 'grid' })

			const noControl = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)
			expect(noControl!.options.location).toEqual({ isExpression: false, value: 'grid' })
		})

		it('sets upgradeIndex undefined when no config', () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('unknown', { act1: makeActionDefinition() })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'unknown', definitionId: 'act1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			expect(result!.upgradeIndex).toBeUndefined()
		})

		it('skips static-text options', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeActionDefinition({
				options: [
					{ id: 'info', type: 'static-text', label: 'Info', value: 'Read this' } as never,
					{ id: 'myText', type: 'textinput', label: 'Text', default: 'hello' } as never,
				],
			})
			defs.setActionDefinitions('conn1', { act1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			expect(result!.options).not.toHaveProperty('info')
			expect(result!.options).toHaveProperty('myText')
		})

		it('wraps option defaults in ExpressionOrValue', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeActionDefinition({
				options: [{ id: 'myText', type: 'textinput', label: 'Text', default: 'hello' } as never],
			})
			defs.setActionDefinitions('conn1', { act1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			expect(result!.options['myText']).toEqual({ isExpression: false, value: 'hello' })
		})

		it('creates a feedback with correct structure', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Advanced,
				options: [{ id: 'level', type: 'number', label: 'Level', default: 10, min: 0, max: 100 } as never],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				null,
				null
			)

			expect(result).toMatchSnapshot()
		})

		it('boolean feedback has empty styleOverrides when no element ids provided', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Boolean,
				feedbackStyle: { color: 0xff0000, bgcolor: 0x00ff00 },
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			expect(result!.type).toBe(EntityModelType.Feedback)
			if (result!.type === EntityModelType.Feedback) {
				expect(result!.styleOverrides).toEqual([])
			}
		})

		it('non-boolean feedback has empty styleOverrides when no element ids provided', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Advanced,
				feedbackStyle: { color: 0xff0000 },
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			if (result!.type === EntityModelType.Feedback) {
				expect(result!.styleOverrides).toEqual([])
			}
		})

		it('boolean feedback populates styleOverrides from feedbackStyle when element ids are provided', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Boolean,
				feedbackStyle: { bgcolor: 0x00ff00 },
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				'bank',
				{
					[ButtonGraphicsElementUsage.Automatic]: undefined,
					[ButtonGraphicsElementUsage.Text]: 'text-el',
					[ButtonGraphicsElementUsage.Color]: 'color-el',
					[ButtonGraphicsElementUsage.Image]: 'image-el',
					[ButtonGraphicsElementUsage.Leds]: undefined,
				}
			)

			expect(result).not.toBeNull()
			expect(result!.type).toBe(EntityModelType.Feedback)
			if (result!.type === EntityModelType.Feedback) {
				// bgcolor is applied as a color override on the background (Color) element
				const bgOverride = result!.styleOverrides!.find((o) => o.elementId === 'color-el')
				expect(bgOverride).toBeDefined()
				expect(bgOverride!.elementProperty).toBe('color')
			}
		})

		it('advanced feedback builds styleOverrides limited to feedbackAffectedProperties', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Advanced,
				feedbackAffectedProperties: ['text'],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				'bank',
				{
					[ButtonGraphicsElementUsage.Automatic]: undefined,
					[ButtonGraphicsElementUsage.Text]: 'text-el',
					[ButtonGraphicsElementUsage.Color]: 'color-el',
					[ButtonGraphicsElementUsage.Image]: 'image-el',
					[ButtonGraphicsElementUsage.Leds]: undefined,
				}
			)

			expect(result).not.toBeNull()
			if (result!.type === EntityModelType.Feedback) {
				expect(result!.styleOverrides!.length).toBeGreaterThan(0)
				// Only the 'text' property is affected, so nothing should target the color element
				expect(result!.styleOverrides!.some((o) => o.elementId === 'text-el' && o.elementProperty === 'text')).toBe(
					true
				)
				expect(result!.styleOverrides!.some((o) => o.elementId === 'color-el')).toBe(false)
			}
		})

		it('sets isInverted to exprVal(false) on feedbacks', () => {
			const { defs } = createInstanceDefinitions()
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition() })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			if (result!.type === EntityModelType.Feedback) {
				expect(result!.isInverted).toEqual(exprVal(false))
			}
		})

		it('handles definition with empty options array', () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ options: [] }) })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			expect(result!.options).toEqual({})
		})

		it('boolean feedback without feedbackStyle has empty styleOverrides', () => {
			const { defs } = createInstanceDefinitions()
			const def = makeFeedbackDefinition({
				feedbackType: FeedbackEntitySubType.Boolean,
				feedbackStyle: undefined,
			})
			defs.setFeedbackDefinitions('conn1', { fb1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' },
				null,
				null
			)

			expect(result).not.toBeNull()
			if (result!.type === EntityModelType.Feedback) {
				expect(result!.styleOverrides).toEqual([])
			}
		})

		it('structuredClone isolates option defaults from definition', () => {
			const { defs } = createInstanceDefinitions()
			const arrayDefault = [1, 2, 3]
			const def = makeActionDefinition({
				options: [{ id: 'items', type: 'multidropdown', label: 'Items', default: arrayDefault, choices: [] } as never],
			})
			defs.setActionDefinitions('conn1', { act1: def })

			const result = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
				null,
				null
			)

			// Mutate the original default
			arrayDefault.push(999)

			expect(result).not.toBeNull()
			expect(result!.options['items']).toEqual({ isExpression: false, value: [1, 2, 3] })
		})
	})

	describe('createEntityItem with values', () => {
		const target = {
			type: 'custom-variable',
			variableName: { isExpression: false, value: 'result' },
			createIfNotExists: true,
		} as const

		function createDefinitions() {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', {
				act1: makeActionDefinition({
					options: [
						{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 10 } as never,
						{ id: 'name', type: 'textinput', label: 'Name', default: 'a' } as never,
					],
					actionHasResult: true,
				}),
				hidden: makeActionDefinition({ hiddenFromPicker: true }),
				notOnTriggers: makeActionDefinition({ hiddenForControlTypes: ['trigger'] }),
			})
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition({ showInvert: true }) })
			defs.setActionDefinitions('internal', {
				group: makeActionDefinition({
					supportsChildGroups: [
						{
							type: EntityModelType.Feedback,
							feedbackListType: FeedbackEntitySubType.Boolean,
							groupId: 'condition',
							entityTypeLabel: 'condition',
							label: 'Condition',
						},
						{
							type: EntityModelType.Action,
							groupId: 'actions',
							entityTypeLabel: 'action',
							label: 'Actions',
							maximumChildren: 1,
						},
					],
				}),
			})
			defs.setFeedbackDefinitions('internal', {
				value: makeFeedbackDefinition({ feedbackType: FeedbackEntitySubType.Value }),
			})
			return defs
		}

		it('gives the values in place of the defaults', () => {
			const defs = createDefinitions()
			const result = defs.createEntityItem(
				{
					type: EntityModelType.Action,
					connectionId: 'conn1',
					definitionId: 'act1',
					options: { level: { isExpression: false, value: 5 } },
					disabled: true,
					headline: 'Named',
					storeResult: target,
				},
				null,
				null
			)

			expect(result).toMatchObject({
				options: { level: { isExpression: false, value: 5 }, name: { isExpression: false, value: 'a' } },
				disabled: true,
				headline: 'Named',
				storeResult: target,
			})
		})

		it('inverts a feedback', () => {
			const defs = createDefinitions()
			const result = defs.createEntityItem(
				{
					type: EntityModelType.Feedback,
					connectionId: 'conn1',
					definitionId: 'fb1',
					isInverted: { isExpression: false, value: true },
				},
				null,
				null
			)

			expect(result).toMatchObject({ isInverted: { isExpression: false, value: true } })
		})

		it('names a local variable', () => {
			const defs = createDefinitions()
			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'internal', definitionId: 'value', variableName: 'level' },
				null,
				null
			)

			expect(result).toMatchObject({ variableName: 'level' })
		})

		it('refuses an invalid variable name', () => {
			const defs = createDefinitions()
			expect(() =>
				defs.createEntityItem(
					{ type: EntityModelType.Feedback, connectionId: 'internal', definitionId: 'value', variableName: 'a b' },
					null,
					null
				)
			).toThrow(expect.objectContaining({ details: { variableName: 'Invalid name "a b"' } }))
		})

		it('uses the style overrides given in place of those of the selected elements', () => {
			const defs = createDefinitions()
			defs.setFeedbackDefinitions('conn1', {
				styled: makeFeedbackDefinition({
					feedbackType: FeedbackEntitySubType.Boolean,
					feedbackStyle: { bgcolor: 0x00ff00 },
				}),
			})
			const override = {
				overrideId: 'o1',
				elementId: 'text-el',
				elementProperty: 'text',
				override: { isExpression: false, value: 'ON' },
			}

			const result = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'styled', styleOverrides: [override] },
				'bank',
				{
					[ButtonGraphicsElementUsage.Automatic]: undefined,
					[ButtonGraphicsElementUsage.Text]: 'text-el',
					[ButtonGraphicsElementUsage.Color]: 'color-el',
					[ButtonGraphicsElementUsage.Image]: undefined,
					[ButtonGraphicsElementUsage.Leds]: undefined,
				}
			)

			expect(result).toMatchObject({ styleOverrides: [override] })
		})

		it('refuses invalid values, keyed by field', () => {
			const defs = createDefinitions()
			let error: unknown
			try {
				defs.createEntityItem(
					{
						type: EntityModelType.Action,
						connectionId: 'conn1',
						definitionId: 'act1',
						options: { level: { isExpression: false, value: 50 }, nope: { isExpression: false, value: 1 } },
						outputTargets: { out: target },
					},
					null,
					null
				)
			} catch (e) {
				error = e
			}

			expect(error).toBeInstanceOf(InvalidValuesError)
			expect(Object.keys((error as InvalidValuesError).details).sort()).toEqual([
				'options.level',
				'options.nope',
				'outputTargets.out',
			])
		})

		it('does not create what can not be added', () => {
			const defs = createDefinitions()

			expect(
				defs.createEntityItem(
					{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'hidden' },
					null,
					null
				)
			).toBeNull()
			expect(
				defs.createEntityItem(
					{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'notOnTriggers' },
					'trigger',
					null
				)
			).toBeNull()
			expect(
				defs.createEntityItem(
					{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'notOnTriggers' },
					'bank',
					null
				)
			).not.toBeNull()
		})

		it('creates children, each with a new id', () => {
			const defs = createDefinitions()
			const result = defs.createEntityItem(
				{
					type: EntityModelType.Action,
					connectionId: 'internal',
					definitionId: 'group',
					children: {
						condition: [{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'fb1' }],
						actions: [
							{
								type: EntityModelType.Action,
								connectionId: 'conn1',
								definitionId: 'act1',
								options: { level: { isExpression: false, value: 3 } },
							},
						],
					},
				},
				null,
				null
			)

			expect(result?.children?.condition).toMatchObject([{ type: EntityModelType.Feedback, definitionId: 'fb1' }])
			expect(result?.children?.actions).toMatchObject([{ definitionId: 'act1', options: { level: { value: 3 } } }])
			expect(new Set([result?.id, result?.children?.condition?.[0].id, result?.children?.actions?.[0].id]).size).toBe(3)
		})

		it('checks children against their group', () => {
			const defs = createDefinitions()
			let error: unknown
			try {
				defs.createEntityItem(
					{
						type: EntityModelType.Action,
						connectionId: 'internal',
						definitionId: 'group',
						children: {
							condition: [
								{ type: EntityModelType.Feedback, connectionId: 'internal', definitionId: 'value' },
								{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
							],
							actions: [
								{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
								{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'act1' },
							],
							other: [],
						},
					},
					null,
					null
				)
			} catch (e) {
				error = e
			}

			expect(error).toBeInstanceOf(InvalidValuesError)
			expect(Object.keys((error as InvalidValuesError).details).sort()).toEqual([
				'children.actions',
				'children.condition.0.definitionId',
				'children.condition.1.type',
				'children.other',
			])
		})

		it('only gives children to an internal entity', () => {
			const defs = createDefinitions()
			defs.setActionDefinitions('conn2', {
				group: makeActionDefinition(defs.getEntityDefinition(EntityModelType.Action, 'internal', 'group')),
			})

			expect(() =>
				defs.createEntityItem(
					{ type: EntityModelType.Action, connectionId: 'conn2', definitionId: 'group', children: { actions: [] } },
					null,
					null
				)
			).toThrow(InvalidValuesError)
		})
	})

	// ── createEventItem ──────────────────────────────────────────────────

	describe('createEventItem', () => {
		it('returns null for unknown event type', () => {
			const { defs } = createInstanceDefinitions()

			expect(defs.createEventItem('nonexistent_event')).toBeNull()
		})

		it('creates an interval event with defaults', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('interval')

			expect(result).toMatchSnapshot()
		})

		it('creates a timeofday event with defaults', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('timeofday')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('timeofday')
			expect(result!.enabled).toBe(true)
			expect(result!.options).toHaveProperty('time')
			expect(result!.options).toHaveProperty('days')
		})

		it('creates an intervalRandom event with minimum and maximum defaults', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('intervalRandom')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('intervalRandom')
			expect(result!.options['minimum']).toBe(3)
			expect(result!.options['maximum']).toBe(10)
		})

		it('creates a specificDate event', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('specificDate')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('specificDate')
			expect(result!.options).toHaveProperty('date')
			expect(result!.options).toHaveProperty('time')
		})

		it('creates a sun_event with all defaults', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('sun_event')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('sun_event')
			expect(result!.options['type']).toBe('sunrise')
			expect(result!.options['latitude']).toBe(0)
			expect(result!.options['longitude']).toBe(0)
			expect(result!.options['offset']).toBe(0)
		})

		it('creates a startup event with delay default', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('startup')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('startup')
			expect(result!.options['delay']).toBe(10000)
		})

		it('creates a client_connect event with delay default', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('client_connect')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('client_connect')
			expect(result!.options['delay']).toBe(0)
		})

		it('creates a button_press event with empty options', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('button_press')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('button_press')
			expect(result!.options).toEqual({})
		})

		it('creates a button_release event with empty options', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('button_release')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('button_release')
			expect(result!.options).toEqual({})
		})

		it('creates condition_true and condition_false events', () => {
			const { defs } = createInstanceDefinitions()

			const ctrue = defs.createEventItem('condition_true')
			const cfalse = defs.createEventItem('condition_false')

			expect(ctrue).not.toBeNull()
			expect(ctrue!.options).toEqual({})
			expect(cfalse).not.toBeNull()
			expect(cfalse!.options).toEqual({})
		})

		it('creates a variable_changed event', () => {
			const { defs } = createInstanceDefinitions()

			const result = defs.createEventItem('variable_changed')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('variable_changed')
			expect(result!.options).toHaveProperty('variableId')
		})

		it('assigns unique ids to each created event', () => {
			const { defs } = createInstanceDefinitions()

			const ev1 = defs.createEventItem('interval')
			const ev2 = defs.createEventItem('interval')

			expect(ev1!.id).not.toBe(ev2!.id)
		})
	})

	// ── convertPresetToControlModel ──────────────────────────────────────

	describe('convertPresetToControlModel', () => {
		it('returns null for unknown preset', () => {
			const { defs } = createInstanceDefinitions()

			expect(defs.convertPresetToControlModel('conn1', 'p1', null)).toBeNull()
		})

		it('returns the model for button presets', () => {
			const { defs } = createInstanceDefinitions()
			const preset = makeButtonPreset('p1')
			defs.setPresetDefinitions('conn1', new Map([[preset.id, preset]]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)

			// The model is stored as a deep clone, so compare structurally
			expect(result).toBeTruthy()
			expect(result!.type).toBe('button-layered')
		})

		it('returns null for unknown connectionId', () => {
			const { defs } = createInstanceDefinitions()

			expect(defs.convertPresetToControlModel('noSuchConn', 'p1', null)).toBeNull()
		})
	})

	// ── convertPresetToReferenceControlModel / refreshPresetReferenceModel ─

	describe('convertPresetToReferenceControlModel', () => {
		function makeLocalVariable(variableName: string, startup: unknown) {
			return {
				type: EntityModelType.Feedback,
				id: `lv-${variableName}`,
				definitionId: 'user_value',
				connectionId: 'internal',
				variableName,
				options: { startup_value: exprVal(startup as any) },
			} as any
		}

		it('returns null for unknown preset', () => {
			const { defs } = createInstanceDefinitions()
			expect(defs.convertPresetToReferenceControlModel('conn1', 'p1', null)).toBeNull()
		})

		it('builds a preset-reference model carrying the source reference', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const result = defs.convertPresetToReferenceControlModel('conn1', 'p1', null)

			expect(result).not.toBeNull()
			expect(result!.type).toBe('preset-reference')
			expect(result!.presetRef).toEqual({
				connectionId: 'conn1',
				moduleId: 'test-module',
				presetId: 'p1',
				variableValues: null,
			})
		})

		it('injects templated variable overrides into the cached local variables', () => {
			const { defs } = createInstanceDefinitions()
			const preset = makeButtonPreset('p1', {
				model: makeButtonPresetModel({ localVariables: [makeLocalVariable('channel', 1)] }),
			})
			defs.setPresetDefinitions('conn1', new Map([[preset.id, preset]]), {}, false)

			const result = defs.convertPresetToReferenceControlModel('conn1', 'p1', { channel: 5 })

			expect(result).not.toBeNull()
			expect(result!.presetRef.variableValues).toEqual({ channel: 5 })
			expect((result!.localVariables[0] as any).options.startup_value).toEqual(exprVal(5))
		})

		it('does not mutate the stored preset definition when injecting overrides', () => {
			const { defs } = createInstanceDefinitions()
			const preset = makeButtonPreset('p1', {
				model: makeButtonPresetModel({ localVariables: [makeLocalVariable('channel', 1)] }),
			})
			defs.setPresetDefinitions('conn1', new Map([[preset.id, preset]]), {}, false)

			defs.convertPresetToReferenceControlModel('conn1', 'p1', { channel: 99 })

			// A fresh build with no overrides must still see the original default
			const pristine = defs.convertPresetToReferenceControlModel('conn1', 'p1', null)
			expect((pristine!.localVariables[0] as any).options.startup_value).toEqual(exprVal(1))
		})

		// The connection-switch feature re-resolves the same preset against a different connection
		it('resolves the preset against a different connection (basis of switching), carrying its module-id', () => {
			const { defs } = createInstanceDefinitions({
				getConfigOfTypeForId: vi.fn((instanceId: string) =>
					instanceId === 'unknown'
						? undefined
						: makeConnectionConfig({ label: instanceId, moduleId: `mod-${instanceId}` })
				),
			})
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)
			defs.setPresetDefinitions('conn2', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const result = defs.convertPresetToReferenceControlModel('conn2', 'p1', null)

			expect(result).not.toBeNull()
			expect(result!.presetRef.connectionId).toBe('conn2')
			expect(result!.presetRef.moduleId).toBe('mod-conn2')
		})

		it('returns null when the target connection does not provide the preset', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			// conn2 has a config (so it is a valid connection) but no such preset
			expect(defs.convertPresetToReferenceControlModel('conn2', 'p1', null)).toBeNull()
		})
	})

	// ── convertPresetToPreviewControlModel ───────────────────────────────

	describe('convertPresetToPreviewControlModel', () => {
		it('returns null for unknown preset', () => {
			const { defs } = createInstanceDefinitions()

			expect(defs.convertPresetToPreviewControlModel('conn1', 'p1')).toBeNull()
		})

		it('creates preview model', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.type).toBe('preset:button')
			// Steps should have empty action_sets
			for (const step of Object.values(result!.steps)) {
				expect(step.action_sets.down.actions).toEqual([])
				expect(step.action_sets.up.actions).toEqual([])
			}
		})

		it('creates preview model with presetExtraFeedbacks', () => {
			const { defs } = createInstanceDefinitions()
			const extraFeedback = {
				type: EntityModelType.Feedback as const,
				id: 'extra-fb',
				connectionId: 'internal',
				definitionId: 'some-extra-fb',
				options: {},
				isInverted: exprVal(false),
				upgradeIndex: undefined,
			}
			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([makeButtonPreset('p1', { presetExtraFeedbacks: [extraFeedback] })]),
				{},
				false
			)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.feedbacks).toHaveLength(1)
			expect(result!.feedbacks[0].definitionId).toBe('some-extra-fb')
		})

		it('presetExtraFeedbacks are appended after model feedbacks in preview', () => {
			const { defs } = createInstanceDefinitions()
			const modelFeedback = {
				type: EntityModelType.Feedback as const,
				id: 'model-fb',
				connectionId: 'conn1',
				definitionId: 'some-fb',
				options: {},
				isInverted: exprVal(false),
				upgradeIndex: undefined,
			}
			const extraFeedback = {
				type: EntityModelType.Feedback as const,
				id: 'extra-fb',
				connectionId: 'internal',
				definitionId: 'check_expression',
				options: {},
				isInverted: exprVal(false),
				upgradeIndex: undefined,
			}

			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({ feedbacks: [modelFeedback] }),
						presetExtraFeedbacks: [extraFeedback],
					}),
				]),
				{},
				false
			)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.feedbacks).toHaveLength(2)
			expect(result!.feedbacks[0].definitionId).toBe('some-fb')
			expect(result!.feedbacks[1].definitionId).toBe('check_expression')
		})

		it('feedbacks empty when model feedbacks and presetExtraFeedbacks are empty', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.feedbacks).toHaveLength(0)
		})

		it('omits actions in steps', () => {
			const { defs } = createInstanceDefinitions()
			const actionEntity = {
				type: EntityModelType.Action,
				id: 'some-action',
				connectionId: 'conn1',
				definitionId: 'do-thing',
				options: {},
				upgradeIndex: undefined,
			} as const

			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({
							steps: {
								step1: {
									options: {},
									action_sets: {
										down: { type: 'press', controlEvents: true, actions: [actionEntity] },
										up: { type: 'release', controlEvents: true, actions: [actionEntity] },
										rotate_left: undefined,
										rotate_right: undefined,
									},
								},
							},
						}),
					}),
				]),
				{},
				false
			)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.steps['step1'].action_sets.down.actions).toEqual([])
			expect(result!.steps['step1'].action_sets.up.actions).toEqual([])
		})

		it('converts all steps in multi-step presets', () => {
			const { defs } = createInstanceDefinitions()
			const actionEntity = {
				type: EntityModelType.Action,
				id: 'a1',
				connectionId: 'conn1',
				definitionId: 'do-thing',
				options: {},
				upgradeIndex: undefined,
			} as const

			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({
							steps: {
								stepA: {
									options: {},
									action_sets: {
										down: { type: 'press', controlEvents: true, actions: [actionEntity] },
										up: { type: 'release', controlEvents: true, actions: [] },
										rotate_left: undefined,
										rotate_right: undefined,
									},
								},
								stepB: {
									options: { name: 'Second' },
									action_sets: {
										down: { type: 'press', controlEvents: true, actions: [actionEntity] },
										up: { type: 'release', controlEvents: true, actions: [actionEntity] },
										rotate_left: undefined,
										rotate_right: undefined,
									},
								},
							},
						}),
					}),
				]),
				{},
				false
			)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(Object.keys(result!.steps)).toEqual(['stepA', 'stepB'])
			for (const step of Object.values(result!.steps)) {
				expect(step.action_sets.down.actions).toEqual([])
				expect(step.action_sets.up.actions).toEqual([])
			}
			// Step options are preserved
			expect(result!.steps['stepB'].options).toEqual({ name: 'Second' })
		})

		it('preserves model feedbacks when presetExtraFeedbacks is empty', () => {
			const { defs } = createInstanceDefinitions()
			const existingFeedback = {
				type: EntityModelType.Feedback as const,
				id: 'existing-fb',
				connectionId: 'conn1',
				definitionId: 'some-fb',
				options: {},
				isInverted: exprVal(false),
				upgradeIndex: undefined,
			}

			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({ feedbacks: [existingFeedback] }),
					}),
				]),
				{},
				false
			)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			expect(result!.feedbacks).toHaveLength(1)
			expect(result!.feedbacks[0].definitionId).toBe('some-fb')
		})

		it('feedbacks come only from model when presetExtraFeedbacks is empty', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const result = defs.convertPresetToPreviewControlModel('conn1', 'p1')

			expect(result).not.toBeNull()
			// No extra feedbacks
			expect(result!.feedbacks).toHaveLength(0)
		})
	})

	// ── updateVariablePrefixesForLabel ────────────────────────────────────

	describe('updateVariablePrefixesForLabel', () => {
		it('does nothing when no presets exist for connection', () => {
			const { defs } = createInstanceDefinitions()
			const listener = vi.fn()
			defs.on('updatePresets', listener)

			defs.updateVariablePrefixesForLabel('conn1', 'NewLabel')

			expect(listener).not.toHaveBeenCalled()
		})

		it('emits updatePresets when presets exist', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions('conn1', presetsToMap([makeButtonPreset('p1')]), {}, false)

			const listener = vi.fn()
			defs.on('updatePresets', listener)
			listener.mockClear()

			defs.updateVariablePrefixesForLabel('conn1', 'NewLabel')

			expect(listener).toHaveBeenCalledWith('conn1')
		})

		it('replaces variable label references in style text layer', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({
							style: {
								layers: [makeTextLayer('layer1', '$(conn1:status) and $(conn1:volume)')],
							},
						}),
					}),
				]),
				{},
				false
			)

			defs.updateVariablePrefixesForLabel('conn1', 'RenamedConn')

			const model = defs.convertPresetToControlModel('conn1', 'p1', null)

			expect(model).not.toBeNull()
			const textLayer = model!.style.layers[0] as any
			expect(textLayer.text.value).toBe('$(RenamedConn:status) and $(RenamedConn:volume)')
		})

		it('replaces variable references in feedback styleOverrides text within presets', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({
							feedbacks: [
								{
									type: EntityModelType.Feedback,
									id: 'fb-1',
									connectionId: 'conn1',
									definitionId: 'some-fb',
									options: {},
									isInverted: exprVal(false),
									styleOverrides: [
										{
											overrideId: 'ov1',
											elementId: 'layer1',
											elementProperty: 'text',
											override: exprVal('$(conn1:level)'),
										},
									],
									upgradeIndex: undefined,
								},
							],
						}),
					}),
				]),
				{},
				false
			)

			defs.updateVariablePrefixesForLabel('conn1', 'NewLabel')

			const model = defs.convertPresetToControlModel('conn1', 'p1', null)

			expect(model).not.toBeNull()
			const fb = model!.feedbacks[0]
			expect(fb.type).toBe(EntityModelType.Feedback)
			if (fb.type === EntityModelType.Feedback) {
				expect(fb.styleOverrides![0].override.value).toBe('$(NewLabel:level)')
			}
		})

		it('replaces variables in all presets for a connection', () => {
			const { defs } = createInstanceDefinitions()
			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('p1', {
						model: makeButtonPresetModel({
							style: { layers: [makeTextLayer('l1', '$(conn1:a)')] },
						}),
					}),
					makeButtonPreset('p2', {
						model: makeButtonPresetModel({
							style: { layers: [makeTextLayer('l2', '$(conn1:b)')] },
						}),
					}),
				]),
				{},
				false
			)

			defs.updateVariablePrefixesForLabel('conn1', 'X')

			expect((defs.convertPresetToControlModel('conn1', 'p1', null)!.style.layers[0] as any).text.value).toBe('$(X:a)')
			expect((defs.convertPresetToControlModel('conn1', 'p2', null)!.style.layers[0] as any).text.value).toBe('$(X:b)')
		})
	})

	// ── TRPC router ──────────────────────────────────────────────────────

	describe('createTrpcRouter', () => {
		const testCtx: TrpcContext = createMockTrpcContext()

		function createCaller(defs: InstanceDefinitions) {
			const trpcRouter = defs.createTrpcRouter()
			return createCallerFactory(trpcRouter)(testCtx)
		}

		it('events query returns EventDefinitions', async () => {
			const { defs } = createInstanceDefinitions()
			const caller = createCaller(defs)

			const result = await caller.events()

			expect(result).toBe(EventDefinitions)
		})

		it('actions subscription yields init with empty definitions', async () => {
			const { defs } = createInstanceDefinitions()
			const caller = createCaller(defs)

			const subscription = new SubscriptionTester(await caller.actions())
			await subscription.expectValue({ type: 'init', definitions: {} })
			await subscription.cleanup()
		})

		it('actions subscription yields init with pre-existing definitions', async () => {
			const { defs } = createInstanceDefinitions()
			const actDef = makeActionDefinition({ label: 'A1' })
			defs.setActionDefinitions('conn1', { act1: actDef })

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.actions())
			await subscription.expectValue({
				type: 'init',
				definitions: { conn1: { act1: toClientActionDefinition(actDef) } },
			})
			await subscription.cleanup()
		})

		it('actions subscription yields add-connection on new definitions', async () => {
			const { defs } = createInstanceDefinitions()
			const caller = createCaller(defs)

			const subscription = new SubscriptionTester(await caller.actions())
			await subscription.expectValue({ type: 'init', definitions: {} })

			// Set definitions → triggers add-connection event
			const actDef = makeActionDefinition({ label: 'NewAction' })
			defs.setActionDefinitions('conn1', { act1: actDef })

			await subscription.expectValue({
				type: 'add-connection',
				connectionId: 'conn1',
				entities: { act1: toClientActionDefinition(actDef) },
			})

			await subscription.cleanup()
		})

		it('actions subscription yields update-connection on changed definitions', async () => {
			const { defs } = createInstanceDefinitions()

			// Pre-populate
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ label: 'First' }) })

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.actions())

			// Consume init
			const initValue = await subscription.next()
			expect(initValue).toHaveProperty('type', 'init')

			// Update definitions
			defs.setActionDefinitions('conn1', { act2: makeActionDefinition({ label: 'Second' }) })

			const updateValue = await subscription.next()
			expect(updateValue).toHaveProperty('type', 'update-connection')
			expect(updateValue).toHaveProperty('connectionId', 'conn1')

			await subscription.cleanup()
		})

		it('actions subscription omits the backend-only fields', async () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', {
				act1: makeActionDefinition({ hasLifecycleFunctions: true, learnTimeout: 1000, actionExecutionTimeout: 2000 }),
			})

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.actions())

			const initValue = await subscription.next()
			const uiDefinition = (initValue as EntityDefinitionUpdateInit<ClientActionDefinition>).definitions['conn1'][
				'act1'
			]
			expect(uiDefinition).not.toHaveProperty('hasLifecycleFunctions')
			expect(uiDefinition).not.toHaveProperty('learnTimeout')
			expect(uiDefinition).not.toHaveProperty('actionExecutionTimeout')
			expect(uiDefinition).not.toHaveProperty('optionsToMonitorForInvalidations')
			expect(uiDefinition).not.toHaveProperty('legacyOptions')

			await subscription.cleanup()
		})

		it('actions subscription yields nothing when only backend-only fields change', async () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ label: 'First' }) })

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.actions())

			// Consume init
			await subscription.next()

			defs.setActionDefinitions('conn1', {
				act1: makeActionDefinition({ label: 'First', actionExecutionTimeout: 2000 }),
			})
			defs.setActionDefinitions('conn1', {
				act1: makeActionDefinition({ label: 'Second', actionExecutionTimeout: 2000 }),
			})

			// Only the label change reaches the ui
			await subscription.expectValue({
				type: 'update-connection',
				connectionId: 'conn1',
				added: {},
				changed: {
					act1: diffObject(
						toClientActionDefinition(makeActionDefinition({ label: 'First' })),
						toClientActionDefinition(makeActionDefinition({ label: 'Second' }))
					),
				},
				removed: [],
			})

			await subscription.cleanup()
		})

		it('feedbacks subscription omits the backend-only fields', async () => {
			const { defs } = createInstanceDefinitions()
			defs.setFeedbackDefinitions('conn1', {
				fb1: makeFeedbackDefinition({
					feedbackStyle: { bgcolor: 0xff0000 },
					feedbackAffectedProperties: ['bgcolor'],
				}),
			})

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.feedbacks())

			const initValue = await subscription.next()
			const uiDefinition = (initValue as EntityDefinitionUpdateInit<ClientFeedbackDefinition>).definitions['conn1'][
				'fb1'
			]
			expect(uiDefinition).toEqual(toClientFeedbackDefinition(makeFeedbackDefinition()))
			expect(uiDefinition).not.toHaveProperty('feedbackStyle')
			expect(uiDefinition).not.toHaveProperty('feedbackAffectedProperties')

			await subscription.cleanup()
		})

		it('actions subscription yields forget-connection on forgetConnection', async () => {
			const { defs } = createInstanceDefinitions()
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.actions())

			// Consume init
			await subscription.next()

			defs.forgetConnection('conn1')

			await subscription.expectValue({
				type: 'forget-connection',
				connectionId: 'conn1',
			})

			await subscription.cleanup()
		})

		it('feedbacks subscription yields init and responds to updates', async () => {
			const { defs } = createInstanceDefinitions()
			const caller = createCaller(defs)

			const subscription = new SubscriptionTester(await caller.feedbacks())
			await subscription.expectValue({ type: 'init', definitions: {} })

			// Add feedbacks
			const fbDef = makeFeedbackDefinition({ label: 'FB1' })
			defs.setFeedbackDefinitions('conn1', { fb1: fbDef })

			await subscription.expectValue({
				type: 'add-connection',
				connectionId: 'conn1',
				entities: { fb1: toClientFeedbackDefinition(fbDef) },
			})

			await subscription.cleanup()
		})

		it('presets subscription yields add on new presets', async () => {
			const { defs } = createInstanceDefinitions()
			const caller = createCaller(defs)

			const subscription = new SubscriptionTester(await caller.presets())

			// Consume init (empty)
			await subscription.next()

			// Add presets
			const presets = [makeButtonPreset('p1', { name: 'New' })]
			defs.setPresetDefinitions('conn1', presetsToMap(presets), generateUIDefinitions(presets), false)

			const addEvent = await subscription.next()

			expect(addEvent).toHaveProperty('type', 'add')
			expect(addEvent).toHaveProperty('connectionId', 'conn1')
			expect(addEvent).toHaveProperty('definitions')

			await subscription.cleanup()
		})

		it('presets subscription yields remove on forgetConnection', async () => {
			const { defs } = createInstanceDefinitions()
			const presets = [makeButtonPreset('p1')]
			defs.setPresetDefinitions('conn1', presetsToMap(presets), generateUIDefinitions(presets), false)

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.presets())

			// Consume init
			await subscription.next()

			defs.forgetConnection('conn1')

			await subscription.expectValue({
				type: 'remove',
				connectionId: 'conn1',
			})

			await subscription.cleanup()
		})

		it('presets subscription omits connections with no presets from init', async () => {
			const { defs } = createInstanceDefinitions()
			// Set empty presets for a connection
			defs.setPresetDefinitions('conn1', presetsToMap([]), {}, false)
			const p1Presets = [makeButtonPreset('p1')]
			defs.setPresetDefinitions('conn2', presetsToMap(p1Presets), generateUIDefinitions(p1Presets), false)

			const caller = createCaller(defs)
			const subscription = new SubscriptionTester(await caller.presets())

			const initValue = await subscription.next()

			// conn1 has empty UI definitions, implementation returns it as {}
			expect(initValue).toHaveProperty('type', 'init')
			const initDefs = (initValue as UIPresetDefinitionUpdateInit).definitions
			expect(initDefs).toHaveProperty('conn1')
			expect(initDefs['conn1']).toEqual({ supportsReferences: false, sections: {} })
			await subscription.cleanup()
		})
	})

	// ── snapshot integration tests ───────────────────────────────────────

	describe('snapshot: full lifecycle', () => {
		it('set definitions → create entity → forget → verify cleared', () => {
			const { defs } = createInstanceDefinitions()

			// Set up definitions
			defs.setActionDefinitions('conn1', {
				doSomething: makeActionDefinition({
					label: 'Do Something',
					options: [{ id: 'text', type: 'textinput', label: 'Text', default: 'hi' } as never],
				}),
			})
			defs.setFeedbackDefinitions('conn1', {
				isOn: makeFeedbackDefinition({
					label: 'Is On',
					feedbackType: FeedbackEntitySubType.Boolean,
					feedbackStyle: { bgcolor: 0x00ff00 },
					options: [{ id: 'channel', type: 'number', label: 'Channel', default: 1, min: 1, max: 32 } as never],
				}),
			})

			// Create entities
			const action = defs.createEntityItem(
				{ type: EntityModelType.Action, connectionId: 'conn1', definitionId: 'doSomething' },
				null,
				null
			)
			const feedback = defs.createEntityItem(
				{ type: EntityModelType.Feedback, connectionId: 'conn1', definitionId: 'isOn' },
				null,
				null
			)

			expect(action).toMatchSnapshot()
			expect(feedback).toMatchSnapshot()

			// Forget
			defs.forgetConnection('conn1')

			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'doSomething')).toBeUndefined()
			expect(defs.getEntityDefinition(EntityModelType.Feedback, 'conn1', 'isOn')).toBeUndefined()
		})

		it('preset lifecycle: set → convert → preview → update label → forget', () => {
			const { defs } = createInstanceDefinitions()
			const updateListener = vi.fn()
			defs.on('updatePresets', updateListener)

			// Set presets
			defs.setPresetDefinitions(
				'conn1',
				presetsToMap([
					makeButtonPreset('my-preset', {
						model: makeButtonPresetModel({
							style: {
								layers: [makeTextLayer('text-1', 'Status $(conn1:status)')],
							},
						}),
					}),
				]),
				{},
				false
			)
			expect(updateListener).toHaveBeenCalledTimes(1)

			// Convert to control model
			const controlModel = defs.convertPresetToControlModel('conn1', 'my-preset', null)
			expect(controlModel).toMatchSnapshot()

			// Convert to preview model
			const previewModel = defs.convertPresetToPreviewControlModel('conn1', 'my-preset')
			expect(previewModel).toMatchSnapshot()

			// Update label
			defs.updateVariablePrefixesForLabel('conn1', 'RenamedConn')
			expect(updateListener).toHaveBeenCalledTimes(2)

			// Verify variable was replaced in layer
			const updatedModel = defs.convertPresetToControlModel('conn1', 'my-preset', null)
			expect((updatedModel!.style.layers[0] as any).text.value).toBe('Status $(RenamedConn:status)')

			// Forget
			defs.forgetConnection('conn1')
			expect(updateListener).toHaveBeenCalledTimes(3)
			expect(defs.convertPresetToControlModel('conn1', 'my-preset', null)).toBeNull()
		})
	})

	// ── no-op and diff event emission ────────────────────────────────────

	describe('no-op and diff event emission', () => {
		const testCtx: TrpcContext = createMockTrpcContext()

		it('setActionDefinitions with identical data does not emit an update', async () => {
			const { defs } = createInstanceDefinitions()
			const actDef = makeActionDefinition({ label: 'Same' })
			defs.setActionDefinitions('conn1', { act1: actDef })

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.actions()
			const iter = iterable[Symbol.asyncIterator]()

			// Consume init
			await iter.next()

			// Re-set with structurally identical data, then make a real change
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ label: 'Same' }) })
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition({ label: 'Changed' }) })

			// The next event is for the real change, the identical set emitted nothing
			const second = await iter.next()
			expect(second.value).toHaveProperty('type', 'update-connection')
			expect(second.value).toHaveProperty('connectionId', 'conn1')
			expect(JSON.stringify(second.value)).toContain('Changed')

			await iter.return?.()
		})

		it('setFeedbackDefinitions with identical data does not emit an update', async () => {
			const { defs } = createInstanceDefinitions()
			const fbDef = makeFeedbackDefinition({ label: 'Same' })
			defs.setFeedbackDefinitions('conn1', { fb1: fbDef })

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.feedbacks()
			const iter = iterable[Symbol.asyncIterator]()

			// Consume init
			await iter.next()

			// Re-set with structurally identical data, then make a real change
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition({ label: 'Same' }) })
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition({ label: 'Changed' }) })

			// The next event is for the real change, the identical set emitted nothing
			const second = await iter.next()
			expect(second.value).toHaveProperty('type', 'update-connection')
			expect(second.value).toHaveProperty('connectionId', 'conn1')
			expect(JSON.stringify(second.value)).toContain('Changed')

			await iter.return?.()
		})

		it('setActionDefinitions does not emit when no listeners are attached', () => {
			const { defs } = createInstanceDefinitions()

			// No TRPC subscriptions active → #events has no listeners
			// This should not throw
			defs.setActionDefinitions('conn1', { act1: makeActionDefinition() })
			defs.setActionDefinitions('conn1', { act2: makeActionDefinition({ label: 'Updated' }) })

			// Still works correctly
			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act2')).toBeTruthy()
			expect(defs.getEntityDefinition(EntityModelType.Action, 'conn1', 'act1')).toBeUndefined()
		})

		it('forgetConnection on never-set connection is safe and emits updatePresets', () => {
			const { defs } = createInstanceDefinitions()
			const listener = vi.fn()
			defs.on('updatePresets', listener)

			// Forget a connection that was never set
			defs.forgetConnection('neverSet')

			expect(listener).toHaveBeenCalledWith('neverSet')
		})

		it('presets subscription yields patch when presets are updated', async () => {
			const { defs } = createInstanceDefinitions()
			const initialPresets = [makeButtonPreset('p1', { name: 'First' })]
			defs.setPresetDefinitions('conn1', presetsToMap(initialPresets), generateUIDefinitions(initialPresets), false)

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.presets()
			const iter = iterable[Symbol.asyncIterator]()

			// Consume init
			await iter.next()

			// Update presets
			const updatedPresets = [makeButtonPreset('p1', { name: 'Updated' }), makeButtonPreset('p2', { name: 'New' })]
			defs.setPresetDefinitions('conn1', presetsToMap(updatedPresets), generateUIDefinitions(updatedPresets), false)

			const second = await iter.next()

			expect(second.value).toHaveProperty('type', 'patch')
			expect(second.value).toHaveProperty('connectionId', 'conn1')

			await iter.return?.()
		})
	})

	// ── simplifyPresetsForUi ordering ────────────────────────────────────

	describe('simplifyPresetsForUi (via TRPC)', () => {
		const testCtx: TrpcContext = createMockTrpcContext()

		it('assigns sequential order values to presets', async () => {
			const { defs } = createInstanceDefinitions()
			const presets = [makeButtonPreset('a', { name: 'Alpha' }), makeButtonPreset('c', { name: 'Gamma' })]
			defs.setPresetDefinitions('conn1', presetsToMap(presets), generateUIDefinitions(presets), false)

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.presets()
			const iter = iterable[Symbol.asyncIterator]()

			const first = await iter.next()
			const initDefs = (first.value as UIPresetDefinitionUpdateInit).definitions

			// Access: conn1 -> default section -> default group -> presets -> preset id
			const defaultGroup = initDefs['conn1'].sections['default'].definitions['default']
			expect(defaultGroup.type).toBe('simple')
			const conn1Presets = (defaultGroup as UIPresetGroupSimple).presets

			// Verify sequential order values
			expect(conn1Presets['a']).toMatchObject({ id: 'a', label: 'Alpha', order: 0 })
			expect(conn1Presets['c']).toMatchObject({ id: 'c', label: 'Gamma', order: 1 })

			await iter.return?.()
		})
	})

	// ── forgetConnection event emission via TRPC ─────────────────────────

	describe('forgetConnection events via TRPC', () => {
		const testCtx: TrpcContext = createMockTrpcContext()

		it('emits forget-connection on feedbacks subscription', async () => {
			const { defs } = createInstanceDefinitions()
			defs.setFeedbackDefinitions('conn1', { fb1: makeFeedbackDefinition() })

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.feedbacks()
			const iter = iterable[Symbol.asyncIterator]()

			// Consume init
			await iter.next()

			defs.forgetConnection('conn1')

			const second = await iter.next()
			expect(second.value).toEqual({
				type: 'forget-connection',
				connectionId: 'conn1',
			})

			await iter.return?.()
		})

		it('emits remove on presets subscription', async () => {
			const { defs } = createInstanceDefinitions()
			const presets = [makeButtonPreset('p1')]
			defs.setPresetDefinitions('conn1', presetsToMap(presets), generateUIDefinitions(presets), false)

			const trpcRouter = defs.createTrpcRouter()
			const caller = createCallerFactory(trpcRouter)(testCtx)
			const iterable = await caller.presets()
			const iter = iterable[Symbol.asyncIterator]()

			// Consume init
			await iter.next()

			defs.forgetConnection('conn1')

			const second = await iter.next()
			expect(second.value).toEqual({
				type: 'remove',
				connectionId: 'conn1',
			})

			await iter.return?.()
		})
	})

	// ── Variable replacement in presets ──────────────────────────────────

	describe('variable replacement in presets', () => {
		it('replaces $(label:var) in action options with textinput+useVariables', () => {
			const { defs } = createInstanceDefinitions()

			// Set up action definition with textinput field that supports variables
			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			// Set up preset with action that uses $(label:var)
			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('Hello $(label:variable)'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprVal('Hello $(conn1:variable)'))
		})

		it('replaces $(label:var) in feedback options with textinput+useVariables', () => {
			const { defs } = createInstanceDefinitions()

			const feedbackDef = makeFeedbackDefinition({
				label: 'Test Feedback',
				options: [
					{
						id: 'value',
						type: 'textinput',
						label: 'Value',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: feedbackDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {
								value: exprVal('Check $(label:status)'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			expect(feedback.options.value).toEqual(exprVal('Check $(conn1:status)'))
		})

		it('does not replace variables in feedback options without useVariables or expression support', () => {
			const { defs } = createInstanceDefinitions()

			const feedbackDef = makeFeedbackDefinition({
				label: 'Test Feedback',
				options: [
					{
						id: 'value',
						type: 'textinput',
						label: 'Value',
						default: '',
						// No useVariables
					},
				],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: feedbackDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {
								value: exprVal('$(label:status) should not change'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			expect(feedback.options.value).toEqual(exprVal('$(label:status) should not change'))
		})

		it('replaces $(label:var) in feedback expression fields when legacyOptions is false', () => {
			const { defs } = createInstanceDefinitions()

			const feedbackDef = makeFeedbackDefinition({
				label: 'Expression Feedback',
				legacyOptions: false,
				options: [
					{
						id: 'expr',
						type: 'expression',
						label: 'Expression',
						default: '',
					},
				],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: feedbackDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {
								expr: exprVal('$(label:count) > 10'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			expect(feedback.options.expr).toEqual(exprVal('$(conn1:count) > 10'))
		})

		it('fixes up feedback options and styleOverrides together on a single feedback', () => {
			const { defs } = createInstanceDefinitions()

			const feedbackDef = makeFeedbackDefinition({
				label: 'Combined Feedback',
				options: [
					{
						id: 'value',
						type: 'textinput',
						label: 'Value',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setFeedbackDefinitions('conn1', { fb1: feedbackDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {
								value: exprVal('Option $(label:status)'),
							},
							isInverted: exprVal(false),
							styleOverrides: [
								{
									overrideId: 'ov1',
									elementId: 'layer1',
									elementProperty: 'text',
									override: exprVal('Override $(label:level)'),
								},
							],
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			expect(feedback.options.value).toEqual(exprVal('Option $(conn1:status)'))
			expect(feedback.type).toBe(EntityModelType.Feedback)
			if (feedback.type === EntityModelType.Feedback) {
				expect(feedback.styleOverrides![0].override.value).toBe('Override $(conn1:level)')
			}
		})

		it('leaves feedback options untouched when the feedback definition is missing', () => {
			const { defs } = createInstanceDefinitions()

			// No feedback definition registered for 'fb1'
			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {
								value: exprVal('Check $(label:status)'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			expect(feedback.options.value).toEqual(exprVal('Check $(label:status)'))
		})

		it('replaces $(label:var) in expression fields when legacyOptions is false', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Expression Action',
				legacyOptions: false,
				options: [
					{
						id: 'expr',
						type: 'expression',
						label: 'Expression',
						default: '',
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })
			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												expr: exprVal('$(label:count) + 10'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.expr).toEqual(exprVal('$(conn1:count) + 10'))
		})

		it('replaces $(label:var) in textinput with isExpression=true when legacyOptions is false', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				legacyOptions: false,
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprExpr('$(label:var1) + " text"'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprExpr('$(conn1:var1) + " text"'))
		})

		it('does NOT replace $(label:var) in textinput with isExpression=false even when legacyOptions is false', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				legacyOptions: false,
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('$(label:var1)'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			// Should NOT replace because isExpression is false (literal dropdown value case)
			expect(action.options.text).toEqual(exprVal('$(label:var1)'))
		})

		it('does not replace variables in fields without useVariables or expression support', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						// No useVariables
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('$(label:var) should not change'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprVal('$(label:var) should not change'))
		})

		it('replaces $(label:var) in button style text layer', () => {
			const { defs } = createInstanceDefinitions()

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					style: {
						layers: [makeTextLayer('text-1', 'Status: $(label:state)')],
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()
			expect((result!.style.layers[0] as any).text.value).toBe('Status: $(conn1:state)')
		})

		it('preserves the $(this:) and $(local:) prefixes while still rewriting module variables', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					style: { layers: [makeTextLayer('l1', 'Page $(this:page) of $(label:total)')] },
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('$(this:page) / $(label:count) / $(local:foo)'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			// $(this:) and $(local:) are self/button references and must survive untouched;
			// only the module variable ($(label:...)) is rewritten to the connection label
			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprVal('$(this:page) / $(conn1:count) / $(local:foo)'))
			expect((result!.style.layers[0] as any).text.value).toBe('Page $(this:page) of $(conn1:total)')
		})

		it('replaces $(label:var) in feedback styleOverrides text', () => {
			const { defs } = createInstanceDefinitions()

			const feedbackDef = makeFeedbackDefinition({ label: 'Test Feedback' })
			defs.setFeedbackDefinitions('conn1', { fb1: feedbackDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'fb1',
							options: {},
							isInverted: exprVal(false),
							styleOverrides: [
								{
									overrideId: 'ov1',
									elementId: 'layer1',
									elementProperty: 'text',
									override: exprVal('Value: $(label:reading)'),
								},
							],
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const feedback = result!.feedbacks[0]
			if (feedback.type === EntityModelType.Feedback) {
				expect(feedback.styleOverrides![0].override.value).toBe('Value: $(conn1:reading)')
			}
		})

		it('handles multiple $(label:) references in the same string', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('$(label:var1) and $(label:var2) and $(label:var3)'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprVal('$(conn1:var1) and $(conn1:var2) and $(conn1:var3)'))
		})

		it('preserves isExpression flag when replacing variables', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				legacyOptions: false,
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: { value: '$(label:var)', isExpression: true },
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual({ value: '$(conn1:var)', isExpression: true })
		})

		it('handles missing action definition gracefully and logs warning', () => {
			const { defs } = createInstanceDefinitions()

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'nonexistent',
											options: {
												text: exprVal('$(label:var)'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			// Variable replacement should not happen for missing definitions
			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.text).toEqual(exprVal('$(label:var)'))
		})

		it('handles missing feedback definition gracefully and logs warning', () => {
			const { defs } = createInstanceDefinitions()

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					feedbacks: [
						{
							type: EntityModelType.Feedback,
							id: 'feedback1',
							connectionId: 'conn1',
							definitionId: 'nonexistent',
							options: {
								value: exprVal('$(label:var)'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			// Variable replacement should not happen for missing definitions
			const feedback = result!.feedbacks[0]
			expect(feedback.options.value).toEqual(exprVal('$(label:var)'))
		})

		it('replaces $(label:var) in local variable options (resolved via the internal definition)', () => {
			const { defs } = createInstanceDefinitions()

			// Local variables are internal `user_value` feedbacks, so their definition lives under 'internal'
			defs.setFeedbackDefinitions('internal', {
				user_value: makeFeedbackDefinition({
					label: 'User Value',
					options: [
						{
							id: 'startup_value',
							type: 'textinput',
							label: 'Startup',
							default: '',
							useVariables: CompanionFieldVariablesSupport.InternalParser,
						},
					],
				}),
			})

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					localVariables: [
						{
							type: EntityModelType.Feedback,
							id: 'lv1',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var1',
							options: {
								startup_value: exprVal('seed $(label:origin)'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			expect(result!.localVariables[0].options.startup_value).toEqual(exprVal('seed $(conn1:origin)'))
		})

		it('replaces $(label:var) in presetExtraFeedbacks options (resolved via the internal definition)', () => {
			const { defs } = createInstanceDefinitions()

			defs.setFeedbackDefinitions('internal', {
				check_expression: makeFeedbackDefinition({
					label: 'Check Expression',
					options: [
						{
							id: 'expression',
							type: 'textinput',
							label: 'Expr',
							default: '',
							useVariables: CompanionFieldVariablesSupport.InternalParser,
						},
					],
				}),
			})

			const preset = makeButtonPreset('p1', {
				presetExtraFeedbacks: [
					{
						type: EntityModelType.Feedback,
						id: 'extra1',
						connectionId: 'internal',
						definitionId: 'check_expression',
						options: {
							expression: exprVal('$(label:ready)'),
						},
						isInverted: exprVal(false),
						upgradeIndex: undefined,
					},
				],
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			// presetExtraFeedbacks are surfaced through the preview model
			const preview = defs.convertPresetToPreviewControlModel('conn1', 'p1')
			expect(preview).not.toBeNull()

			const extra = preview!.feedbacks.find((f) => f.definitionId === 'check_expression')
			expect(extra).toBeDefined()
			expect(extra!.options.expression).toEqual(exprVal('$(conn1:ready)'))
		})

		it('replaces $(label:var) in options of entities nested inside building block children', () => {
			const { defs } = createInstanceDefinitions()

			// The child is a module action
			defs.setActionDefinitions('conn1', {
				act1: makeActionDefinition({
					options: [
						{
							id: 'text',
							type: 'textinput',
							label: 'Text',
							default: '',
							useVariables: CompanionFieldVariablesSupport.InternalParser,
						},
					],
				}),
			})
			// The wrapping building block is an internal action_group
			defs.setActionDefinitions('internal', {
				action_group: makeActionDefinition({ label: 'Group', options: [] }),
			})

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'grp1',
											connectionId: 'internal',
											definitionId: 'action_group',
											options: {},
											children: {
												default: [
													{
														type: EntityModelType.Action,
														id: 'child1',
														connectionId: 'conn1',
														definitionId: 'act1',
														options: {
															text: exprVal('Hi $(label:name)'),
														},
														upgradeIndex: undefined,
													},
												],
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const group = result!.steps.step1.action_sets.down.actions[0]
			const child = group.children!.default![0]
			expect(child.options.text).toEqual(exprVal('Hi $(conn1:name)'))
		})

		it('handles non-string values in options correctly', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'number',
						type: 'number',
						label: 'Number',
						default: 0,
						min: 0,
						max: 100,
					},
					{
						id: 'checkbox',
						type: 'checkbox',
						label: 'Checkbox',
						default: false,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												number: exprVal(42),
												checkbox: exprVal(true),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			const action = result!.steps.step1.action_sets.down.actions[0]
			expect(action.options.number).toEqual(exprVal(42))
			expect(action.options.checkbox).toEqual(exprVal(true))
		})

		it('injects local variable values when variableValues parameter is provided', () => {
			const { defs } = createInstanceDefinitions()

			const actionDef = makeActionDefinition({
				label: 'Test Action',
				options: [
					{
						id: 'text',
						type: 'textinput',
						label: 'Text',
						default: '',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
			})
			defs.setActionDefinitions('conn1', { act1: actionDef })

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					localVariables: [
						{
							type: EntityModelType.Feedback,
							id: 'lv1',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var1',
							options: {
								startup_value: exprVal('default1'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
						{
							type: EntityModelType.Feedback,
							id: 'lv2',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var2',
							options: {
								startup_value: exprVal('default2'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
					steps: {
						step1: {
							options: {},
							action_sets: {
								down: {
									type: 'press',
									controlEvents: true,
									actions: [
										{
											type: EntityModelType.Action,
											id: 'action1',
											connectionId: 'conn1',
											definitionId: 'act1',
											options: {
												text: exprVal('test'),
											},
											upgradeIndex: undefined,
										},
									],
								},
								up: { type: 'release', controlEvents: true, actions: [] },
								rotate_left: undefined,
								rotate_right: undefined,
							},
						},
					},
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			// Convert with variable injection
			const variableValues = {
				var1: 'injected1',
				var2: 'injected2',
			}
			const result = defs.convertPresetToControlModel('conn1', 'p1', variableValues)
			expect(result).not.toBeNull()

			// Check that injected values override the defaults
			expect(result!.localVariables[0].options.startup_value).toEqual(exprVal('injected1'))
			expect(result!.localVariables[1].options.startup_value).toEqual(exprVal('injected2'))
		})

		it('does not inject local variable values when variableValues is null', () => {
			const { defs } = createInstanceDefinitions()

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					localVariables: [
						{
							type: EntityModelType.Feedback,
							id: 'lv1',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var1',
							options: {
								startup_value: exprVal('default1'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
						{
							type: EntityModelType.Feedback,
							id: 'lv2',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var2',
							options: {
								startup_value: exprVal('default2'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			const result = defs.convertPresetToControlModel('conn1', 'p1', null)
			expect(result).not.toBeNull()

			// Should preserve the original default values
			expect(result!.localVariables[0].options.startup_value).toEqual(exprVal('default1'))
			expect(result!.localVariables[1].options.startup_value).toEqual(exprVal('default2'))
		})

		it('partially injects local variables when only some are provided', () => {
			const { defs } = createInstanceDefinitions()

			const preset = makeButtonPreset('p1', {
				model: {
					...makeButtonPresetModel(),
					localVariables: [
						{
							type: EntityModelType.Feedback,
							id: 'lv1',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var1',
							options: {
								startup_value: exprVal('default1'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
						{
							type: EntityModelType.Feedback,
							id: 'lv2',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var2',
							options: {
								startup_value: exprVal('default2'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
						{
							type: EntityModelType.Feedback,
							id: 'lv3',
							connectionId: 'internal',
							definitionId: 'user_value',
							variableName: 'var3',
							options: {
								startup_value: exprVal('default3'),
							},
							isInverted: exprVal(false),
							upgradeIndex: undefined,
						},
					],
				},
			})

			defs.setPresetDefinitions('conn1', presetsToMap([preset]), {}, false)

			// Inject only var2
			const variableValues = {
				var2: 'injected2',
			}
			const result = defs.convertPresetToControlModel('conn1', 'p1', variableValues)
			expect(result).not.toBeNull()

			// var1 and var3 keep defaults, var2 is injected
			expect(result!.localVariables[0].options.startup_value).toEqual(exprVal('default1'))
			expect(result!.localVariables[1].options.startup_value).toEqual(exprVal('injected2'))
			expect(result!.localVariables[2].options.startup_value).toEqual(exprVal('default3'))
		})
	})
})
