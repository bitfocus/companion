import { describe, expect, test, vi } from 'vitest'
import { CustomPresetModelSchema, type CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { exprExpr, exprVal, type AuthorableInputField } from '@companion-app/shared/Model/Options.js'
import { buildCustomPresetButton } from '../../../lib/Controls/CustomPresets/CustomPresetButton.js'

const internalModule = { visitEntityReferences: vi.fn() } as any

const cameraInput: AuthorableInputField = { type: 'number', id: 'camera', label: 'Camera', default: 1, min: 1, max: 8 }

function makePreset(overrides: Partial<CustomPresetModel>): CustomPresetModel {
	return { ...CustomPresetModelSchema.parse({ type: 'custom-preset' }), ...overrides }
}

describe('buildCustomPresetButton', () => {
	test('is a button with the options of the preset, without those which list it', () => {
		const preset = makePreset({})
		preset.options.name = 'Mine'
		preset.options.rotaryActions = true

		const { model } = buildCustomPresetButton(internalModule, preset)

		expect(model.type).toBe('button-layered')
		expect(model.options).toEqual({
			stepProgression: 'auto',
			stepExpression: '',
			rotaryActions: true,
			canModifyStyleInApis: false,
			notes: '',
		})
	})

	test('each input is a local variable, starting with its default, which a linked button can set', () => {
		const { model, localVariableInputs } = buildCustomPresetButton(
			internalModule,
			makePreset({ inputs: [cameraInput] })
		)

		expect(model.localVariables).toEqual([
			{
				type: EntityModelType.Feedback,
				id: 'input-camera',
				connectionId: 'internal',
				definitionId: 'user_value',
				upgradeIndex: undefined,
				variableName: 'camera',
				headline: 'Camera',
				options: { startup_value: exprVal(1), persist_value: exprVal(false) },
			},
		])
		expect(localVariableInputs).toEqual({ camera: cameraInput })
	})

	test('an expression input is worked out on the button, and static text is only a label', () => {
		const { model, localVariableInputs } = buildCustomPresetButton(
			internalModule,
			makePreset({
				inputs: [
					{ type: 'expression', id: 'sum', label: 'Sum', default: '1 + 2' },
					{ type: 'static-text', id: 'note', label: 'Note', value: 'Just a note' },
				],
			})
		)

		expect(model.localVariables).toEqual([
			expect.objectContaining({
				definitionId: 'expression_value',
				variableName: 'sum',
				options: { expression: exprVal('1 + 2') },
			}),
		])
		expect(localVariableInputs).toEqual({})
	})

	test('the references to an input become references to its local variable', () => {
		const preset = makePreset({
			inputs: [cameraInput],
			feedbacks: [
				{
					type: EntityModelType.Feedback,
					id: 'fb',
					connectionId: 'internal',
					definitionId: 'check_expression',
					options: { expression: exprVal('$(custom:selected) == $(options:camera)') },
					upgradeIndex: undefined,
				},
			],
			style: {
				layers: [{ id: 'text0', name: 'Text', type: 'text', text: exprExpr('`CAM ${$(options:camera)}`') } as any],
			},
		})
		preset.options.stepExpression = '$(options:camera) > 4 ? 2 : 1'

		const { model } = buildCustomPresetButton(internalModule, preset)

		expect((model.feedbacks[0].options as any).expression).toEqual(exprVal('$(custom:selected) == $(local:camera)'))
		expect((model.style.layers[0] as any).text).toEqual(exprExpr('`CAM ${$(local:camera)}`'))
		expect(model.options.stepExpression).toBe('$(local:camera) > 4 ? 2 : 1')
		// The preset itself is left as it was
		expect((preset.feedbacks[0].options as any).expression).toEqual(exprVal('$(custom:selected) == $(options:camera)'))
	})

	test('an input can reference another input', () => {
		const { model } = buildCustomPresetButton(
			internalModule,
			makePreset({
				inputs: [{ type: 'expression', id: 'next', label: 'Next', default: '$(options:camera) + 1' }, cameraInput],
			})
		)

		expect(model.localVariables[0]).toMatchObject({
			variableName: 'next',
			options: { expression: exprVal('$(local:camera) + 1') },
		})
	})

	test('static text leaves a local variable of the preset with the same name', () => {
		const { model } = buildCustomPresetButton(
			internalModule,
			makePreset({
				inputs: [{ type: 'static-text', id: 'note', label: 'Note', value: 'Just a note' }],
				localVariables: [
					{
						type: EntityModelType.Feedback,
						id: 'lv-note',
						connectionId: 'internal',
						definitionId: 'user_value',
						variableName: 'note',
						options: { startup_value: exprVal(2) },
						upgradeIndex: undefined,
					},
				],
			})
		)

		expect(model.localVariables.map((entity) => entity.id)).toEqual(['lv-note'])
	})

	test('an input replaces a local variable of the preset with the same name', () => {
		const { model } = buildCustomPresetButton(
			internalModule,
			makePreset({
				inputs: [cameraInput],
				localVariables: [
					{
						type: EntityModelType.Feedback,
						id: 'lv-camera',
						connectionId: 'internal',
						definitionId: 'user_value',
						variableName: 'camera',
						options: { startup_value: exprVal(9) },
						upgradeIndex: undefined,
					},
					{
						type: EntityModelType.Feedback,
						id: 'lv-other',
						connectionId: 'internal',
						definitionId: 'user_value',
						variableName: 'other',
						options: { startup_value: exprVal(2) },
						upgradeIndex: undefined,
					},
				],
			})
		)

		expect(model.localVariables.map((entity) => entity.id)).toEqual(['input-camera', 'lv-other'])
	})
})
