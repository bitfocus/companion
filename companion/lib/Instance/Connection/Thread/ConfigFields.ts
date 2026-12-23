import { BANNED_PROPS } from '@companion-app/shared/Expressions.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import {
	CompanionFieldVariablesSupport,
	type CompanionInputFieldBaseExtended,
	type CompanionInputFieldBonjourDeviceExtended,
	type CompanionInputFieldButtonExtended,
	type CompanionInputFieldCheckboxExtended,
	type CompanionInputFieldColorExtended,
	type CompanionInputFieldCustomVariableExtended,
	type CompanionInputFieldDropdownExtended,
	type CompanionInputFieldMultiDropdownExtended,
	type CompanionInputFieldNumberExtended,
	type CompanionInputFieldSecretExtended,
	type CompanionInputFieldStaticTextExtended,
	type CompanionInputFieldTextInputExtended,
	type CompanionInputFieldTlsTrustExtended,
	type PresetLocalVariableInputField,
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
	CompanionPresetLocalVariableInputField,
	CompanionVariableValue,
	Complete,
	SomeCompanionActionInputField,
	SomeCompanionConfigField,
	SomeCompanionFeedbackInputField,
} from '@companion-module/base'

export function translateConnectionConfigFields(fields: SomeCompanionConfigField[]): SomeCompanionInputField[] {
	return fields
		.filter((raw) => !BANNED_PROPS.has(raw.id))
		.map((raw) => {
			const o = raw
			switch (o.type) {
				case 'bonjour-device':
					return {
						...translateCommonFields(o),
						type: 'bonjour-device',
						width: o.width,
						default: undefined,
						valueFormat: o.valueFormat ?? 'address',
						identityExpression: o.identityExpression,
						labelExpression: o.labelExpression,
					} satisfies Complete<CompanionInputFieldBonjourDeviceExtended>
				case 'secret-text':
					return {
						...translateCommonFields(o),
						type: 'secret-text',
						width: o.width,
						default: o.default,
						minLength: o.minLength,
						regex: o.regex,
					} satisfies Complete<CompanionInputFieldSecretExtended>
				case 'button':
					return {
						...translateCommonFields(o),
						type: 'button',
						width: o.width,
						default: undefined,
						disabledWhileDirty: o.disabledWhileDirty ?? false,
						// The config panel session says when it can be pressed
						pressState: 'unavailable',
					} satisfies Complete<CompanionInputFieldButtonExtended>
				case 'tls-trust':
					return {
						...translateCommonFields(o),
						type: 'tls-trust',
						width: o.width,
						default: { mode: 'verify' },
						// Companion adds the certificate the module reported
						untrustedCertificate: null,
					} satisfies Complete<CompanionInputFieldTlsTrustExtended>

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
					return translateDropdownField(o, o.width, !!o.dynamicChoices)
				case 'multidropdown':
					return translateMultiDropdownField(o, o.width, !!o.dynamicChoices)

				default:
					assertNever(o)
					return generateUnsupportedField(raw, raw.width)
			}
		})
}

export function translateEntityInputFields(
	fields: (SomeCompanionActionInputField | SomeCompanionFeedbackInputField)[],
	entityType: EntityModelType
): SomeCompanionInputField[] {
	return fields
		.filter((f) => !BANNED_PROPS.has(f.id))
		.map((raw) => {
			const o = raw
			switch (o.type) {
				case 'static-text':
					return translateStaticTextField(o, 0)
				case 'textinput':
					return translateTextInputField(o, 0, true)
				case 'checkbox':
					return translateCheckboxField(o, 0)
				case 'colorpicker':
					return translateColorPickerField(o, 0)
				case 'number':
					return translateNumberField(o, 0)
				case 'dropdown':
					return translateDropdownField(o, 0, false)
				case 'multidropdown':
					return translateMultiDropdownField(o, 0, false)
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

/**
 * Translate the input field of a preset local variable. It has no id or default of its own, as those are the
 * name and startup value of the variable
 */
export function translatePresetLocalVariableInputField(
	input: CompanionPresetLocalVariableInputField,
	variableName: string,
	startupValue: CompanionVariableValue
): PresetLocalVariableInputField | null {
	switch (input.type) {
		case 'textinput':
			return translateTextInputField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldTextInput['default'] },
				0,
				false
			)
		case 'checkbox':
			return translateCheckboxField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldCheckbox['default'] },
				0
			)
		case 'colorpicker':
			return translateColorPickerField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldColor['default'] },
				0
			)
		case 'number':
			return translateNumberField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldNumber['default'] },
				0
			)
		case 'dropdown':
			return translateDropdownField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldDropdown['default'] },
				0,
				false
			)
		case 'multidropdown':
			return translateMultiDropdownField(
				{ ...input, id: variableName, default: startupValue as CompanionInputFieldMultiDropdown['default'] },
				0,
				false
			)
		default:
			assertNever(input)
			return null
	}
}

function generateUnsupportedField<T extends CompanionInputFieldBase>(
	field: T,
	width: number | undefined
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
	field: CompanionInputFieldStaticText,
	width: number | undefined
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
	field: CompanionInputFieldTextInput,
	width: number | undefined,
	usesInternalVariableParsing: boolean
): Complete<CompanionInputFieldTextInputExtended> {
	return {
		...translateCommonFields(field),
		type: 'textinput',
		default: field.default,
		regex: field.regex,
		minLength: field.minLength,
		width: width,
		useVariables:
			field.useVariables && usesInternalVariableParsing ? CompanionFieldVariablesSupport.InternalParser : undefined,
		multiline: field.multiline,
		placeholder: undefined, // Not supported from modules
		disableSanitisation: false, // Not supported from modules
		unwrapPastedVariableNamespace: undefined, // Not supported from modules
	}
}
function translateCheckboxField(
	field: CompanionInputFieldCheckbox,
	width: number | undefined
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
	field: CompanionInputFieldColor,
	width: number | undefined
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
	field: CompanionInputFieldNumber,
	width: number | undefined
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
		clampValues: field.clampValues,
		asInteger: field.asInteger,
		allowNull: false,
	}
}
function translateDropdownField(
	field: CompanionInputFieldDropdown,
	width: number | undefined,
	dynamicChoices: boolean
): Complete<CompanionInputFieldDropdownExtended> {
	return {
		...translateCommonFields(field),
		type: 'dropdown',
		width: width,
		default: field.default,
		// The choices come from the config panel session instead
		choices: dynamicChoices ? [] : field.choices,
		allowCustom: field.allowCustom,
		regex: field.regex,
		dynamicChoices: dynamicChoices ? 'waiting' : undefined,
	}
}
function translateMultiDropdownField(
	field: CompanionInputFieldMultiDropdown,
	width: number | undefined,
	dynamicChoices: boolean
): Complete<CompanionInputFieldMultiDropdownExtended> {
	return {
		...translateCommonFields(field),
		type: 'multidropdown',
		width: width,
		default: field.default,
		// The choices come from the config panel session instead
		choices: dynamicChoices ? [] : field.choices,
		dynamicChoices: dynamicChoices ? 'waiting' : undefined,
		allowCustom: false, // Not supported from modules
		regex: undefined, // Not supported from modules
		minSelection: field.minSelection,
		maxSelection: field.maxSelection,
		sortSelection: field.sortSelection,
	}
}
function translateCustomVariableField(
	field: CompanionInputFieldCustomVariable,
	width: number | undefined
): Complete<CompanionInputFieldCustomVariableExtended> {
	return {
		...translateCommonFields(field),
		type: 'custom-variable',
		width: width,
		default: undefined, // type-check complains otherwise
	}
}

function translateCommonFields(
	field: CompanionInputFieldBase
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
		expressionDescription: field.expressionDescription,
		isVisibleUi: field.isVisibleExpression
			? {
					type: 'expression',
					fn: field.isVisibleExpression,
					data: undefined,
				}
			: undefined,
		disableAutoExpression: field.disableAutoExpression ?? false,
		allowInvalidValues: field.allowInvalidValues ?? false,
		deferParsing: undefined,
		contextVariableResolution: undefined,
		defaultForControlType: undefined, // Only supported for internal
		disabledForControlTypes: undefined, // Only supported for internal
	}
}
