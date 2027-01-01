import type { JsonValue } from 'type-fest'
import { describe, expect, test } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '../ConnectionId.js'
import {
	CreateBankControlId,
	CreateCustomActionControlId,
	CreateCustomElementControlId,
	CreateCustomFeedbackControlId,
	CreateCustomPresetControlId,
	CreatePageControlId,
	CreatePresetControlId,
	CreateTriggerControlId,
	type CustomActionControlId,
	type CustomElementControlId,
	type CustomFeedbackControlId,
} from '../ControlId.js'
import {
	ActionSetsModelSchema,
	createEmptyActionSet,
	createEmptyActionSets,
	getActionSetsInOrder,
	setActionSet,
	type ActionSetId,
} from '../Model/ActionModel.js'
import {
	ButtonReferenceButtonModelSchema,
	getPresetReferenceEditableVariables,
	LayeredButtonModelSchema,
	PresetReferenceButtonModelSchema,
	SomeButtonModelSchema,
} from '../Model/ButtonModel.js'
import { isControlModelForId, SomeControlModelSchema, zodStoredControlId } from '../Model/Controls.js'
import { CustomActionModelSchema, getCustomActionCallsExcludedFrom } from '../Model/CustomActionModel.js'
import { CustomElementModelSchema, getCustomElementUsesExcludedFrom } from '../Model/CustomElementModel.js'
import { CustomFeedbackModelSchema, getCustomFeedbackCallsExcludedFrom } from '../Model/CustomFeedbackModel.js'
import {
	CustomPresetModelSchema,
	getCustomPresetButtonOptions,
	getCustomPresetOfReference,
} from '../Model/CustomPresetModel.js'
import { EntityModelType } from '../Model/EntityModel.js'
import { EventInstanceSchema } from '../Model/EventModel.js'
import { ExpressionVariableModelSchema } from '../Model/ExpressionVariableModel.js'
import { exprVal } from '../Model/Options.js'
import { PageControlModelSchema } from '../Model/PageControlModel.js'
import { TriggerModelSchema } from '../Model/TriggerModel.js'

const action = { type: 'action', id: 'a1', definitionId: 'send', connectionId: 'conn1', options: {} }
const emptyStep = {
	action_sets: {
		down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
		up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
		rotate_left: undefined,
		rotate_right: undefined,
	},
	options: {},
}

describe('LayeredButtonModelSchema', () => {
	test('a minimal layered button is given every default', () => {
		expect(LayeredButtonModelSchema.parse({ type: 'button-layered' })).toEqual({
			type: 'button-layered',
			feedbacks: [],
			localVariables: [],
			steps: { '0': emptyStep },
			options: {
				stepProgression: 'auto',
				stepExpression: '',
				rotaryActions: false,
				canModifyStyleInApis: false,
				notes: '',
			},
			style: { layers: [] },
		})
	})

	test('an empty set of steps is kept, rather than replaced with a step', () => {
		expect(LayeredButtonModelSchema.parse({ type: 'button-layered', steps: {} }).steps).toEqual({})
	})

	test('a step is given empty action sets and options', () => {
		const button = LayeredButtonModelSchema.parse({ type: 'button-layered', steps: { '0': {}, '1': {} } })

		expect(button.steps).toEqual({ '0': emptyStep, '1': emptyStep })
	})

	test('keeps the options that are set', () => {
		const options = {
			stepProgression: 'expression',
			stepExpression: '$(local:step)',
			rotaryActions: true,
			canModifyStyleInApis: true,
			notes: 'Cue the lights',
		}

		expect(LayeredButtonModelSchema.parse({ type: 'button-layered', options }).options).toEqual(options)
	})

	test('parses the entities of its feedbacks, local variables and steps', () => {
		const button = LayeredButtonModelSchema.parse({
			type: 'button-layered',
			feedbacks: [{ ...action, type: 'feedback', id: 'f1' }],
			localVariables: [{ ...action, type: 'feedback', id: 'v1', variableName: 'count' }],
			steps: { '0': { action_sets: { down: { type: 'press', actions: [action] } } } },
		})

		expect(button.feedbacks[0]).toMatchObject({ type: 'feedback', id: 'f1' })
		expect(button.localVariables[0]).toMatchObject({ variableName: 'count' })
		expect(button.steps['0'].action_sets.down.actions).toEqual([{ ...action, upgradeIndex: undefined }])
	})

	test('parses its style elements', () => {
		const button = LayeredButtonModelSchema.parse({
			type: 'button-layered',
			style: {
				layers: [
					{ type: 'canvas', id: 'canvas' },
					{ type: 'text', id: 't1' },
				],
			},
		})

		expect(button.style.layers.map((layer) => layer.type)).toEqual(['canvas', 'text'])
		expect(button.style.layers[1]).toHaveProperty('fontsize')
	})

	test('rejects an invalid step progression, entity or element', () => {
		const invalid = [
			{ options: { stepProgression: 'sometimes' } },
			{ feedbacks: [{ ...action, id: 5 }] },
			{ style: { layers: [{ type: 'sparkle', id: 'x' }] } },
		]
		for (const fields of invalid) {
			expect(
				LayeredButtonModelSchema.safeParse({ type: 'button-layered', ...fields }).success,
				JSON.stringify(fields)
			).toBe(false)
		}
	})
})

describe('ActionSetsModelSchema', () => {
	const parsedAction = { ...action, upgradeIndex: undefined }

	test('keeps the rotation and hold duration sets, giving each its defaults', () => {
		const sets = ActionSetsModelSchema.parse({
			down: { type: 'press' },
			up: { type: 'release', controlEvents: false, actions: [action] },
			rotate_left: { type: 'rotate', actions: [action] },
			'500': { type: 'duration', runWhileHeld: true, actions: [action] },
			'1000': { type: 'duration' },
		})

		expect(sets).toEqual({
			down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
			up: { type: 'release', executionMode: 'concurrent', controlEvents: false, actions: [parsedAction] },
			rotate_left: { type: 'rotate', executionMode: 'concurrent', actions: [parsedAction] },
			rotate_right: undefined,
			'500': {
				type: 'duration',
				executionMode: 'concurrent',
				runWhileHeld: true,
				controlEvents: true,
				actions: [parsedAction],
			},
			'1000': { type: 'duration', executionMode: 'concurrent', runWhileHeld: false, controlEvents: true, actions: [] },
		})
	})

	test('gives a step without its press and release sets empty ones', () => {
		expect(ActionSetsModelSchema.parse({})).toEqual({
			down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
			up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
			rotate_left: undefined,
			rotate_right: undefined,
		})
	})

	test('rejects an invalid entity in any set', () => {
		expect(
			ActionSetsModelSchema.safeParse({ '500': { type: 'duration', actions: [{ ...action, id: 5 }] } }).success
		).toBe(false)
	})

	test.each([
		['press', { down: { type: 'release' } }],
		['release', { up: { type: 'duration' } }],
		['rotate', { rotate_left: { type: 'press' } }],
		['hold duration', { '500': { type: 'rotate' } }],
	])('rejects a %s set of another type', (_name, sets) => {
		expect(ActionSetsModelSchema.safeParse(sets).success).toBe(false)
	})

	test('rejects a set in the shape of v17, a list of its actions', () => {
		expect(ActionSetsModelSchema.safeParse({ down: [action] }).success).toBe(false)
	})
})

describe('setActionSet', () => {
	test.each<ActionSetId>(['down', 'up', 'rotate_left', 'rotate_right', 500])('puts a set at %s', (setId) => {
		const sets = createEmptyActionSets()
		const set = createEmptyActionSet(setId)

		expect(setActionSet(sets, setId, set)).toBe(true)
		expect(sets[setId]).toBe(set)
	})

	test.each<[ActionSetId, ActionSetId]>([
		['down', 'up'],
		['up', 500],
		['rotate_left', 'down'],
		[500, 'rotate_right'],
	])('does not put a set at %s of the type for %s', (setId, otherId) => {
		const sets = createEmptyActionSets()

		expect(setActionSet(sets, setId, createEmptyActionSet(otherId))).toBe(false)
		expect(sets).toEqual(createEmptyActionSets())
	})
})

describe('getActionSetsInOrder', () => {
	test('orders down, up, the rotations, then held sets by duration', () => {
		const sets = createEmptyActionSets()
		for (const setId of [2000, 'rotate_right', 500.5, 'rotate_left'] as const) {
			setActionSet(sets, setId, createEmptyActionSet(setId))
		}

		expect(getActionSetsInOrder(sets).map(([setId]) => setId)).toEqual([
			'down',
			'up',
			'rotate_left',
			'rotate_right',
			500.5,
			2000,
		])
	})

	test('pairs each id with its set', () => {
		const sets = createEmptyActionSets()

		expect(getActionSetsInOrder(sets)).toEqual([
			['down', sets.down],
			['up', sets.up],
		])
	})
})

describe('PresetReferenceButtonModelSchema', () => {
	const presetRef = { connectionId: 'conn1', moduleId: 'mod', presetId: 'p1' }

	test('keeps its reference, without variable values by default', () => {
		const button = PresetReferenceButtonModelSchema.parse({ type: 'preset-reference', presetRef, checksum: 'abc' })

		expect(button.presetRef).toEqual({ ...presetRef, variableValues: null })
		expect(button.localVariableInputs).toEqual({})
		expect(button.checksum).toBe('abc')
		expect(button.steps).toEqual({ '0': emptyStep })
	})

	test('keeps its variable values', () => {
		const variableValues = { count: 3, name: 'x' }

		expect(
			PresetReferenceButtonModelSchema.parse({ type: 'preset-reference', presetRef: { ...presetRef, variableValues } })
				.presetRef.variableValues
		).toEqual(variableValues)
	})

	test('keeps its local variable inputs', () => {
		const localVariableInputs = {
			count: { type: 'number', id: 'count', label: 'Count', default: 1, min: 0, max: 10 },
		}

		expect(
			PresetReferenceButtonModelSchema.parse({ type: 'preset-reference', presetRef, localVariableInputs })
				.localVariableInputs
		).toEqual(localVariableInputs)
	})

	test('rejects one without its reference', () => {
		expect(PresetReferenceButtonModelSchema.safeParse({ type: 'preset-reference' }).success).toBe(false)
		expect(
			PresetReferenceButtonModelSchema.safeParse({ type: 'preset-reference', presetRef: { connectionId: 'conn1' } })
				.success
		).toBe(false)
	})
})

describe('getPresetReferenceEditableVariables', () => {
	function userValue(variableName: string, startupValue: JsonValue, headline?: string) {
		return {
			type: EntityModelType.Feedback,
			id: `id-${variableName}`,
			connectionId: 'internal',
			definitionId: 'user_value',
			upgradeIndex: undefined,
			variableName,
			headline,
			options: { persist_value: exprVal(true), startup_value: exprVal(startupValue) },
		}
	}
	const channelInput = {
		type: 'dropdown',
		id: 'channel',
		label: 'Channel',
		default: 1,
		choices: [{ id: 1, label: 'One' }],
	} as const

	function makeButton(
		variableValues: Record<string, unknown> | null,
		localVariableInputs: Record<string, unknown>,
		localVariables: unknown[]
	) {
		return PresetReferenceButtonModelSchema.parse({
			type: 'preset-reference',
			presetRef: { connectionId: 'conn1', moduleId: 'mod', presetId: 'p1', variableValues },
			localVariableInputs,
			localVariables,
		})
	}

	test('lists the templated variables and those with an input, in the order of the local variables, labelled by their input, headline or name', () => {
		const button = makeButton({ name: 'templated', level: 4 }, { channel: channelInput }, [
			userValue('channel', 1, 'The channel'),
			userValue('other', 'x'),
			userValue('name', 'startup'),
			userValue('level', 0, 'Level'),
		])

		expect(getPresetReferenceEditableVariables(button)).toEqual([
			{ variableName: 'channel', label: 'Channel', input: channelInput, value: 1 },
			{ variableName: 'name', label: 'name', input: undefined, value: 'templated' },
			{ variableName: 'level', label: 'Level', input: undefined, value: 4 },
		])
	})

	test('shows the templated value of a variable with an input, over its startup value', () => {
		const button = makeButton({ channel: 2 }, { channel: channelInput }, [userValue('channel', 1)])

		expect(getPresetReferenceEditableVariables(button)).toEqual([
			{ variableName: 'channel', label: 'Channel', input: channelInput, value: 2 },
		])
	})

	test('ignores an input without a user value local variable', () => {
		const button = makeButton(null, { channel: channelInput }, [])

		expect(getPresetReferenceEditableVariables(button)).toEqual([])
	})

	test('keeps a templated value without a matching local variable', () => {
		const button = makeButton({ gone: 3 }, {}, [])

		expect(getPresetReferenceEditableVariables(button)).toEqual([
			{ variableName: 'gone', label: 'gone', input: undefined, value: 3 },
		])
	})
})

describe('ButtonReferenceButtonModelSchema', () => {
	test('keeps its location', () => {
		const options = { location: { isExpression: true, value: '$(this:page)/0/0' }, notes: 'Mirror' }

		expect(ButtonReferenceButtonModelSchema.parse({ type: 'button-reference', options })).toEqual({
			type: 'button-reference',
			options,
		})
	})

	test('gives one without its location an empty location', () => {
		expect(ButtonReferenceButtonModelSchema.parse({ type: 'button-reference', options: {} })).toEqual({
			type: 'button-reference',
			options: { location: { value: '', isExpression: false }, notes: '' },
		})
	})

	test('rejects one with an invalid location', () => {
		expect(
			ButtonReferenceButtonModelSchema.safeParse({ type: 'button-reference', options: { location: 5 } }).success
		).toBe(false)
	})
})

describe('SomeButtonModelSchema', () => {
	test.each(['pagenum', 'pageup', 'pagedown'])('a %s button is just its type', (type) => {
		expect(SomeButtonModelSchema.parse({ type, style: {}, steps: {} })).toEqual({ type })
	})

	test('rejects a button of an unknown type', () => {
		expect(SomeButtonModelSchema.safeParse({ type: 'button-sparkle' }).success).toBe(false)
	})

	test('parsing a parsed button changes nothing', () => {
		const once = SomeButtonModelSchema.parse({
			type: 'button-layered',
			steps: {
				'0': {
					action_sets: { down: { type: 'press', actions: [action] }, '500': { type: 'duration', actions: [action] } },
				},
			},
			style: { layers: [{ type: 'canvas', id: 'canvas' }] },
		})

		expect(SomeButtonModelSchema.parse(once)).toEqual(once)
	})
})

describe('TriggerModelSchema', () => {
	test('a minimal trigger is given every default', () => {
		expect(TriggerModelSchema.parse({ type: 'trigger' })).toEqual({
			type: 'trigger',
			options: { name: 'New Trigger', enabled: false, sortOrder: 0, notes: '', executionMode: 'concurrent' },
			actions: [],
			condition: [],
			events: [],
			localVariables: [],
		})
	})

	test('keeps its options, entities and events', () => {
		const trigger = TriggerModelSchema.parse({
			type: 'trigger',
			options: { name: 'Show start', enabled: true, sortOrder: 3, collectionId: 'col', notes: 'n' },
			actions: [action],
			condition: [{ ...action, type: 'feedback', id: 'f1' }],
			events: [{ id: 'e1', type: 'interval', enabled: true, options: { seconds: 5 } }],
		})

		expect(trigger.options).toEqual({
			name: 'Show start',
			enabled: true,
			sortOrder: 3,
			collectionId: 'col',
			notes: 'n',
			executionMode: 'concurrent',
		})
		expect(trigger.actions).toHaveLength(1)
		expect(trigger.condition[0]).toMatchObject({ type: 'feedback', id: 'f1' })
		expect(trigger.events).toEqual([{ id: 'e1', type: 'interval', enabled: true, options: { seconds: 5 } }])
	})

	test('rejects an invalid entity or event', () => {
		expect(TriggerModelSchema.safeParse({ type: 'trigger', actions: [{ ...action, id: 5 }] }).success).toBe(false)
		expect(TriggerModelSchema.safeParse({ type: 'trigger', events: [{ type: 'interval' }] }).success).toBe(false)
	})
})

describe('EventInstanceSchema', () => {
	test('an event saved without being enabled is disabled, with no options', () => {
		expect(EventInstanceSchema.parse({ id: 'e1', type: 'startup' })).toEqual({
			id: 'e1',
			type: 'startup',
			enabled: false,
			options: {},
		})
	})
})

describe('ExpressionVariableModelSchema', () => {
	test('a minimal expression variable is given every default', () => {
		expect(ExpressionVariableModelSchema.parse({ type: 'expression-variable' })).toEqual({
			type: 'expression-variable',
			options: { variableName: '', description: 'An expression variable', sortOrder: 0, notes: '' },
			entity: null,
			localVariables: [],
		})
	})

	test('keeps its entity', () => {
		const variable = ExpressionVariableModelSchema.parse({
			type: 'expression-variable',
			options: { variableName: 'total' },
			entity: { ...action, type: 'feedback' },
		})

		expect(variable.options.variableName).toBe('total')
		expect(variable.entity).toMatchObject({ type: 'feedback', id: 'a1' })
	})
})

describe('CustomActionModelSchema', () => {
	test('a minimal custom action gets the defaults', () => {
		expect(CustomActionModelSchema.parse({ type: 'custom-action' })).toEqual({
			type: 'custom-action',
			options: { name: 'New custom action', description: '', sortOrder: 0, notes: '', executionMode: 'concurrent' },
			inputs: [],
			actions: [],
			localVariables: [],
			outputs: [],
		})
	})

	test('an input must be a valid input field', () => {
		const result = CustomActionModelSchema.safeParse({ type: 'custom-action', inputs: [{ type: 'sparkle', id: 'a' }] })
		expect(result.success).toBe(false)
	})

	test.each([
		['a type for connection config', { type: 'secret-text', id: 'key', label: 'Key' }],
		['an id which is not usable in a variable', { type: 'checkbox', id: 'a b', label: 'A', default: false }],
	])('an input can not have %s', (_name, input) => {
		expect(CustomActionModelSchema.safeParse({ type: 'custom-action', inputs: [input] }).success).toBe(false)
	})

	test.each(['', 'a b', '__proto__'])('an output can not be of a variable named "%s"', (variableName) => {
		expect(
			CustomActionModelSchema.safeParse({ type: 'custom-action', outputs: [{ variableName, label: 'Out' }] }).success
		).toBe(false)
	})
})

describe('getCustomActionCallsExcludedFrom', () => {
	const customActions: [CustomActionControlId, { calledCustomActionIds: string[] }][] = [
		[CreateCustomActionControlId('a'), { calledCustomActionIds: ['b', 'c'] }],
		[CreateCustomActionControlId('b'), { calledCustomActionIds: ['c'] }],
		[CreateCustomActionControlId('c'), { calledCustomActionIds: [] }],
	]

	test('excludes the custom action itself, and any which call it', () => {
		expect(getCustomActionCallsExcludedFrom(CreateCustomActionControlId('c'), customActions)).toEqual(
			new Set(['custom:c', 'custom:a', 'custom:b'])
		)
		expect(getCustomActionCallsExcludedFrom(CreateCustomActionControlId('a'), customActions)).toEqual(
			new Set(['custom:a'])
		)
	})

	test('excludes nothing from a control which is not a custom action', () => {
		expect(getCustomActionCallsExcludedFrom(CreateBankControlId('abc'), customActions)).toEqual(new Set())
	})

	test('excludes nothing when there is no control', () => {
		expect(getCustomActionCallsExcludedFrom(null, customActions)).toEqual(new Set())
	})
})

describe('CustomFeedbackModelSchema', () => {
	test('a minimal custom feedback gets the defaults', () => {
		expect(CustomFeedbackModelSchema.parse({ type: 'custom-feedback' })).toEqual({
			type: 'custom-feedback',
			options: { name: 'New custom feedback', description: '', sortOrder: 0, notes: '' },
			inputs: [],
			feedbacks: [],
			localVariables: [],
		})
	})

	test('an input must be a valid input field', () => {
		const result = CustomFeedbackModelSchema.safeParse({
			type: 'custom-feedback',
			inputs: [{ type: 'sparkle', id: 'a' }],
		})
		expect(result.success).toBe(false)
	})
})

describe('getCustomFeedbackCallsExcludedFrom', () => {
	const customFeedbacks: [CustomFeedbackControlId, { calledCustomFeedbackIds: string[] }][] = [
		[CreateCustomFeedbackControlId('a'), { calledCustomFeedbackIds: ['b', 'c'] }],
		[CreateCustomFeedbackControlId('b'), { calledCustomFeedbackIds: ['c'] }],
		[CreateCustomFeedbackControlId('c'), { calledCustomFeedbackIds: [] }],
	]

	test('excludes the custom feedback itself, and any which use it', () => {
		expect(getCustomFeedbackCallsExcludedFrom(CreateCustomFeedbackControlId('c'), customFeedbacks)).toEqual(
			new Set(['custom:c', 'custom:a', 'custom:b'])
		)
		expect(getCustomFeedbackCallsExcludedFrom(CreateCustomFeedbackControlId('a'), customFeedbacks)).toEqual(
			new Set(['custom:a'])
		)
	})

	test('excludes nothing from a control which is not a custom feedback', () => {
		expect(getCustomFeedbackCallsExcludedFrom(CreateCustomActionControlId('c'), customFeedbacks)).toEqual(new Set())
	})
})

describe('CustomElementModelSchema', () => {
	test('a custom element without anything has the defaults', () => {
		expect(CustomElementModelSchema.parse({ type: 'custom-element' })).toEqual({
			type: 'custom-element',
			options: { name: 'New custom element', description: '', sortOrder: 0, notes: '' },
			inputs: [],
			elements: [],
		})
	})

	test('an input must be a valid input field', () => {
		const result = CustomElementModelSchema.safeParse({
			type: 'custom-element',
			inputs: [{ type: 'sparkle', id: 'a' }],
		})
		expect(result.success).toBe(false)
	})
})

describe('getCustomElementUsesExcludedFrom', () => {
	const customElements: [CustomElementControlId, { usedCustomElementIds: string[] }][] = [
		[CreateCustomElementControlId('a'), { usedCustomElementIds: ['b', 'c'] }],
		[CreateCustomElementControlId('b'), { usedCustomElementIds: ['c'] }],
		[CreateCustomElementControlId('c'), { usedCustomElementIds: [] }],
	]

	test('excludes the custom element itself, and any which use it', () => {
		expect(getCustomElementUsesExcludedFrom(CreateCustomElementControlId('c'), customElements)).toEqual(
			new Set(['custom:c', 'custom:a', 'custom:b'])
		)
		expect(getCustomElementUsesExcludedFrom(CreateCustomElementControlId('a'), customElements)).toEqual(
			new Set(['custom:a'])
		)
	})

	test('excludes nothing from a control which is not a custom element', () => {
		expect(getCustomElementUsesExcludedFrom(CreateBankControlId('c'), customElements)).toEqual(new Set())
	})
})

describe('PageControlModelSchema', () => {
	test('a page control without local variables has none', () => {
		expect(PageControlModelSchema.parse({ type: 'page' })).toEqual({ type: 'page', localVariables: [] })
	})
})

describe('CustomPresetModelSchema', () => {
	test('a minimal custom preset is an empty button with the listing defaults', () => {
		const model = CustomPresetModelSchema.parse({ type: 'custom-preset' })
		expect(model.options).toEqual({
			name: 'New custom preset',
			description: '',
			sortOrder: 0,
			stepProgression: 'auto',
			stepExpression: '',
			rotaryActions: false,
			canModifyStyleInApis: false,
			notes: '',
		})
		expect(model.style).toEqual({ layers: [] })
		expect(model.inputs).toEqual([])
	})
})

describe('getCustomPresetButtonOptions', () => {
	test('the button keeps the options but those which list the preset', () => {
		const model = CustomPresetModelSchema.parse({
			type: 'custom-preset',
			options: { name: 'Mine', description: 'Desc', sortOrder: 4, collectionId: 'col', rotaryActions: true },
		})

		expect(getCustomPresetButtonOptions(model.options)).toEqual({
			stepProgression: 'auto',
			stepExpression: '',
			rotaryActions: true,
			canModifyStyleInApis: false,
			notes: '',
		})
	})
})

describe('getCustomPresetOfReference', () => {
	test('a linked button placed from a custom preset is of that custom preset', () => {
		expect(getCustomPresetOfReference({ connectionId: CUSTOM_CONNECTION_ID, presetId: 'abc' })).toBe(
			CreateCustomPresetControlId('abc')
		)
	})

	test('a linked button placed from the presets of a connection is of no custom preset', () => {
		expect(getCustomPresetOfReference({ connectionId: 'conn1', presetId: 'abc' })).toBeNull()
	})
})

describe('SomeControlModelSchema', () => {
	test.each([
		['button-layered', { type: 'button-layered' }],
		['trigger', { type: 'trigger' }],
		['expression-variable', { type: 'expression-variable' }],
		['custom-action', { type: 'custom-action' }],
		['custom-feedback', { type: 'custom-feedback' }],
		['custom-preset', { type: 'custom-preset' }],
		['page', { type: 'page' }],
		['pageup', { type: 'pageup' }],
	])('parses a %s control', (type, control) => {
		expect(SomeControlModelSchema.parse(control).type).toBe(type)
	})

	test('rejects a control of an unknown type', () => {
		expect(SomeControlModelSchema.safeParse({ type: 'sparkle' }).success).toBe(false)
	})
})

describe('isControlModelForId', () => {
	test.each([
		['button-layered', CreateBankControlId('1'), true],
		['pageup', CreateBankControlId('1'), true],
		['pagenum', CreateBankControlId('1'), true],
		['trigger', CreateTriggerControlId('1'), true],
		['page', CreatePageControlId('1'), true],
		['custom-action', CreateCustomActionControlId('1'), true],
		['trigger', CreateBankControlId('1'), false],
		['custom-action', CreateTriggerControlId('1'), false],
		['button-layered', CreateTriggerControlId('1'), false],
		['expression-variable', CreatePageControlId('1'), false],
	] as const)('a %s control under %s is %s', (type, controlId, expected) => {
		const config = SomeControlModelSchema.parse({ type })
		expect(isControlModelForId(controlId, config)).toBe(expected)
	})
})

describe('zodStoredControlId', () => {
	test('accepts the ids of stored controls', () => {
		expect(zodStoredControlId.safeParse(CreateBankControlId('1')).success).toBe(true)
		expect(zodStoredControlId.safeParse(CreateTriggerControlId('1')).success).toBe(true)
		expect(zodStoredControlId.safeParse(CreatePageControlId('1')).success).toBe(true)
		expect(zodStoredControlId.safeParse(CreateCustomActionControlId('1')).success).toBe(true)
	})

	test('rejects a preset id, which is not a stored control', () => {
		expect(zodStoredControlId.safeParse(CreatePresetControlId('conn', 'preset', 'hash')).success).toBe(false)
	})
})
