import { describe, expect, test } from 'vitest'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { exprVal } from '@companion-app/shared/Model/Options.js'
import type {
	CompanionPresetDefinitions,
	CompanionPresetLocalVariable,
	CompanionPresetLocalVariableInputField,
	ModuleLogger,
} from '@companion-module/host'
import { ConvertPresetDefinitions } from '../../../../lib/Instance/Connection/Thread/Presets.js'

const logger = { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } as unknown as ModuleLogger

function convertLocalVariables(localVariables: CompanionPresetLocalVariable[], type: 'simple' | 'layered' = 'simple') {
	const preset =
		type === 'simple'
			? { type, name: 'Preset', style: { text: '' }, steps: [], feedbacks: [], localVariables }
			: { type, name: 'Preset', canvas: {}, elements: [], steps: [], feedbacks: [], localVariables }

	const { presets } = ConvertPresetDefinitions(
		logger,
		'conn1',
		0,
		[{ id: 'sec', name: 'Section', definitions: ['p1'] }],
		{ p1: preset } as unknown as CompanionPresetDefinitions,
		new Map()
	)
	return presets.p1
}

describe('preset local variables', () => {
	test('converts each type of local variable to its entity', () => {
		const preset = convertLocalVariables([
			{ variableType: 'simple', variableName: 'count', headline: 'Count', startupValue: 5 },
			{ variableType: 'expression', variableName: 'double', expression: '$(local:count) * 2' },
			{ variableType: 'feedback', variableName: 'tap', feedbackId: 'fb-value', options: { a: 1 } },
		])

		expect(preset.model.localVariables).toMatchObject([
			{
				type: EntityModelType.Feedback,
				connectionId: 'internal',
				definitionId: 'user_value',
				variableName: 'count',
				headline: 'Count',
				options: { persist_value: exprVal(true), startup_value: exprVal(5) },
			},
			{
				type: EntityModelType.Feedback,
				connectionId: 'internal',
				definitionId: 'expression_value',
				variableName: 'double',
				options: { expression: exprVal('$(local:count) * 2') },
			},
			{
				type: EntityModelType.Feedback,
				connectionId: 'conn1',
				definitionId: 'fb-value',
				variableName: 'tap',
				options: { a: exprVal(1) },
			},
		])
		expect(preset.localVariableInputs).toEqual({})
	})

	test.each<[string, CompanionPresetLocalVariableInputField, unknown, Record<string, unknown>]>([
		['textinput', { type: 'textinput', label: 'Name', multiline: true }, 'abc', { multiline: true }],
		['checkbox', { type: 'checkbox', label: 'Enabled' }, true, {}],
		['colorpicker', { type: 'colorpicker', label: 'Colour' }, 0xff0000, { returnType: 'number', enableAlpha: false }],
		['number', { type: 'number', label: 'Level', min: 0, max: 10, step: 2 }, 4, { min: 0, max: 10, step: 2 }],
		[
			'dropdown',
			{ type: 'dropdown', label: 'Channel', choices: [{ id: 1, label: 'One' }] },
			1,
			{ choices: [{ id: 1, label: 'One' }] },
		],
		[
			'multidropdown',
			{ type: 'multidropdown', label: 'Channels', choices: [{ id: 1, label: 'One' }], maxSelection: 1 },
			[1],
			{ choices: [{ id: 1, label: 'One' }], maxSelection: 1 },
		],
	])(
		'translates a %s input, named by the variable and defaulting to its startup value',
		(type, input, value, extra) => {
			const preset = convertLocalVariables([
				{ variableType: 'simple', variableName: 'var1', startupValue: value as any, input },
			])

			expect(preset.localVariableInputs).toEqual({
				var1: expect.objectContaining({ ...extra, type, id: 'var1', label: input.label, default: value }),
			})
		}
	)

	test('only the variables with an input are given one', () => {
		const preset = convertLocalVariables([
			{ variableType: 'simple', variableName: 'plain', startupValue: 1 },
			{ variableType: 'simple', variableName: 'flag', startupValue: false, input: { type: 'checkbox', label: 'Flag' } },
		])

		expect(Object.keys(preset.localVariableInputs)).toEqual(['flag'])
	})

	test('a layered preset keeps its inputs too', () => {
		const preset = convertLocalVariables(
			[
				{
					variableType: 'simple',
					variableName: 'flag',
					startupValue: false,
					input: { type: 'checkbox', label: 'Flag' },
				},
			],
			'layered'
		)

		expect(preset.model.localVariables).toHaveLength(1)
		expect(Object.keys(preset.localVariableInputs)).toEqual(['flag'])
	})
})
