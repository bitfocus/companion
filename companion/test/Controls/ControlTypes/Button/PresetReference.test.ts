import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import type { PresetReferenceButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import { EntityModelType, FeedbackEntitySubType } from '@companion-app/shared/Model/EntityModel.js'
import { exprVal } from '@companion-app/shared/Model/Options.js'
import type { ControlDependencies } from '../../../../lib/Controls/ControlDependencies.js'
import { ControlButtonPresetReference } from '../../../../lib/Controls/ControlTypes/Button/PresetReference.js'
import { ReferencedLocationsIndex } from '../../../../lib/Controls/ReferencedLocationsIndex.js'
import { VariableDependencyRegistry } from '../../../../lib/Variables/DependencyRegistry.js'

/** A feedback as it comes from the preset definition - its id is owned by the definition, not by any control */
function makeDefinitionFeedback(id: string) {
	return {
		id,
		type: EntityModelType.Feedback,
		definitionId: 'fb1',
		connectionId: 'conn1',
		options: {},
	} as any
}

function makeModel(overrides: Partial<PresetReferenceButtonModel> = {}): PresetReferenceButtonModel {
	return {
		type: 'preset-reference',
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
			'0': {
				options: {},
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					rotate_left: undefined,
					rotate_right: undefined,
				},
			},
		},
		localVariables: [],
		presetRef: { connectionId: 'conn1', moduleId: 'mod1', presetId: 'p1', variableValues: { channel: 1 } },
		localVariableInputs: {},
		...overrides,
	}
}

describe('ControlButtonPresetReference', () => {
	let definitions: EventEmitter & {
		convertPresetToReferenceControlModel: ReturnType<typeof vi.fn>
		doesConnectionSupportPresetReferences: ReturnType<typeof vi.fn>
	}
	let deps: ControlDependencies

	beforeEach(() => {
		definitions = Object.assign(new EventEmitter(), {
			convertPresetToReferenceControlModel: vi.fn(),
			doesConnectionSupportPresetReferences: vi.fn(() => true),
			getEntityDefinition: vi.fn(() => undefined),
		}) as any

		const graphics = Object.assign(new EventEmitter(), {
			renderPixelBuffers: vi.fn(),
			getCachedRender: vi.fn(() => undefined),
		})

		deps = {
			surfaces: {} as any,
			pageStore: { getLocationOfControlId: vi.fn(() => null) } as any,
			getPageVariableEntities: () => null,
			triggerEvents: null as any,
			expressionVariableNamesMap: null as any,
			internalModule: {
				entityUpgrade: vi.fn(() => undefined),
				visitEntityReferences: vi.fn(),
				entityUpdate: vi.fn(),
				entityDelete: vi.fn(),
				onVariablesChanged: vi.fn(),
			} as any,
			instance: {
				definitions,
				processManager: {
					connectionEntityUpdate: vi.fn(async () => undefined),
					connectionEntityDelete: vi.fn(async () => undefined),
					connectionEntityLearnOptions: vi.fn(async () => undefined),
				} as any,
				getInstanceStatus: vi.fn(() => undefined),
			} as any,
			variableValues: Object.assign(new EventEmitter(), {
				createVariablesAndExpressionParser: vi.fn(() => ({ executeExpression: vi.fn() })),
			}) as any,
			userconfig: {} as any,
			graphics: graphics as any,
			actionRunner: {} as any,
			dbTable: { set: vi.fn(), delete: vi.fn() } as any,
			events: new EventEmitter() as any,
			changeEvents: new EventEmitter() as any,
			renderClock: { subscribe: vi.fn(() => () => {}) } as any,
			variableDependencies: new VariableDependencyRegistry(),
			linkButtons: null as any,
			referencedLocations: new ReferencedLocationsIndex(),
			customActionInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn() } as any,
			customFeedbackInstances: { entityUpdate: vi.fn(), entityDelete: vi.fn(), evaluateLive: vi.fn() } as any,
			controlsAccessor: {
				getControl: vi.fn(() => undefined),
				pressControl: vi.fn(() => false),
				rotateControl: vi.fn(() => false),
			},
		}
	})

	function createControl(model = makeModel()) {
		return new ControlButtonPresetReference(deps, CreateBankControlId('test01'), model, false)
	}

	describe('import', () => {
		it('constructing an imported control does not subscribe its entities, start does', async () => {
			const processManager = deps.instance.processManager as any
			const control = new ControlButtonPresetReference(
				deps,
				CreateBankControlId('test01'),
				makeModel({ feedbacks: [makeDefinitionFeedback('fb')] }),
				true
			)

			// Nothing is deferred from the constructor any more
			await new Promise((resolve) => setImmediate(resolve))
			expect(processManager.connectionEntityUpdate).not.toHaveBeenCalled()

			control.start(true)
			expect(processManager.connectionEntityUpdate).toHaveBeenCalledTimes(1)
		})
	})

	describe('preset definition ids', () => {
		// A preset definition allocates deterministic ids so its content checksum is stable across re-reports.
		// Those ids must never reach a live control: entity ids are tracked per connection, so two buttons
		// placed from one preset sharing an id would collide.
		const presetFeedback = makeDefinitionFeedback('p1_0')

		it('regenerates entity ids when the reference is placed', () => {
			const control = new ControlButtonPresetReference(
				deps,
				CreateBankControlId('test01'),
				makeModel({ feedbacks: [presetFeedback] }),
				true
			)

			const ids = control.toJSON().feedbacks.map((f) => f.id)
			expect(ids).toHaveLength(1)
			expect(ids[0]).not.toBe('p1_0')
		})

		it('regenerates entity ids on a preset refresh', () => {
			const control = createControl()
			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({ feedbacks: [presetFeedback], checksum: 'v2' })
			)

			definitions.emit('updatePresets', 'conn1')

			const ids = control.toJSON().feedbacks.map((f) => f.id)
			expect(ids).toHaveLength(1)
			expect(ids[0]).not.toBe('p1_0')
		})

		it('keeps stored entity ids when loading from the database', () => {
			const control = new ControlButtonPresetReference(
				deps,
				CreateBankControlId('test01'),
				makeModel({ feedbacks: [presetFeedback] }),
				false
			)

			expect(control.toJSON().feedbacks.map((f) => f.id)).toEqual(['p1_0'])
		})
	})

	it('exposes the reference metadata from storage', () => {
		const control = createControl()
		expect(control.type).toBe('preset-reference')
		expect(control.connectionId).toBe('conn1')
		expect(control.moduleId).toBe('mod1')
		expect(control.presetId).toBe('p1')
		expect(control.supportsConvert).toBe(true)
		expect(control.supportsLayeredStyle).toBe(false)
		expect(control.supportsOptions).toBe(true)
	})

	describe('optionsSetField', () => {
		it('allows editing notes', () => {
			const control = createControl()
			expect(control.optionsSetField({ key: 'notes', value: 'my note' })).toBe(true)
			expect(control.toJSON().options.notes).toBe('my note')
		})

		it('rejects any option other than notes (stays read-only)', () => {
			const control = createControl()
			expect(control.optionsSetField({ key: 'rotaryActions', value: true })).toBe(false)
			expect(control.optionsSetField({ key: 'stepProgression', value: 'manual' })).toBe(false)
		})

		it('preserves user notes across a preset refresh', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeModel())
			const control = createControl()

			control.optionsSetField({ key: 'notes', value: 'keep me' })
			definitions.emit('updatePresets', 'conn1')

			expect(control.toJSON().options.notes).toBe('keep me')
		})
	})

	it('subscribes to preset definition updates', () => {
		createControl()
		expect(definitions.listenerCount('updatePresets')).toBe(1)
	})

	it('exposes a (read-only) drawer that handles composite element changes', () => {
		const control = createControl()
		expect(control.drawing).toBeTruthy()
		// The controls controller dispatches composite changes via control.drawing directly
		expect(() => control.drawing?.onCompositeElementsChanged(new Set(['conn1:el1']))).not.toThrow()
	})

	describe('setTemplateVariableValue', () => {
		it('rejects variables that were not templated', () => {
			const control = createControl()
			expect(control.setTemplateVariableValue('not-templated', 5)).toBe(false)
			expect(definitions.convertPresetToReferenceControlModel).not.toHaveBeenCalled()
		})

		it('updates a templated variable and re-resolves the preset with the merged overrides', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeModel())
			const control = createControl()

			expect(control.setTemplateVariableValue('channel', 5)).toBe(true)
			expect(definitions.convertPresetToReferenceControlModel).toHaveBeenCalledWith('conn1', 'p1', { channel: 5 })
		})

		it('updates a variable the preset gives an input, though it was not templated', () => {
			const localVariableInputs = {
				level: { type: 'number', id: 'level', label: 'Level', default: 0, min: 0, max: 10 },
			} as const
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeModel({ localVariableInputs }))
			const control = createControl(makeModel({ localVariableInputs }))

			expect(control.setTemplateVariableValue('level', 4)).toBe(true)
			expect(definitions.convertPresetToReferenceControlModel).toHaveBeenCalledWith('conn1', 'p1', {
				channel: 1,
				level: 4,
			})
		})

		it('follows the inputs of the refreshed preset', () => {
			const localVariableInputs = {
				level: { type: 'number', id: 'level', label: 'Level', default: 0, min: 0, max: 10 },
			} as const
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeModel({ localVariableInputs }))
			const control = createControl()
			expect(control.toJSON().localVariableInputs).toEqual({})

			definitions.emit('updatePresets', 'conn1')

			expect(control.toJSON().localVariableInputs).toEqual(localVariableInputs)
			expect(control.setTemplateVariableValue('level', 4)).toBe(true)
		})
	})

	describe('setReferencedConnection', () => {
		it('no-ops (returns true) when switching to the same connection', () => {
			const control = createControl()
			expect(control.setReferencedConnection('conn1')).toBe(true)
			expect(definitions.convertPresetToReferenceControlModel).not.toHaveBeenCalled()
		})

		it('switches to another connection and updates the metadata', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({
					presetRef: { connectionId: 'conn2', moduleId: 'mod1', presetId: 'p1', variableValues: { channel: 1 } },
				})
			)
			const control = createControl()

			expect(control.setReferencedConnection('conn2')).toBe(true)
			expect(definitions.convertPresetToReferenceControlModel).toHaveBeenCalledWith('conn2', 'p1', { channel: 1 })
			expect(control.connectionId).toBe('conn2')
		})

		it('returns false when the target connection does not provide the preset', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(null)
			const control = createControl()

			expect(control.setReferencedConnection('conn3')).toBe(false)
			expect(control.connectionId).toBe('conn1')
		})

		it('returns false when the target connection does not support preset references', () => {
			definitions.doesConnectionSupportPresetReferences.mockReturnValue(false)
			const control = createControl()

			expect(control.setReferencedConnection('conn3')).toBe(false)
			expect(definitions.convertPresetToReferenceControlModel).not.toHaveBeenCalled()
			expect(control.connectionId).toBe('conn1')
		})

		it('returns false when the target connection belongs to another module', () => {
			// Another module could reuse the same preset-id for something unrelated
			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({
					presetRef: { connectionId: 'conn3', moduleId: 'mod2', presetId: 'p1', variableValues: null },
				})
			)
			const control = createControl()

			expect(control.setReferencedConnection('conn3')).toBe(false)
			expect(control.connectionId).toBe('conn1')
			expect(control.moduleId).toBe('mod1')
		})
	})

	describe('entity ids', () => {
		it('generates new entity ids when refreshing from the preset definition', () => {
			// The ids in the built model are owned by the preset definition, and are shared with every other
			// reference to the same preset. They must not be adopted as-is
			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({ feedbacks: [makeDefinitionFeedback('definition-owned-id')] })
			)
			const control = createControl(makeModel({ feedbacks: [makeDefinitionFeedback('control-owned-id')] }))

			definitions.emit('updatePresets', 'conn1')

			const feedbacks = control.toJSON().feedbacks
			expect(feedbacks).toHaveLength(1)
			expect(feedbacks[0].id).not.toBe('definition-owned-id')
			expect(feedbacks[0].id).not.toBe('control-owned-id')
		})

		it('keeps the stored entity ids when loading from the db', () => {
			const control = createControl(makeModel({ feedbacks: [makeDefinitionFeedback('stored-id')] }))

			expect(control.toJSON().feedbacks[0].id).toBe('stored-id')
		})
	})

	describe('templated variable values', () => {
		it('tracks the applied overrides reported by the updated model, dropping ones which no longer exist', () => {
			// The module dropped the `channel` template variable and added `page`
			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({
					presetRef: { connectionId: 'conn1', moduleId: 'mod1', presetId: 'p1', variableValues: { page: 2 } },
				})
			)
			const control = createControl()

			definitions.emit('updatePresets', 'conn1')

			expect(control.getTemplateVariableNames()).toEqual(['page'])
			expect(control.toJSON().presetRef.variableValues).toEqual({ page: 2 })
			// The dropped variable is no longer editable
			expect(control.setTemplateVariableValue('channel', 5)).toBe(false)
		})
	})

	describe('convertControl', () => {
		it('produces a plain button-layered model from the cached data', () => {
			const control = createControl()
			const converted = control.convertControl()

			expect(converted.type).toBe('button-layered')
			expect(converted.style).toEqual({ layers: [] })
			expect('presetRef' in converted).toBe(false)
		})

		it('carries the user notes into the converted button', () => {
			const control = createControl()
			control.optionsSetField({ key: 'notes', value: 'remember this' })

			const converted = control.convertControl()
			expect(converted.options.notes).toBe('remember this')
		})
	})

	describe('advanced feedback value across a preset refresh', () => {
		/** An advanced feedback that maps the module's returned imageBuffer onto the dedicated buffer element */
		function makeAdvancedFeedback() {
			return {
				id: 'fb-adv',
				type: EntityModelType.Feedback,
				definitionId: 'adv-fb',
				connectionId: 'conn1',
				options: {},
				isInverted: { isExpression: false, value: false },
				styleOverrides: [
					{
						overrideId: 'ov1',
						elementId: 'imageBuffers',
						elementProperty: 'base64Image',
						override: { isExpression: false, value: 'imageBuffers' },
					},
				],
			} as any
		}
		const makeAdvancedModel = (checksum?: string) => makeModel({ feedbacks: [makeAdvancedFeedback()], checksum })

		/** Simulate the module reporting an advanced feedback result carrying an imageBuffer */
		function reportImageBuffer(control: ControlButtonPresetReference) {
			control.entities.updateFeedbackValues(
				'conn1',
				new Map([
					[
						'fb-adv',
						{ entityId: 'fb-adv', controlId: CreateBankControlId('test01'), value: { imageBuffer: 'QUJD' } as any },
					],
				])
			)
		}

		beforeEach(() => {
			// The pool only treats a feedback as advanced (reading its runtime value) if its definition says so
			;(definitions as any).getEntityDefinition = vi.fn((_type: any, _conn: any, defId: string) =>
				defId === 'adv-fb'
					? { entityType: EntityModelType.Feedback, feedbackType: FeedbackEntitySubType.Advanced }
					: undefined
			)
		})

		it('renders the imageBuffer once the module reports its value', () => {
			const control = createControl(makeAdvancedModel())

			reportImageBuffer(control)

			const overrides = control.entities.getFeedbackStyleOverrides(undefined)
			expect(overrides.get('imageBuffers')?.get('base64Image')).toBeDefined()
		})

		it('ignores an unchanged preset re-report, keeping the cached advanced value (issue #4410)', () => {
			// The re-resolved model carries the same checksum the control was built from (identical preset)
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeAdvancedModel('stable-checksum'))
			const control = createControl(makeAdvancedModel('stable-checksum'))

			reportImageBuffer(control)
			expect(
				control.entities.getFeedbackStyleOverrides(undefined).get('imageBuffers')?.get('base64Image')
			).toBeDefined()

			definitions.emit('updatePresets', 'conn1')

			// The reference was not rebuilt, so the imageBuffer is retained
			expect(
				control.entities.getFeedbackStyleOverrides(undefined).get('imageBuffers')?.get('base64Image')
			).toBeDefined()
		})

		it('rebuilds and re-subscribes when the preset actually changed', () => {
			// The re-resolved model carries a different checksum, i.e. the preset content changed
			definitions.convertPresetToReferenceControlModel.mockReturnValue(makeAdvancedModel('v2'))
			const control = createControl(makeAdvancedModel('v1'))

			reportImageBuffer(control)
			expect(
				control.entities.getFeedbackStyleOverrides(undefined).get('imageBuffers')?.get('base64Image')
			).toBeDefined()

			const processManager = deps.instance.processManager as any
			processManager.connectionEntityUpdate.mockClear()

			definitions.emit('updatePresets', 'conn1')

			// The preset changed, so the reference rebuilt: the imageBuffer is cleared until refetched...
			expect(control.entities.getFeedbackStyleOverrides(undefined).get('imageBuffers')).toBeUndefined()
			// ...and the refreshed feedback was re-subscribed (once) so the module provides it again
			expect(processManager.connectionEntityUpdate).toHaveBeenCalledTimes(1)
		})
	})

	describe('runtime state across a preset refresh', () => {
		/** A button linked to a custom preset, which is rebuilt on every edit of it */
		const customPresetRef = {
			connectionId: CUSTOM_CONNECTION_ID,
			moduleId: CUSTOM_CONNECTION_ID,
			presetId: 'p1',
			variableValues: null,
		}

		function userValue(name: string, startup: number, persist = false) {
			return {
				type: EntityModelType.Feedback,
				id: `lv-${name}`,
				connectionId: 'internal',
				definitionId: 'user_value',
				variableName: name,
				options: { startup_value: exprVal(startup), persist_value: exprVal(persist) },
			} as any
		}

		const twoSteps = {
			'0': makeModel().steps['0'],
			'1': makeModel().steps['0'],
		}

		function countOf(control: ControlButtonPresetReference): unknown {
			return control.entities
				.getLocalVariableEntities()
				.find((entity) => entity.rawLocalVariableName === 'count')
				?.getUserValue()
		}
		function setCount(control: ControlButtonPresetReference, value: number) {
			const entity = control.entities.getLocalVariableEntities().find((e) => e.rawLocalVariableName === 'count')
			if (!entity) throw new Error('no count')
			control.entities.entitySetVariableValue('local-variables', entity.id, value)
		}

		it('keeps the current step and the values of the local variables of a custom preset', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)], presetRef: customPresetRef })
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue({ ...model, checksum: 'changed' })
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(control.entities.currentStepId).toBe('1')
			expect(countOf(control)).toBe(7)
		})

		it('starts a module preset afresh, as its state may no longer fit it', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)] })
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue({ ...model, checksum: 'changed' })
			definitions.emit('updatePresets', 'conn1')

			expect(control.entities.currentStepId).toBe('0')
			expect(countOf(control)).toBe(0)
		})

		it('takes the new startup value of a local variable whose startup value changed', () => {
			const control = createControl(makeModel({ localVariables: [userValue('count', 0)], presetRef: customPresetRef }))
			control.start(false)
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({ localVariables: [userValue('count', 3)], presetRef: customPresetRef, checksum: 'changed' })
			)
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(countOf(control)).toBe(3)
		})

		/** A custom preset with a persisted `count`, as freshly built from the preset each time */
		const persistedCountModel = (startup: number, checksum: string | undefined) =>
			makeModel({ localVariables: [userValue('count', startup, true)], presetRef: customPresetRef, checksum })

		it('keeps a persisted value when the custom preset is edited, though it overwrote the startup value', () => {
			const control = createControl(persistedCountModel(0, undefined))
			control.start(false)
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'changed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)
			expect(countOf(control)).toBe(7)

			// And again, now that the startup value in the preset is known
			setCount(control, 8)
			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'changed again'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)
			expect(countOf(control)).toBe(8)
		})

		it('takes the new startup value of a persisted local variable whose startup value changed', () => {
			const control = createControl(persistedCountModel(0, undefined))
			control.start(false)
			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'changed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(3, 'changed again'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(countOf(control)).toBe(3)
		})

		it('takes the new startup value of a persisted local variable in the first edit after it is placed', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'placed'))
			const control = createControl(persistedCountModel(0, 'placed'))
			control.start(false)
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(3, 'changed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(countOf(control)).toBe(3)
		})

		it('takes the new startup value of a persisted local variable in the first edit after a restart', () => {
			// Restarted with a persisted value of 7, before the custom presets are published
			const control = createControl(persistedCountModel(7, 'placed'))
			control.start(false)

			// Published as the button was built from it
			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'placed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)
			expect(countOf(control)).toBe(7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(3, 'changed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(countOf(control)).toBe(3)
		})

		it('keeps a persisted value in the first edit after it is placed, which leaves its startup value', () => {
			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'placed'))
			const control = createControl(persistedCountModel(0, 'placed'))
			control.start(false)
			setCount(control, 7)

			definitions.convertPresetToReferenceControlModel.mockReturnValue(persistedCountModel(0, 'changed'))
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(countOf(control)).toBe(7)
		})

		it('resetToDefaults starts it afresh from its preset', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)], presetRef: customPresetRef })
			definitions.convertPresetToReferenceControlModel.mockReturnValue(model)
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			control.resetToDefaults()

			expect(control.entities.currentStepId).toBe('0')
			expect(countOf(control)).toBe(0)
		})

		it('resetToDefaults starts it afresh from the last-known data when its preset is gone', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)], presetRef: customPresetRef })
			definitions.convertPresetToReferenceControlModel.mockReturnValue(null)
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			control.resetToDefaults()

			expect(control.entities.currentStepId).toBe('0')
			expect(countOf(control)).toBe(0)
			expect(control.toJSON().presetRef).toEqual(customPresetRef)
		})

		it('starts from the first step when its step is gone', () => {
			const control = createControl(makeModel({ steps: twoSteps, presetRef: customPresetRef }))
			control.start(false)
			control.entities.stepSelectCurrent('1')

			definitions.convertPresetToReferenceControlModel.mockReturnValue(
				makeModel({ presetRef: customPresetRef, checksum: 'changed' })
			)
			definitions.emit('updatePresets', CUSTOM_CONNECTION_ID)

			expect(control.entities.currentStepId).toBe('0')
		})
	})

	it('keeps the last-known data when the source preset disappears', () => {
		// The preset is gone, so it cannot be re-resolved
		definitions.convertPresetToReferenceControlModel.mockReturnValue(null)
		const control = createControl()

		// Fire an update for our connection; the preset is gone (refresh returns null)
		definitions.emit('updatePresets', 'conn1')

		// Still pointed at the original reference - nothing cleared
		expect(control.connectionId).toBe('conn1')
		expect(control.toJSON().presetRef.presetId).toBe('p1')
	})

	describe('resetToDefaults', () => {
		function userValue(name: string, startup: number) {
			return {
				type: EntityModelType.Feedback,
				id: `lv-${name}`,
				connectionId: 'internal',
				definitionId: 'user_value',
				variableName: name,
				options: { startup_value: exprVal(startup), persist_value: exprVal(false) },
			} as any
		}

		const twoSteps = {
			'0': makeModel().steps['0'],
			'1': makeModel().steps['0'],
		}

		function countOf(control: ControlButtonPresetReference): unknown {
			return control.entities
				.getLocalVariableEntities()
				.find((entity) => entity.rawLocalVariableName === 'count')
				?.getUserValue()
		}
		function setCount(control: ControlButtonPresetReference, value: number) {
			const entity = control.entities.getLocalVariableEntities().find((e) => e.rawLocalVariableName === 'count')
			if (!entity) throw new Error('no count')
			control.entities.entitySetVariableValue('local-variables', entity.id, value)
		}

		it('starts it afresh from its preset', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)] })
			definitions.convertPresetToReferenceControlModel.mockReturnValue(model)
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			control.resetToDefaults()

			expect(definitions.convertPresetToReferenceControlModel).toHaveBeenCalledWith('conn1', 'p1', { channel: 1 })
			expect(control.entities.currentStepId).toBe('0')
			expect(countOf(control)).toBe(0)
		})

		it('starts it afresh from the last-known data when its preset is gone', () => {
			const model = makeModel({ steps: twoSteps, localVariables: [userValue('count', 0)] })
			definitions.convertPresetToReferenceControlModel.mockReturnValue(null)
			const control = createControl(model)
			control.start(false)
			control.entities.stepSelectCurrent('1')
			setCount(control, 7)

			control.resetToDefaults()

			expect(control.entities.currentStepId).toBe('0')
			expect(countOf(control)).toBe(0)
			expect(control.toJSON().presetRef).toEqual(model.presetRef)
		})
	})
})
