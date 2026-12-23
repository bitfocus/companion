import type { JsonValue } from 'type-fest'
import z from 'zod'
import type { DropdownChoice } from '@companion-app/shared/Model/Common.js'
import {
	JsonValueSchema,
	type CompanionColorPresetValue,
	type SomeCompanionInputField,
} from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'

/*
 * The input fields of actions, feedbacks and style elements, as the REST API describes them. This is not the internal
 * representation: properties only the web UI or the internal module use are left out, and the rest are given names
 * that say what they mean. `OptionFieldFromInternalSchema` converts from the internal representation.
 */

const ChoiceValueSchema = z.union([z.string(), z.number()])

const ChoiceSchema = z
	.object({
		value: ChoiceValueSchema.describe('The value stored when this choice is picked.').meta({ example: 1 }),
		label: z.string().describe('Display name of the choice.').meta({ example: 'Camera 1' }),
		disabled: z.boolean().describe('Whether the choice is shown but can not be picked.'),
	})
	.meta({ id: 'OptionFieldChoice' })
type Choice = z.infer<typeof ChoiceSchema>

const ColorPresetSchema = z
	.object({
		color: z.string().describe('The colour, as a CSS colour.').meta({ example: '#ff0000' }),
		label: z.string().nullable().describe('Display name of the colour.'),
	})
	.meta({ id: 'OptionFieldColorPreset' })

/** The properties every field has */
function baseShape<const TType extends string>(type: TType) {
	return {
		id: z
			.string()
			.describe('Option id, used as the key in the options of an action, a feedback or a style element.')
			.meta({ example: 'input' }),
		type: z.literal(type),
		label: z.string().describe('Display label of the field.').meta({ example: 'Input' }),
		description: z.string().nullable().describe('Longer description of the field, shown below it.'),
		tooltip: z.string().nullable().describe('Hint shown when hovering over the field.'),
	}
}

/** The properties of a field which holds a value */
function valueShape<const TType extends string, TValue extends z.ZodType<JsonValue>>(type: TType, value: TValue) {
	return {
		...baseShape(type),
		default: value.describe('The value of the field when it is added.'),
		supportsExpressions: z
			.boolean()
			.describe('Whether the value can be given as an expression, which is evaluated when it is used.'),
	}
}

const TextFieldSchema = z
	.object({
		...valueShape('text', z.string()),
		multiline: z.boolean().describe('Whether the text can span several lines.'),
		placeholder: z.string().nullable().describe('Text shown in the field while it is empty.'),
		minLength: z.number().nullable().describe('The fewest characters the value may have.'),
		pattern: z.string().nullable().describe('A regular expression the value must match.'),
		supportsVariables: z
			.boolean()
			.describe('Whether variables in the text, such as `$(internal:time_hms)`, are replaced.'),
	})
	.meta({ id: 'TextOptionField', description: 'A line or more of text.' })

const ExpressionFieldSchema = z
	.object(valueShape('expression', z.string()))
	.meta({ id: 'ExpressionOptionField', description: 'An expression, which is evaluated when it is used.' })

const NumberFieldSchema = z
	.object({
		...valueShape('number', z.number().nullable()),
		min: z.number().nullable().describe('The lowest value, or null for no lower limit.'),
		max: z.number().nullable().describe('The highest value, or null for no upper limit.'),
		step: z.number().nullable().describe('The amount the value goes up or down by when stepped.'),
		integer: z.boolean().describe('Whether the value must be a whole number.'),
		clampToRange: z
			.boolean()
			.describe('Whether a value outside of `min` and `max` is clamped to them, rather than rejected.'),
		allowAuto: z
			.boolean()
			.describe('Whether the value can be null, meaning "auto", leaving the choice of value to what uses it.'),
	})
	.meta({ id: 'NumberOptionField', description: 'A number.' })

const BooleanFieldSchema = z
	.object(valueShape('boolean', z.boolean()))
	.meta({ id: 'BooleanOptionField', description: 'On or off.' })

const ColorFieldSchema = z
	.object({
		...valueShape('color', z.union([z.string(), z.number()])),
		valueFormat: z
			.enum(['css', 'number'])
			.describe(
				'How the colour is stored: "css" is a CSS colour string, and "number" is 0xTTRRGGBB, where TT is the transparency: 0 (or left out) is opaque and 0xff is fully transparent. This is the inverse of the usual alpha byte.'
			),
		allowTransparency: z.boolean().describe('Whether the colour can be partly transparent.'),
		presets: z.array(ColorPresetSchema).describe('Colours offered for quick picking.'),
	})
	.meta({ id: 'ColorOptionField', description: 'A colour.' })

const SelectFieldSchema = z
	.object({
		...valueShape('select', ChoiceValueSchema),
		choices: z.array(ChoiceSchema).describe('The values to choose from.'),
		allowCustomValues: z.boolean().describe('Whether a value which is not one of the choices can be entered.'),
		customValuePattern: z.string().nullable().describe('A regular expression a custom value must match.'),
	})
	.meta({ id: 'SelectOptionField', description: 'One value, picked from a list.' })

const MultiSelectFieldSchema = z
	.object({
		...valueShape('multiSelect', z.array(ChoiceValueSchema)),
		choices: z.array(ChoiceSchema).describe('The values to choose from.'),
		minSelected: z.number().nullable().describe('The fewest values which must be picked.'),
		maxSelected: z.number().nullable().describe('The most values which may be picked.'),
		allowCustomValues: z.boolean().describe('Whether a value which is not one of the choices can be entered.'),
		customValuePattern: z.string().nullable().describe('A regular expression a custom value must match.'),
	})
	.meta({ id: 'MultiSelectOptionField', description: 'Any number of values, picked from a list.' })

const StaticTextFieldSchema = z
	.object({
		...baseShape('staticText'),
		text: z.string().describe('The text to show.'),
	})
	.meta({ id: 'StaticTextOptionField', description: 'Text shown to the user, which holds no value.' })

const VariableFieldSchema = z
	.object({
		...valueShape('variable', z.string().nullable()),
		includeLocalVariables: z.boolean().describe('Whether the local variables of the button can be picked.'),
	})
	.meta({ id: 'VariableOptionField', description: 'The name of a variable, such as `internal:time_hms`.' })

const CustomVariableFieldSchema = z
	.object({
		...valueShape('customVariable', z.string().nullable()),
		allowNone: z.boolean().describe('Whether no variable can be picked, as an empty string.'),
	})
	.meta({ id: 'CustomVariableOptionField', description: 'The name of a custom variable, without `custom:`.' })

const VariableValueFieldSchema = z
	.object(valueShape('variableValue', JsonValueSchema))
	.meta({ id: 'VariableValueOptionField', description: 'A value to give a variable, of any type.' })

const TimeFieldSchema = z
	.object(valueShape('time', z.string().nullable()))
	.meta({ id: 'TimeOptionField', description: 'A time of day.' })

const DateFieldSchema = z
	.object(valueShape('date', z.string().nullable()))
	.meta({ id: 'DateOptionField', description: 'A date.' })

const PageFieldSchema = z
	.object({
		...valueShape('page', z.union([z.number(), z.string()])),
		allowStartupPage: z.boolean().describe('Whether the startup page can be picked, as "startup".'),
		allowBackForward: z
			.boolean()
			.describe('Whether going back or forward through the page history can be picked, as "back" or "forward".'),
	})
	.meta({
		id: 'PageOptionField',
		description: 'A page, by number. 0 is the page of the button.',
	})

const TriggerFieldSchema = z
	.object({
		...valueShape('trigger', z.string().nullable()),
		allowCurrentTrigger: z
			.boolean()
			.describe('Whether the trigger running the action can be picked, as "self". Not on a button.'),
		allowCurrentTriggerRuns: z
			.boolean()
			.describe(
				'Whether the runs of the current trigger can be picked: "self" is every run but this one, "self:only-this-run" is this run, and "self:all-runs" every run.'
			),
	})
	.meta({ id: 'TriggerOptionField', description: 'A trigger, by id.' })

const TriggerCollectionFieldSchema = z
	.object(valueShape('triggerCollection', z.string().nullable()))
	.meta({ id: 'TriggerCollectionOptionField', description: 'A collection of triggers, by id.' })

const ConnectionFieldSchema = z
	.object({
		...valueShape('connection', z.array(z.string()).nullable()),
		multiple: z.boolean().describe('Whether more than one connection can be picked.'),
		allowAll: z.boolean().describe('Whether every connection can be picked at once, as "all".'),
		onlyWithActionRecording: z.boolean().describe('Whether only connections which can record actions are offered.'),
	})
	.meta({ id: 'ConnectionOptionField', description: 'One or more connections, by id.' })

const ConnectionCollectionFieldSchema = z
	.object(valueShape('connectionCollection', z.string().nullable()))
	.meta({ id: 'ConnectionCollectionOptionField', description: 'A collection of connections, by id.' })

const SurfaceFieldSchema = z
	.object({
		...valueShape('surface', z.string()),
		targets: z
			.enum(['groups', 'surfaces', 'groupsAndSurfaces'])
			.describe('Whether surface groups, single surfaces, or both can be picked.'),
		allowCurrentSurface: z
			.boolean()
			.describe('Whether the surface the button was pressed on can be picked, as "self".'),
	})
	.meta({ id: 'SurfaceOptionField', description: 'A surface or surface group, by id.' })

const RemoteSurfaceFieldSchema = z
	.object(valueShape('remoteSurface', z.string().nullable()))
	.meta({ id: 'RemoteSurfaceOptionField', description: 'A remote surface, by id.' })

const SurfaceIntegrationFieldSchema = z
	.object(valueShape('surfaceIntegration', z.string().nullable()))
	.meta({ id: 'SurfaceIntegrationOptionField', description: 'A surface integration, by id.' })

const ImageFieldSchema = z
	.object({
		...valueShape('image', z.string().nullable()),
		minSize: z
			.object({ width: z.number(), height: z.number() })
			.nullable()
			.describe('The smallest size of image, in pixels.'),
	})
	.meta({ id: 'ImageOptionField', description: 'An image, as a data url.' })

const RowsSchema = z.array(z.record(z.string(), JsonValueSchema))

const TableFieldBaseSchema = z.object(valueShape('table', RowsSchema))
type TableField = z.infer<typeof TableFieldBaseSchema> & { columns: OptionField[] }
const TableFieldSchema = TableFieldBaseSchema.extend({
	columns: z.array(z.lazy(() => OptionFieldSchema)).describe('The fields of each row, keyed by their ids.'),
}).meta({ id: 'TableOptionField', description: 'Rows of values, edited as a table.' })

const ListFieldBaseSchema = z.object({
	...valueShape('list', RowsSchema),
	minItems: z.number().nullable().describe('The fewest items the list may have.'),
})
type ListField = z.infer<typeof ListFieldBaseSchema> & { fields: OptionField[] }
const ListFieldSchema = ListFieldBaseSchema.extend({
	fields: z.array(z.lazy(() => OptionFieldSchema)).describe('The fields of each item, keyed by their ids.'),
}).meta({ id: 'ListOptionField', description: 'A list of items, each with the same fields.' })

const SimpleOptionFieldSchemas = [
	TextFieldSchema,
	ExpressionFieldSchema,
	NumberFieldSchema,
	BooleanFieldSchema,
	ColorFieldSchema,
	SelectFieldSchema,
	MultiSelectFieldSchema,
	StaticTextFieldSchema,
	VariableFieldSchema,
	CustomVariableFieldSchema,
	VariableValueFieldSchema,
	TimeFieldSchema,
	DateFieldSchema,
	PageFieldSchema,
	TriggerFieldSchema,
	TriggerCollectionFieldSchema,
	ConnectionFieldSchema,
	ConnectionCollectionFieldSchema,
	SurfaceFieldSchema,
	RemoteSurfaceFieldSchema,
	SurfaceIntegrationFieldSchema,
	ImageFieldSchema,
] as const

export type OptionField = z.infer<(typeof SimpleOptionFieldSchemas)[number]> | TableField | ListField

/**
 * An input field of an action, a feedback or a style element. The `type` says which properties it has, and what its
 * value is. A client should skip a field of a type it does not know, as more may be added.
 */
export const OptionFieldSchema: z.ZodType<OptionField> = z
	.discriminatedUnion('type', [...SimpleOptionFieldSchemas, TableFieldSchema, ListFieldSchema])
	.meta({
		id: 'OptionField',
		description:
			'An input field of an action, a feedback or a style element. The `type` says which properties it has, and what its value is. Skip a field of a type you do not know, as more may be added.',
	})

/** Fields which describe a value, and which only the web UI uses, such as how it lays them out, are left out */
function toOptionField(field: SomeCompanionInputField): OptionField {
	const base = {
		id: field.id,
		label: field.label,
		description: field.description ?? null,
		tooltip: field.tooltip ?? null,
	}
	const supportsExpressions = !field.disableAutoExpression

	switch (field.type) {
		case 'textinput':
			return {
				...base,
				type: 'text',
				default: field.default ?? '',
				supportsExpressions,
				multiline: !!field.multiline,
				placeholder: field.placeholder ?? null,
				minLength: field.minLength ?? null,
				pattern: field.regex ?? null,
				supportsVariables: !!field.useVariables,
			}
		case 'internal:keyboard-key':
			// A KeyboardEvent.code, which may be one the editor doesn't list. Unset is '', so no minLength is reported for
			// the default to break, but a value is still validated as required
			return {
				...base,
				type: 'text',
				default: field.default ?? '',
				supportsExpressions,
				multiline: false,
				placeholder: null,
				minLength: null,
				pattern: null,
				supportsVariables: false,
			}
		case 'expression':
			// The value is always an expression, so it can't be toggled to be one
			return { ...base, type: 'expression', default: field.default ?? '', supportsExpressions: false }
		case 'number':
			return {
				...base,
				type: 'number',
				default: field.default,
				supportsExpressions,
				min: field.min ?? null,
				max: field.max ?? null,
				step: field.step ?? null,
				integer: !!field.asInteger,
				clampToRange: !!field.clampValues,
				allowAuto: !!field.allowNull,
			}
		case 'checkbox':
			return { ...base, type: 'boolean', default: field.default, supportsExpressions }
		case 'colorpicker':
			return {
				...base,
				type: 'color',
				default: field.default,
				supportsExpressions,
				valueFormat: field.returnType === 'string' ? 'css' : 'number',
				allowTransparency: field.enableAlpha,
				presets: (field.presetColors ?? []).map(toColorPreset),
			}
		case 'dropdown':
			return {
				...base,
				type: 'select',
				default: field.default,
				supportsExpressions,
				choices: field.choices.map(toChoice),
				allowCustomValues: !!field.allowCustom,
				customValuePattern: field.regex ?? null,
			}
		case 'multidropdown':
			return {
				...base,
				type: 'multiSelect',
				default: field.default,
				supportsExpressions,
				choices: field.choices.map(toChoice),
				minSelected: field.minSelection ?? null,
				maxSelected: field.maxSelection ?? null,
				allowCustomValues: !!field.allowCustom,
				customValuePattern: field.regex ?? null,
			}
		case 'static-text':
			return { ...base, type: 'staticText', text: field.value }
		case 'internal:horizontal-alignment':
			return fixedSelect(base, field.default, supportsExpressions, [
				['left', 'Left'],
				['center', 'Center'],
				['right', 'Right'],
			])
		case 'internal:vertical-alignment':
			return fixedSelect(base, field.default, supportsExpressions, [
				['top', 'Top'],
				['center', 'Center'],
				['bottom', 'Bottom'],
			])
		case 'internal:text-styles':
			return {
				...base,
				type: 'multiSelect',
				default: field.default,
				supportsExpressions,
				choices: [
					choice('italic', 'Italic'),
					choice('underline', 'Underline'),
					choice('strikethrough', 'Strikethrough'),
				],
				minSelected: null,
				maxSelected: null,
				allowCustomValues: false,
				customValuePattern: null,
			}
		case 'internal:variable':
			return {
				...base,
				type: 'variable',
				default: null,
				supportsExpressions,
				includeLocalVariables: field.supportsLocal,
			}
		case 'custom-variable':
			return { ...base, type: 'customVariable', default: null, supportsExpressions, allowNone: false }
		case 'internal:custom_variable':
			return { ...base, type: 'customVariable', default: null, supportsExpressions, allowNone: !!field.includeNone }
		case 'internal:variable_value':
			return { ...base, type: 'variableValue', default: field.default, supportsExpressions }
		case 'internal:time':
			return { ...base, type: 'time', default: null, supportsExpressions }
		case 'internal:date':
			return { ...base, type: 'date', default: null, supportsExpressions }
		case 'internal:page':
			return {
				...base,
				type: 'page',
				default: field.default,
				supportsExpressions,
				allowStartupPage: field.includeStartup,
				allowBackForward: field.includeDirection,
			}
		case 'internal:trigger':
			return {
				...base,
				type: 'trigger',
				default: field.default ?? null,
				supportsExpressions,
				allowCurrentTrigger: !!field.includeSelf,
				allowCurrentTriggerRuns: field.includeSelf === 'abort',
			}
		case 'internal:trigger_collection':
			return { ...base, type: 'triggerCollection', default: field.default ?? null, supportsExpressions }
		case 'internal:connection_id':
			return {
				...base,
				type: 'connection',
				default: field.default ?? null,
				supportsExpressions,
				multiple: field.multiple,
				allowAll: !!field.includeAll,
				onlyWithActionRecording: !!field.filterActionsRecorder,
			}
		case 'internal:connection_collection':
			return { ...base, type: 'connectionCollection', default: field.default ?? null, supportsExpressions }
		case 'internal:surface_serial':
			return {
				...base,
				type: 'surface',
				default: field.default,
				supportsExpressions,
				targets: field.listMode === 'groups-and-surfaces' ? 'groupsAndSurfaces' : field.listMode,
				allowCurrentSurface: field.includeSelf,
			}
		case 'internal:outbound_surface_id':
			return { ...base, type: 'remoteSurface', default: null, supportsExpressions }
		case 'internal:surface_integration_id':
			return { ...base, type: 'surfaceIntegration', default: null, supportsExpressions }
		case 'internal:image-file':
			return {
				...base,
				type: 'image',
				default: field.default,
				supportsExpressions,
				minSize: field.min ?? null,
			}
		case 'internal:table':
			return {
				...base,
				type: 'table',
				default: field.default,
				supportsExpressions,
				columns: field.columns.map(toOptionField),
			}
		case 'internal:list':
			return {
				...base,
				type: 'list',
				default: field.default,
				supportsExpressions,
				minItems: field.minItems ?? null,
				fields: field.fields.map(toOptionField),
			}
		case 'secret-text':
		case 'bonjour-device':
		case 'button':
		case 'tls-trust':
			throw new Error(`A ${field.type} field is only for connection config`)
		default:
			assertNever(field)
			throw new Error(`Unknown field type ${(field as SomeCompanionInputField).type}`)
	}
}

function choice(value: string | number, label: string): Choice {
	return { value, label, disabled: false }
}

function toChoice(dropdownChoice: DropdownChoice): Choice {
	return { value: dropdownChoice.id, label: dropdownChoice.label, disabled: !!dropdownChoice.disabled }
}

function toColorPreset(preset: CompanionColorPresetValue): z.infer<typeof ColorPresetSchema> {
	return typeof preset === 'string' ? { color: preset, label: null } : { color: preset.color, label: preset.title }
}

function fixedSelect(
	base: Pick<OptionField, 'id' | 'label' | 'description' | 'tooltip'>,
	defaultValue: string,
	supportsExpressions: boolean,
	choices: [value: string, label: string][]
): z.input<typeof SelectFieldSchema> {
	return {
		...base,
		type: 'select',
		default: defaultValue,
		supportsExpressions,
		choices: choices.map(([value, label]) => choice(value, label)),
		allowCustomValues: false,
		customValuePattern: null,
	}
}

/**
 * Converts an internal input field to how the REST API describes it, checking the result. Parse with this when
 * building a response, and describe the response with {@link OptionFieldSchema}.
 */
export const OptionFieldFromInternalSchema = z.preprocess(
	(field: SomeCompanionInputField) => toOptionField(field),
	OptionFieldSchema
)
