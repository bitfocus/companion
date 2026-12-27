import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PresetButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import type { ControlDependencies } from '../../../../lib/Controls/ControlDependencies.js'
import { ControlButtonPreset } from '../../../../lib/Controls/ControlTypes/Button/Preset.js'
import { ReferencedLocationsIndex } from '../../../../lib/Controls/ReferencedLocationsIndex.js'
import { VariableDependencyRegistry } from '../../../../lib/Variables/DependencyRegistry.js'

function makeStorage(overrides: Partial<PresetButtonModel> = {}): PresetButtonModel {
	return {
		type: 'preset:button',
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
		...overrides,
	}
}

describe('ControlButtonPreset', () => {
	let definitions: EventEmitter & {
		convertPresetToPreviewControlModel: ReturnType<typeof vi.fn>
	}
	let deps: ControlDependencies

	beforeEach(() => {
		definitions = Object.assign(new EventEmitter(), {
			convertPresetToPreviewControlModel: vi.fn(() => makeStorage()),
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
			internalModule: { entityUpgrade: vi.fn(() => undefined), visitEntityReferences: vi.fn() } as any,
			instance: {
				definitions,
				processManager: {
					connectionEntityUpdate: vi.fn(async () => undefined),
					connectionEntityDelete: vi.fn(async () => undefined),
					connectionEntityLearnOptions: vi.fn(async () => undefined),
				} as any,
				getInstanceStatus: vi.fn(() => undefined),
			} as any,
			variableValues: {
				createVariablesAndExpressionParser: vi.fn(() => ({ executeExpression: vi.fn() })),
			} as any,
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

	function createControl(checksum?: string) {
		return new ControlButtonPreset(deps, 'conn1', 'p1', 'novars', makeStorage({ checksum }))
	}

	it('regenerates the deterministic preset definition ids for the preview control', () => {
		// The preview loads the definition model directly, so it must clone it into fresh ids
		const feedback = {
			id: 'p1_0',
			type: EntityModelType.Feedback,
			connectionId: 'conn1',
			definitionId: 'fb1',
			options: {},
		} as any
		definitions.convertPresetToPreviewControlModel = vi.fn(() => makeStorage({ feedbacks: [feedback] }))

		const control = new ControlButtonPreset(deps, 'conn1', 'p1', 'novars', makeStorage({ feedbacks: [feedback] }))

		const ids = control.toJSON().feedbacks.map((f) => f.id)
		expect(ids).toHaveLength(1)
		expect(ids[0]).not.toBe('p1_0')
	})

	it('ignores an unchanged preset re-report (no rebuild)', () => {
		// The re-resolved preview model carries the same checksum the preview was built from
		definitions.convertPresetToPreviewControlModel = vi.fn(() => makeStorage({ checksum: 'stable' }))
		const control = createControl('stable')
		expect(control.type).toBe('preset:button')
		const loadSpy = vi.spyOn(control.entities, 'loadStorage')

		definitions.emit('updatePresets', 'conn1')

		expect(loadSpy).not.toHaveBeenCalled()
	})

	it('rebuilds when the preset actually changed', () => {
		definitions.convertPresetToPreviewControlModel = vi.fn(() => makeStorage({ checksum: 'v2' }))
		const control = createControl('v1')
		const loadSpy = vi.spyOn(control.entities, 'loadStorage')

		definitions.emit('updatePresets', 'conn1')

		expect(loadSpy).toHaveBeenCalled()
	})

	it('ignores updates for a different connection', () => {
		const control = createControl()
		const loadSpy = vi.spyOn(control.entities, 'loadStorage')

		definitions.emit('updatePresets', 'other-connection')

		expect(loadSpy).not.toHaveBeenCalled()
	})

	it('keeps the last-known data when the preset is gone', () => {
		definitions.convertPresetToPreviewControlModel = vi.fn(() => null)
		const control = createControl()
		const loadSpy = vi.spyOn(control.entities, 'loadStorage')

		definitions.emit('updatePresets', 'conn1')

		expect(loadSpy).not.toHaveBeenCalled()
	})
})
