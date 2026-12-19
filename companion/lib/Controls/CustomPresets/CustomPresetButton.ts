import type { LayeredButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import { getCustomPresetButtonOptions, type CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import {
	EntityModelType,
	type FeedbackEntityModel,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import {
	exprVal,
	toCompanionInputField,
	type AuthorableInputField,
	type PresetLocalVariableInputField,
} from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { InternalController } from '../../Internal/Controller.js'
import { VisitorVariableRenamer } from '../../Resources/Visitors/VariableRenamer.js'

/** The button a custom preset places, and the input fields a linked button can set its inputs with */
export interface CustomPresetButton {
	readonly model: LayeredButtonModel
	/** The input field of each local variable a linked button can set, by variable name */
	readonly localVariableInputs: Record<string, PresetLocalVariableInputField>
}

/**
 * Build the button a custom preset places. Each input becomes a local variable of the button, starting with the
 * default of the input, and the `$(options:<id>)` references to it become `$(local:<id>)`, so that a placed button is
 * a button like any other. A local variable of the custom preset with the same name as an input is replaced by it.
 * @param internalModule The internal module, to visit the references in its entities
 * @param preset The custom preset
 */
export function buildCustomPresetButton(
	internalModule: InternalController,
	preset: CustomPresetModel
): CustomPresetButton {
	const inputVariables: FeedbackEntityModel[] = []
	const localVariableInputs: Record<string, PresetLocalVariableInputField> = {}
	for (const input of preset.inputs) {
		const variable = createInputVariable(input)
		if (!variable) continue
		inputVariables.push(variable)

		const linkedInput = toLinkedButtonInputField(input)
		if (linkedInput) localVariableInputs[input.id] = linkedInput
	}
	// Only an input which holds a value is a local variable, and replaces one with its name
	const inputIds = new Set(inputVariables.map((variable) => variable.variableName))

	const model: LayeredButtonModel = structuredClone({
		type: 'button-layered',
		options: getCustomPresetButtonOptions(preset.options),
		style: preset.style,
		feedbacks: preset.feedbacks,
		steps: preset.steps,
		localVariables: preset.localVariables.filter(
			(entity) =>
				!(entity.type === EntityModelType.Feedback && entity.variableName && inputIds.has(entity.variableName))
		),
	})
	model.localVariables = [...inputVariables, ...model.localVariables]

	// The inputs can reference each other, so their variables are included
	const allEntities: SomeEntityModel[] = [...model.feedbacks, ...model.localVariables]
	for (const step of Object.values(model.steps)) {
		for (const set of Object.values(step.action_sets)) {
			if (set) allEntities.push(...set.actions)
		}
	}

	for (const inputId of inputIds) {
		const renamer = new VisitorVariableRenamer(internalModule, `options:${inputId}`, `local:${inputId}`)
			.visitEntityModels(allEntities)
			.visitDrawElements(model.style.layers)
		const stepExpression = { value: model.options.stepExpression, isExpression: true }
		renamer.visitExpressionOrValue(stepExpression)
		model.options.stepExpression = stepExpression.value
	}

	return { model, localVariableInputs }
}

/** The local variable which holds the value of an input on a placed button, or null for one which holds no value */
function createInputVariable(input: AuthorableInputField): FeedbackEntityModel | null {
	switch (input.type) {
		case 'static-text':
			return null
		case 'expression':
			// Worked out on the button, as an input of the other building blocks is
			return {
				type: EntityModelType.Feedback,
				id: `input-${input.id}`,
				connectionId: 'internal',
				definitionId: 'expression_value',
				upgradeIndex: undefined,
				variableName: input.id,
				headline: input.label || undefined,
				options: { expression: exprVal(input.default ?? '') },
			}
		case 'textinput':
		case 'number':
		case 'checkbox':
		case 'dropdown':
		case 'multidropdown':
		case 'colorpicker':
			return {
				type: EntityModelType.Feedback,
				id: `input-${input.id}`,
				connectionId: 'internal',
				definitionId: 'user_value',
				upgradeIndex: undefined,
				variableName: input.id,
				headline: input.label || undefined,
				options: { startup_value: exprVal(input.default ?? null), persist_value: exprVal(false) },
			}
		default:
			assertNever(input)
			return null
	}
}

/** The field a linked button sets an input with, or null for one it can't set */
function toLinkedButtonInputField(input: AuthorableInputField): PresetLocalVariableInputField | null {
	switch (input.type) {
		case 'static-text':
		case 'expression':
			return null
		case 'textinput':
		case 'number':
		case 'checkbox':
		case 'dropdown':
		case 'multidropdown':
		case 'colorpicker': {
			const field = toCompanionInputField(input)
			// Narrowed by the type of the input, which toCompanionInputField keeps
			return field as PresetLocalVariableInputField
		}
		default:
			assertNever(input)
			return null
	}
}
