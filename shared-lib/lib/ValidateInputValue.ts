import type { JsonValue } from 'type-fest'
import {
	validateCheckboxValue,
	validateColorValue,
	validateDropdownValue,
	validateMultiDropdownValue,
	validateNumberValue,
	validateTextValue,
	type ColorValidationOptions,
	type DropdownValidationOptions,
	type MultiDropdownValidationOptions,
	type NumberValidationOptions,
	type TextValidationOptions,
	type ValueValidationResult,
} from '@companion-module/host/validate'
import { isControlIdOfKind } from './ControlId.js'
import { isCustomVariableValid } from './CustomVariable.js'
import { ParseExpression } from './Expressions.js'
import {
	BonjourDeviceServiceValueSchema,
	HorizontalAlignmentSchema,
	isExpressionOrValue,
	TextStyleSchema,
	TlsTrustValueSchema,
	VerticalAlignmentSchema,
	type SomeCompanionInputField,
} from './Model/Options.js'
import { stringifyVariableValue } from './Model/Variables.js'
import { assertNever } from './Util.js'
import { VariableIdRegex } from './Variables.js'

export interface ValidateInputValueOptions {
	/** If true, skip validating expression fields */
	skipValidateExpression?: boolean
}

/**
 * Require every property of `T` to be present. Optional properties become required (with `undefined`
 * still an allowed value), so when an upstream options interface gains a new field, the call site
 * that builds it fails to compile until the new option is threaded through.
 */
type Completed<T> = { [K in keyof Required<T>]: T[K] }

/** Adapt a primitive validator result into a {@link ValidateInputValueResult}. */
function adaptResult(result: ValueValidationResult): ValidateInputValueResult {
	return {
		sanitisedValue: result.sanitisedValue,
		validationError: result.validationError,
		validationWarnings: result.validationWarnings,
		validity: result.validity,
	}
}

/** A time of day, as HH:mm:ss. Seconds are optional, as some older triggers left them out */
const TimeRegex = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const DateRegex = /^(\d{4})-(\d{2})-(\d{2})$/
/** An ISO datetime, as older triggers stored a date */
const LegacyDateTimeRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/
const Base64Regex = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

function isDateValue(value: string): boolean {
	const match = DateRegex.exec(value)
	if (!match) return LegacyDateTimeRegex.test(value) && !isNaN(Date.parse(value))

	// Check it is a day of the calendar, not eg 2026-02-31
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
	const date = new Date(Date.UTC(year, month - 1, day))
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** The forms the image loader accepts */
function isImageValue(value: string): boolean {
	const trimmed = value.trim()
	return trimmed.startsWith('data:image/') || (trimmed.length > 0 && Base64Regex.test(trimmed))
}

/** An id as a string, as an expression may give a number */
function idAsString(value: JsonValue | undefined): string | undefined {
	if (typeof value === 'string') return value
	if (typeof value === 'number' && Number.isFinite(value)) return String(value)
	return undefined
}

/**
 * Validate a field whose value is the id of something. Unset is allowed, as it is when nothing has been picked
 * @param checkId Check an id, returning an error for one which is not allowed
 */
function validateIdValue(
	value: JsonValue | undefined,
	makeResult: (sanitisedValue: JsonValue | undefined, validationError: string | undefined) => ValidateInputValueResult,
	checkId: (id: string) => string | undefined
): ValidateInputValueResult {
	if (value === undefined || value === null || value === '') return makeResult(value, undefined)

	const id = idAsString(value)
	if (id === undefined) return makeResult(value, 'Value must be an id')

	return makeResult(id, checkId(id))
}

/**
 * Check if a value is valid for a given input field definition, returning true/false
 * @param definition The input field definition
 * @param value The value to validate
 * @param options Optional validation options
 * @returns True if the value is valid for the given input field definition, false otherwise
 */
export function checkInputValueIsGood(
	definition: SomeCompanionInputField,
	value: JsonValue | undefined,
	options?: ValidateInputValueOptions
): boolean {
	const result = validateInputValue(definition, value, options)
	return result.validationError === undefined && result.validationWarnings.length === 0
}

export interface ValidateInputValueResult {
	sanitisedValue: JsonValue | undefined
	validationError: string | undefined
	validationWarnings: string[]
	/**
	 * Tri-state validity for the UI indicator: `true` (valid), `false` (invalid), or `undefined` when
	 * there is no rule to check the value against (e.g. a text field with no regex/minLength), or for
	 * field types that don't show an indicator. Set by the relevant `switch` case below.
	 */
	validity?: boolean | undefined
}

/**
 * Validate a value for a given input field definition.
 * @param definition The input field definition
 * @param value The value to validate
 * @param options Optional validation options
 * @returns The sanitised value, an optional error message, any warnings, and the tri-state `validity`.
 */
export function validateInputValue(
	definition: SomeCompanionInputField,
	value: JsonValue | undefined,
	options?: ValidateInputValueOptions
): ValidateInputValueResult {
	const validationWarnings: string[] = []

	// Build a result, deriving the display `validity` in one place: invalid when validation failed,
	// valid when it passed, and unknown (undefined) when there was nothing to check. Each case passes
	// `hasValidation` to say whether it actually validated anything.
	const makeResult = (
		sanitisedValue: JsonValue | undefined,
		validationError: string | undefined,
		hasValidation = true
	): ValidateInputValueResult => ({
		sanitisedValue,
		validationError,
		validationWarnings,
		validity: validationError !== undefined ? false : hasValidation ? true : undefined,
	})

	switch (definition.type) {
		case 'static-text':
		case 'button':
			// Not editable - nothing to validate
			return makeResult(undefined, undefined, false)

		case 'textinput':
		case 'secret-text': {
			// textinput can opt out of all sanitisation, and therefore all validation
			if (definition.type === 'textinput' && definition.disableSanitisation) return makeResult(value, undefined, false)

			return adaptResult(
				validateTextValue(value, {
					minLength: definition.minLength,
					regex: definition.regex,
				} satisfies Completed<TextValidationOptions>)
			)
		}

		case 'expression': {
			// Skip validating the expression as it has already been parsed - nothing to check
			if (options?.skipValidateExpression) return makeResult(value, undefined, false)

			const sanitisedValue = stringifyVariableValue(value ?? '') ?? ''

			try {
				ParseExpression(sanitisedValue)
			} catch (_e) {
				return makeResult(sanitisedValue, 'Expression is not valid')
			}

			// An expression could be wanting any return type, so we can't continue with further checks.
			return makeResult(sanitisedValue, undefined)
		}

		case 'number':
			// null is "auto"
			if (definition.allowNull && value === null) return makeResult(null, undefined)

			return adaptResult(
				validateNumberValue(value, {
					min: definition.min,
					max: definition.max,
					asInteger: definition.asInteger,
					clampValues: definition.clampValues,
					allowInvalidValues: definition.allowInvalidValues,
				} satisfies Completed<NumberValidationOptions>)
			)

		case 'checkbox':
			// Coerce to boolean - always acceptable, nothing to check
			return adaptResult(validateCheckboxValue(value))

		case 'colorpicker':
			// A color field accepts any color representation - a number, a numeric string, or a css color string -
			// and normalises it to the type the field declares (so the value handed onward always matches returnType
			// and is consumable by a module's splitRgb()). Companion stores colours as companion-ttrrggbb numbers, so
			// the input encoding is always the default.
			return adaptResult(
				validateColorValue(value, {
					returnType: definition.returnType,
					encoding: undefined,
					enableAlpha: definition.enableAlpha,
				} satisfies Completed<ColorValidationOptions>)
			)

		case 'custom-variable':
			// "No variable selected" should be an empty string
			return makeResult(value ?? '', undefined, false)

		case 'bonjour-device':
			// A `host:port` string: nothing to check
			if (definition.valueFormat !== 'service') return makeResult(value, undefined, false)

			// null is 'Manual'
			if (value === null || value === undefined) return makeResult(null, undefined)
			if (!BonjourDeviceServiceValueSchema.safeParse(value).success) {
				return makeResult(value, 'Value must be a discovered service, or null')
			}
			return makeResult(value, undefined)

		case 'tls-trust':
			// A config saved before the field existed only accepts verified certificates
			if (value === undefined) return makeResult({ mode: 'verify' }, undefined)
			if (!TlsTrustValueSchema.safeParse(value).success) return makeResult(value, 'Value is not a valid TLS trust')
			return makeResult(value, undefined)

		case 'dropdown':
			return adaptResult(
				validateDropdownValue(value, {
					choices: definition.choices,
					// Dynamic choices only exist while a config panel is open, so any value may be valid
					allowCustom: definition.allowCustom || !!definition.dynamicChoices,
					regex: definition.regex,
				} satisfies Completed<DropdownValidationOptions>)
			)

		case 'multidropdown':
			return adaptResult(
				validateMultiDropdownValue(value, {
					choices: definition.choices,
					// Dynamic choices only exist while a config panel is open, so any value may be valid
					allowCustom: definition.allowCustom || !!definition.dynamicChoices,
					regex: definition.regex,
					minSelection: definition.minSelection,
					maxSelection: definition.maxSelection,
				} satisfies Completed<MultiDropdownValidationOptions>)
			)

		case 'internal:table': {
			if (!Array.isArray(value)) {
				return makeResult(value, 'Value must be an array')
			}

			const sanitisedRows: JsonValue[] = []
			for (let rowIndex = 0; rowIndex < value.length; rowIndex++) {
				const row = value[rowIndex]
				if (typeof row !== 'object' || row === null || Array.isArray(row)) {
					return makeResult(value, `Row ${rowIndex} must be an object`)
				}

				const sanitisedRow: Record<string, JsonValue> = {}
				for (const col of definition.columns) {
					const cellValue = (row as Record<string, JsonValue>)[col.id]
					const result = validateInputValue(col, cellValue, options)
					if (result.validationError) {
						return makeResult(value, `Row ${rowIndex}, column "${col.label}": ${result.validationError}`)
					}
					validationWarnings.push(
						...result.validationWarnings.map((w) => `Row ${rowIndex}, column "${col.label}": ${w}`)
					)
					sanitisedRow[col.id] = result.sanitisedValue as JsonValue
				}
				sanitisedRows.push(sanitisedRow)
			}

			return makeResult(sanitisedRows, undefined)
		}

		case 'internal:list': {
			if (!Array.isArray(value)) {
				return makeResult(value, 'Value must be an array')
			}
			if (definition.minItems !== undefined && value.length < definition.minItems) {
				return makeResult(value, `At least ${definition.minItems} required`)
			}

			const sanitisedRows: JsonValue[] = []
			for (let rowIndex = 0; rowIndex < value.length; rowIndex++) {
				const row = value[rowIndex]
				if (typeof row !== 'object' || row === null || Array.isArray(row)) {
					return makeResult(value, `Row ${rowIndex} must be an object`)
				}

				const sanitisedRow: Record<string, JsonValue> = {}

				// The id the editor keys the row by
				const rowId = (row as Record<string, JsonValue>)['_id']
				if (rowId !== undefined) {
					if (!isExpressionOrValue(rowId) || rowId.isExpression || typeof rowId.value !== 'string') {
						return makeResult(value, `Row ${rowIndex}: "_id" must be a fixed string`)
					}
					sanitisedRow['_id'] = rowId
				}

				for (const field of definition.fields) {
					const cellRaw = (row as Record<string, JsonValue>)[field.id]
					// Auto-wrap bare JsonValue for saved data predating expression support
					const cell = isExpressionOrValue(cellRaw) ? cellRaw : { isExpression: false, value: cellRaw }

					if (cell.isExpression) {
						if (typeof cell.value !== 'string') {
							return makeResult(value, `Row ${rowIndex}, field "${field.label}": Expression must be a string`)
						}
						if (field.disableAutoExpression) {
							return makeResult(value, `Row ${rowIndex}, field "${field.label}": Can not be an expression`)
						}
						if (!options?.skipValidateExpression) {
							try {
								ParseExpression(cell.value)
							} catch (_e) {
								return makeResult(value, `Row ${rowIndex}, field "${field.label}": Expression is not valid`)
							}
						}
						sanitisedRow[field.id] = cell
					} else {
						const result = validateInputValue(field, cell.value, options)
						if (result.validationError) {
							return makeResult(value, `Row ${rowIndex}, field "${field.label}": ${result.validationError}`)
						}
						validationWarnings.push(
							...result.validationWarnings.map((w) => `Row ${rowIndex}, field "${field.label}": ${w}`)
						)
						sanitisedRow[field.id] = { isExpression: false, value: result.sanitisedValue } as unknown as JsonValue
					}
				}
				sanitisedRows.push(sanitisedRow)
			}

			return makeResult(sanitisedRows, undefined)
		}

		case 'internal:keyboard-key':
			if (typeof value !== 'string' || !value) return makeResult(value, 'A key is required')
			return makeResult(value, undefined)

		case 'internal:variable_value':
			// A variable can hold any value
			return makeResult(value, undefined, false)

		case 'internal:connection_collection':
		case 'internal:trigger_collection':
		case 'internal:outbound_surface_id':
		case 'internal:surface_integration_id':
			// An id, which can't be checked without knowing what exists
			return validateIdValue(value, makeResult, () => undefined)

		case 'internal:surface_serial':
			return validateIdValue(value, makeResult, (id) =>
				id === 'self' && !definition.includeSelf ? 'The current surface is not allowed here' : undefined
			)

		case 'internal:trigger':
			return validateIdValue(value, makeResult, (id) => {
				if (id === 'self') return definition.includeSelf ? undefined : 'The current trigger is not allowed here'
				if (id === 'self:only-this-run' || id === 'self:all-runs') {
					return definition.includeSelf === 'abort' ? undefined : 'The current trigger runs are not allowed here'
				}
				return isControlIdOfKind(id, 'trigger') ? undefined : 'Value is not a trigger id'
			})

		case 'internal:connection_id': {
			const checkId = (id: string) =>
				id === 'all' && !definition.includeAll ? 'All connections is not allowed here' : undefined

			if (!definition.multiple) return validateIdValue(value, makeResult, checkId)

			if (value === undefined || value === null) return makeResult([], undefined)
			// A single id is a list of one
			const values = Array.isArray(value) ? value : [value]
			const ids: string[] = []
			for (const entry of values) {
				const id = idAsString(entry)
				if (id === undefined) return makeResult(value, 'Value must be a list of connection ids')
				const error = checkId(id)
				if (error) return makeResult(value, error)
				ids.push(id)
			}
			return makeResult(ids, undefined)
		}

		case 'internal:custom_variable': {
			if (value === undefined || value === null || value === '') {
				return makeResult(value, definition.includeNone ? undefined : 'A custom variable is required')
			}
			if (typeof value !== 'string' || !isCustomVariableValid(value)) {
				return makeResult(value, 'Value is not a valid custom variable name')
			}
			return makeResult(value, undefined)
		}

		case 'internal:variable':
			if (value === undefined || value === null) return makeResult(value, undefined, false)
			if (typeof value !== 'string' || !VariableIdRegex.test(value)) {
				return makeResult(value, 'Value must be a variable id, such as internal:time_hms')
			}
			return makeResult(value, undefined)

		case 'internal:page': {
			if (value === undefined || value === null) return makeResult(value, undefined, false)

			if (value === 'startup') {
				return makeResult(value, definition.includeStartup ? undefined : 'The startup page is not allowed here')
			}
			if (value === 'back' || value === 'forward' || value === '+1' || value === '-1') {
				return makeResult(value, definition.includeDirection ? undefined : 'A page direction is not allowed here')
			}

			// A page number, where 0 is the page of the control. An expression may give it as a string
			const pageNumber = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
			if (typeof pageNumber !== 'number' || !Number.isInteger(pageNumber) || pageNumber < 0) {
				return makeResult(value, 'Value must be a page number')
			}
			return makeResult(pageNumber, undefined)
		}

		case 'internal:time':
			if (value === undefined || value === null) return makeResult(value, undefined, false)
			if (typeof value !== 'string' || !TimeRegex.test(value)) {
				return makeResult(value, 'Value must be a time, as HH:mm:ss')
			}
			return makeResult(value, undefined)

		case 'internal:date':
			if (value === undefined || value === null) return makeResult(value, undefined, false)
			if (typeof value !== 'string' || !isDateValue(value)) {
				return makeResult(value, 'Value must be a date, as YYYY-MM-DD')
			}
			return makeResult(value, undefined)

		case 'internal:horizontal-alignment':
		case 'internal:vertical-alignment': {
			const schema =
				definition.type === 'internal:horizontal-alignment' ? HorizontalAlignmentSchema : VerticalAlignmentSchema
			if (!schema.safeParse(value).success)
				return makeResult(value, `Value must be one of ${schema.options.join(', ')}`)
			return makeResult(value, undefined)
		}

		case 'internal:text-styles': {
			if (value === undefined || value === null) return makeResult([], undefined)
			if (!Array.isArray(value)) return makeResult(value, 'Value must be a list of text styles')
			const invalid = value.filter((style) => !TextStyleSchema.safeParse(style).success)
			if (invalid.length > 0) {
				const names = invalid.map((style) => JSON.stringify(style)).join(', ')
				return makeResult(value, `The following text styles are not valid: ${names}`)
			}
			return makeResult(Array.from(new Set(value)), undefined)
		}

		case 'internal:image-file':
			// An empty value is no image
			if (value === undefined || value === null || value === '') return makeResult(null, undefined)
			if (typeof value !== 'string' || !isImageValue(value)) {
				return makeResult(value, 'Value must be an image, as a data url or base64')
			}
			return makeResult(value, undefined)

		default:
			assertNever(definition)
			return makeResult(value, 'Unknown input field type')
	}
}
