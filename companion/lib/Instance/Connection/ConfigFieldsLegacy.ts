import { BANNED_PROPS } from '@companion-app/shared/Expressions.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import {
	CompanionFieldVariablesSupport,
	type CompanionInputFieldBaseExtended,
	type CompanionInputFieldBonjourDeviceExtended,
	type CompanionInputFieldCheckboxExtended,
	type CompanionInputFieldColorExtended,
	type CompanionInputFieldCustomVariableExtended,
	type CompanionInputFieldDropdownExtended,
	type CompanionInputFieldMultiDropdownExtended,
	type CompanionInputFieldNumberExtended,
	type CompanionInputFieldSecretExtended,
	type CompanionInputFieldStaticTextExtended,
	type CompanionInputFieldTextInputExtended,
	type IsVisibleUiFn,
	type SomeCompanionInputField,
} from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type {
	CompanionInputFieldBase,
	CompanionInputFieldCheckbox,
	CompanionInputFieldColor,
	CompanionInputFieldCustomVariable,
	CompanionInputFieldDropdown,
	CompanionInputFieldMultiDropdown,
	CompanionInputFieldNumber,
	CompanionInputFieldStaticText,
	CompanionInputFieldTextInput,
	SomeCompanionActionInputField,
	SomeCompanionConfigField,
	SomeCompanionFeedbackInputField,
} from '@companion-module/base-old'
// eslint-disable-next-line n/no-missing-import
import type { EncodeIsVisible, SomeEncodedCompanionConfigField } from '@companion-module/base-old/dist/host-api/api.js'
import type { Complete } from '@companion-module/host'

export function translateConnectionConfigFields(fields: SomeEncodedCompanionConfigField[]): SomeCompanionInputField[] {
	return fields
		.filter((raw) => !BANNED_PROPS.has(raw.id))
		.map((raw) => {
			// Cast to remove the EncodeIsVisible mangling
			const o = raw as SomeCompanionConfigField
			switch (o.type) {
				case 'bonjour-device':
					return {
						...translateCommonFields(o),
						type: 'bonjour-device',
						width: o.width,
						default: undefined,
						// Not available to 1.x modules
						valueFormat: 'address',
						identityExpression: undefined,
						labelExpression: undefined,
					} satisfies Complete<CompanionInputFieldBonjourDeviceExtended>
				case 'secret-text':
					return {
						...translateCommonFields(o),
						type: 'secret-text',
						width: o.width,
						default: o.default,
						minLength: o.required ? 1 : undefined,
						regex: o.regex,
					} satisfies Complete<CompanionInputFieldSecretExtended>

				case 'static-text':
					return translateStaticTextField(o, o.width)
				case 'textinput':
					return {
						...translateTextInputField(o, o.width, false),
						// Some modules use a number, but a textinput holds a string
						default: o.default === undefined ? undefined : String(o.default),
					}
				case 'checkbox':
					return translateCheckboxField(o, o.width)
				case 'colorpicker':
					return translateColorPickerField(o, o.width)
				case 'number':
					return translateNumberField(o, o.width)
				case 'dropdown':
					return translateDropdownField(o, o.width)
				case 'multidropdown':
					return translateMultiDropdownField(o, o.width)

				default:
					assertNever(o)
					return generateUnsupportedField(raw, raw.width)
			}
		})
}

export function translateEntityInputFields(
	fields: EncodeIsVisible<SomeCompanionActionInputField | SomeCompanionFeedbackInputField>[],
	entityType: EntityModelType,
	usesInternalVariableParsing: boolean
): SomeCompanionInputField[] {
	return fields
		.filter((f) => !BANNED_PROPS.has(f.id))
		.map((raw) => {
			// Cast to remove the EncodeIsVisible mangling
			const o = raw as SomeCompanionActionInputField | SomeCompanionFeedbackInputField
			switch (o.type) {
				case 'static-text':
					return translateStaticTextField(o, 0)
				case 'textinput':
					return translateTextInputField(o, 0, usesInternalVariableParsing)
				case 'checkbox':
					return translateCheckboxField(o, 0)
				case 'colorpicker':
					return translateColorPickerField(o, 0)
				case 'number':
					return translateNumberField(o, 0)
				case 'dropdown':
					return translateDropdownField(o, 0)
				case 'multidropdown':
					return translateMultiDropdownField(o, 0)
				case 'custom-variable':
					if (entityType === EntityModelType.Action) {
						return translateCustomVariableField(o, 0)
					} else {
						return generateUnsupportedField(raw, 0)
					}

				default:
					assertNever(o)
					return generateUnsupportedField(o, 0)
			}
		})
}

function generateUnsupportedField<T extends EncodeIsVisible<CompanionInputFieldBase>>(
	field: T,
	width: number
): Complete<CompanionInputFieldStaticTextExtended> {
	return {
		...translateCommonFields(field),
		type: 'static-text',
		width: width,
		value: `Unsupported field type ${field.type}`,
		default: undefined,
	}
}

function translateStaticTextField(
	field: EncodeIsVisible<CompanionInputFieldStaticText>,
	width: number
): Complete<CompanionInputFieldStaticTextExtended> {
	return {
		...translateCommonFields(field),
		type: 'static-text',
		value: field.value,
		width: width,
		description: field.description,
		default: undefined,
	}
}
function translateTextInputField(
	field: EncodeIsVisible<CompanionInputFieldTextInput>,
	width: number,
	usesInternalVariableParsing: boolean
): Complete<CompanionInputFieldTextInputExtended> {
	let useVariables: CompanionFieldVariablesSupport | undefined
	if (usesInternalVariableParsing) {
		useVariables = CompanionFieldVariablesSupport.InternalParser
	} else if (field.useVariables) {
		useVariables =
			typeof field.useVariables === 'object' && field.useVariables.local
				? CompanionFieldVariablesSupport.LocalVariables
				: CompanionFieldVariablesSupport.Basic
	}

	return {
		...translateCommonFields(field),
		type: 'textinput',
		default: field.default,
		regex: field.regex,
		minLength: field.required ? 1 : undefined,
		width: width,
		useVariables,
		multiline: field.multiline,
		placeholder: undefined, // Not supported from modules
		disableSanitisation: false, // Not supported from modules
		unwrapPastedVariableNamespace: undefined, // Not supported from modules
	}
}
function translateCheckboxField(
	field: EncodeIsVisible<CompanionInputFieldCheckbox>,
	width: number
): Complete<CompanionInputFieldCheckboxExtended> {
	return {
		...translateCommonFields(field),
		type: 'checkbox',
		default: field.default,
		width: width,
		displayToggle: false,
	}
}
function translateColorPickerField(
	field: EncodeIsVisible<CompanionInputFieldColor>,
	width: number
): Complete<CompanionInputFieldColorExtended> {
	return {
		...translateCommonFields(field),
		type: 'colorpicker',
		default: field.default,
		enableAlpha: field.enableAlpha ?? false,
		returnType: field.returnType ?? 'number',
		presetColors: field.presetColors,
		width: width,
	}
}
function translateNumberField(
	field: EncodeIsVisible<CompanionInputFieldNumber>,
	width: number
): Complete<CompanionInputFieldNumberExtended> {
	return {
		...translateCommonFields(field),
		type: 'number',
		default: field.default,
		// Infinity / -Infinity cannot survive JSON serialisation to the UI, so normalise them to "no limit"
		// and flag them with the show*Infinity properties instead (fixes #1702).
		min: field.min === -Infinity ? undefined : field.min,
		max: field.max === Infinity ? undefined : field.max,
		step: field.step,
		width: width,
		range: field.range,
		showMinAsNegativeInfinity: field.showMinAsNegativeInfinity || field.min === -Infinity,
		showMaxAsPositiveInfinity: field.showMaxAsPositiveInfinity || field.max === Infinity,
		clampValues: false,
		asInteger: false,
		allowNull: false,
	}
}
function translateDropdownField(
	field: EncodeIsVisible<CompanionInputFieldDropdown>,
	width: number
): Complete<CompanionInputFieldDropdownExtended> {
	return {
		...translateCommonFields(field),
		type: 'dropdown',
		width: width,
		default: field.default,
		choices: field.choices,
		allowCustom: field.allowCustom,
		regex: field.regex,
		dynamicChoices: undefined, // Not supported from old modules
	}
}
function translateMultiDropdownField(
	field: EncodeIsVisible<CompanionInputFieldMultiDropdown>,
	width: number
): Complete<CompanionInputFieldMultiDropdownExtended> {
	return {
		...translateCommonFields(field),
		type: 'multidropdown',
		width: width,
		default: field.default,
		choices: field.choices,
		allowCustom: false, // Not supported from modules
		regex: undefined, // Not supported from modules
		minSelection: field.minSelection,
		maxSelection: field.maxSelection,
		sortSelection: undefined, // Not supported from old modules
		dynamicChoices: undefined, // Not supported from old modules
	}
}
function translateCustomVariableField(
	field: EncodeIsVisible<CompanionInputFieldCustomVariable>,
	width: number
): Complete<CompanionInputFieldCustomVariableExtended> {
	return {
		...translateCommonFields(field),
		type: 'custom-variable',
		width: width,
		default: undefined, // type-check complains otherwise
	}
}

function translateCommonFields(
	field: EncodeIsVisible<CompanionInputFieldBase>
): Pick<
	Complete<CompanionInputFieldBaseExtended<undefined>>,
	| 'id'
	| 'label'
	| 'tooltip'
	| 'description'
	| 'expressionDescription'
	| 'isVisibleUi'
	| 'disableAutoExpression'
	| 'allowInvalidValues'
	| 'deferParsing'
	| 'contextVariableResolution'
	| 'defaultForControlType'
	| 'disabledForControlTypes'
> {
	return {
		id: field.id,
		label: field.label ?? '', // Some modules omit this, typically on static-text fields
		tooltip: field.tooltip,
		description: field.description,
		expressionDescription: undefined, // Expressions not supported from 1.x modules
		isVisibleUi: translateIsVisibleFn(field),
		disableAutoExpression: true, // Expressions not supported from 1.x modules
		allowInvalidValues: false, // Shouldn't matter as expressions not supported from 1.x modules, but play it safe
		deferParsing: undefined,
		contextVariableResolution: undefined,
		defaultForControlType: undefined, // Only supported for internal
		disabledForControlTypes: undefined, // Only supported for internal
	}
}

function translateIsVisibleFn<T extends EncodeIsVisible<CompanionInputFieldBase>>(field: T): IsVisibleUiFn | undefined {
	let isVisibleUi: SomeCompanionInputField['isVisibleUi'] | undefined = undefined
	if (field.isVisibleFn && field.isVisibleFnType === 'expression') {
		isVisibleUi = {
			type: 'expression',
			fn: field.isVisibleFn,
			data: undefined,
		}
	} else if (field.isVisibleFn) {
		// Either type: 'function' or undefined (backwards compat)
		isVisibleUi = {
			type: 'function',
			fn: field.isVisibleFn,
			data: field.isVisibleData,
		}
	}

	return isVisibleUi
}
