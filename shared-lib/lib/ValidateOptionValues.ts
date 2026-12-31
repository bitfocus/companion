import type { JsonValue } from 'type-fest'
import { ParseExpression } from './Expressions.js'
import { elementSchemas } from './Graphics/ElementPropertiesSchemas.js'
import type { ExpressionOrValue, SomeCompanionInputField } from './Model/Options.js'
import { SomeButtonGraphicsElementSchema, type SomeButtonGraphicsElement } from './Model/StyleLayersModel.js'
import { compositeElementOptionKey } from './Model/StyleModel.js'
import { validateInputValue } from './ValidateInputValue.js'

export type OptionValues = Record<string, ExpressionOrValue<JsonValue | undefined>>

/** Whether a string is a valid expression */
export function isValidExpression(expression: string): boolean {
	try {
		ParseExpression(expression)
		return true
	} catch (_e) {
		return false
	}
}

/** Whether two JSON values are the same */
function jsonValuesEqual(a: JsonValue | undefined, b: JsonValue | undefined): boolean {
	if (a === b) return true
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
	if (Array.isArray(a) !== Array.isArray(b)) return false

	const aEntries = Object.entries(a)
	if (aEntries.length !== Object.keys(b).length) return false
	return aEntries.every(([key, value]) => Object.hasOwn(b, key) && jsonValuesEqual(value, (b as any)[key]))
}

/**
 * Check new option values against the option fields of a definition, such as an action, a feedback or a style
 * element. This is for values from something other than the web UI, such as an API: the web UI only offers valid
 * values, so this gives other values the same checks. Errors are keyed by the option id.
 */
export function validateOptionValues(
	fields: readonly SomeCompanionInputField[],
	values: OptionValues
): Record<string, string> {
	const errors: Record<string, string> = {}
	for (const [key, value] of Object.entries(values)) {
		const field = fields.find((option) => option.id === key)
		if (!field || field.type === 'static-text') {
			errors[key] = `Unknown option: "${key}"`
			continue
		}

		if (value.isExpression) {
			if (field.disableAutoExpression) {
				errors[key] = `Option "${key}" can not be an expression`
			} else if (!isValidExpression(value.value)) {
				errors[key] = `Option "${key}" is not a valid expression`
			}
			continue
		}

		// The value of an expression field is itself an expression
		if (field.type === 'expression') {
			if (typeof value.value !== 'string' || !isValidExpression(value.value)) {
				errors[key] = `Option "${key}" is not a valid expression`
			}
			continue
		}

		// `allowInvalidValues` lets what an expression evaluates to through to the module, such as "0" for a dropdown
		// of "in0".. choices. An expression is checked when it runs, not here, so a fixed value is always held to the
		// field, as the web UI holds it
		const result = validateInputValue({ ...field, allowInvalidValues: false }, value.value)
		if (result.validationError) {
			errors[key] = result.validationError
		} else if (value.value !== undefined && !jsonValuesEqual(result.sanitisedValue, value.value)) {
			// The web UI only produces values of the right type. Coercing them here would store a value which was not
			// given, so a value of the wrong type is refused instead
			errors[key] = `Invalid value for "${key}": expected ${JSON.stringify(result.sanitisedValue)}`
		}
	}
	return errors
}

/**
 * Check new values for the properties of a style element, against the fields of its type: those the web UI edits
 * them with. A composite element also has the options of its definition, which must be given.
 *
 * Some fields have no checks of their own, such as the alignments, so the element is also parsed with the schema it
 * is loaded with. That schema replaces a bad value with a default rather than failing, so a value which does not come
 * back unchanged is invalid. Errors are keyed by the property id.
 */
export function validateStyleElementValues(
	element: SomeButtonGraphicsElement,
	compositeOptions: readonly SomeCompanionInputField[] | null,
	values: OptionValues
): Record<string, string> {
	// The editor of an element offers a list, such as the stops of a gauge, as rows only: never one expression
	const fields: SomeCompanionInputField[] = elementSchemas[element.type]
		.flatMap((section) => section.fields)
		.map((field) => (field.type === 'internal:list' ? { ...field, disableAutoExpression: true } : field))
	if (element.type === 'composite') {
		if (!compositeOptions) throw new Error('The options of a composite element are needed to check its values')
		for (const field of compositeOptions) fields.push({ ...field, id: compositeElementOptionKey(field.id) })
	}

	const errors = validateOptionValues(fields, values)
	if (Object.keys(errors).length > 0) return errors

	const parsed = SomeButtonGraphicsElementSchema.safeParse({ ...element, ...values })
	if (!parsed.success) {
		for (const key of Object.keys(values)) errors[key] = `Invalid value for "${key}"`
		return errors
	}

	const parsedElement = parsed.data as unknown as Record<string, JsonValue | undefined>
	for (const [key, value] of Object.entries(values)) {
		if (!jsonValuesEqual(parsedElement[key], value as JsonValue)) errors[key] = `Invalid value for "${key}"`
	}
	return errors
}
