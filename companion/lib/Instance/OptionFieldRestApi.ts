import type { JsonValue } from 'type-fest'
import z from 'zod'
import { ChildExecutionModeSchema, EXECUTION_MODE_LABELS } from '@companion-app/shared/Model/ActionExecutionMode.js'
import type { DropdownChoice } from '@companion-app/shared/Model/Common.js'
import {
	JsonValueSchema,
	TlsTrustValueSchema,
	type CompanionColorPresetValue,
	type IsVisibleUiFn,
	type SomeCompanionInputField,
} from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'

/*
 * The input fields of actions, feedbacks and style elements, and of connection config, as the REST API describes them.
 * This is not the internal representation: properties only the web UI or the internal module use are left out, and the
 * rest are given names that say what they mean. Both share the shapes of the field types they have in common, but are
 * separate unions, as config values can't be expressions and config has types of its own.
 * `OptionFieldFromInternalSchema` and `ConnectionConfigFieldFromInternalSchema` convert from the internal representation.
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

// Some modules use booleans, which are stored as-is in the config
const ConfigChoiceValueSchema = z.union([z.string(), z.number(), z.boolean()])

const ConfigChoiceSchema = z
	.object({
		value: ConfigChoiceValueSchema.describe('The value stored when this choice is picked.').meta({ example: 'auto' }),
		label: z.string().describe('Display name of the choice.').meta({ example: 'Auto' }),
		disabled: z.boolean().describe('Whether the choice is shown but can not be picked.'),
	})
	.meta({ id: 'ConnectionConfigFieldChoice' })

const ColorPresetSchema = z
	.object({
		color: z.string().describe('The colour, as a CSS colour.').meta({ example: '#ff0000' }),
		label: z.string().nullable().describe('Display name of the colour.'),
	})
	.meta({ id: 'OptionFieldColorPreset' })

const VISIBLE_WHEN_DESCRIPTION =
	'An expression which says whether the field is shown, reading the values of the other fields as `$(options:<id>)`. The field is shown while it is truthy, other than the strings "false" and "0", which hide it, and is shown if the expression fails. It is always shown when this is null. The visibility of a field of some older modules can not be described, and is given as null.'

/** The properties whose meaning depends on what the fields are of */
const OptionCommonShape = {
	id: z
		.string()
		.describe('Option id, used as the key in the options of an action, a feedback or a style element.')
		.meta({ example: 'input' }),
	visibleWhen: z
		.string()
		.nullable()
		.describe(
			`${VISIBLE_WHEN_DESCRIPTION} It only reads fields whose \`supportsExpressions\` is false, as the others can be expressions.`
		)
		.meta({ example: '$(options:mode) == "custom"' }),
}

const ConfigCommonShape = {
	id: z
		.string()
		.describe('Config field id, used as the key in the config, or the secrets for a `secret` field.')
		.meta({ example: 'host' }),
	visibleWhen: z.string().nullable().describe(VISIBLE_WHEN_DESCRIPTION).meta({ example: '!$(options:bonjourHost)' }),
}

/** The properties every field has */
function baseShape<const TType extends string>(
	common: typeof OptionCommonShape | typeof ConfigCommonShape,
	type: TType
) {
	return {
		...common,
		type: z.literal(type),
		label: z.string().describe('Display label of the field.').meta({ example: 'Input' }),
		description: z.string().nullable().describe('Longer description of the field, shown below it.'),
		tooltip: z.string().nullable().describe('Hint shown when hovering over the field.'),
	}
}

/** The properties of a field of an action, a feedback or a style element which holds a value */
function valueShape<const TType extends string, TValue extends z.ZodType<JsonValue>>(type: TType, value: TValue) {
	return {
		...baseShape(OptionCommonShape, type),
		// Older modules can leave it out, which leaves the value unset
		default: value
			.optional()
			.describe('The value of the field when it is added. Left out when there is none, and the value starts unset.'),
		supportsExpressions: z
			.boolean()
			.describe('Whether the value can be given as an expression, which is evaluated when it is used.'),
	}
}

/** The properties of a config field which holds a value */
function configValueShape<const TType extends string, TValue extends z.ZodType<JsonValue>>(type: TType, value: TValue) {
	return {
		...baseShape(ConfigCommonShape, type),
		// Older modules can leave it out, which leaves the value unset
		default: value
			.optional()
			.describe(
				'The value of the field when the connection is added. Left out when there is none, and the value starts unset.'
			),
	}
}

/* The properties of the types of field which actions, feedbacks, style elements and config have in common */

const TextShape = {
	multiline: z.boolean().describe('Whether the text can span several lines.'),
	placeholder: z.string().nullable().describe('Text shown in the field while it is empty.'),
	minLength: z.number().nullable().describe('The fewest characters the value may have.'),
	pattern: z.string().nullable().describe('A regular expression the value must match.'),
}

const NumberShape = {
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
}

const ColorShape = {
	valueFormat: z
		.enum(['css', 'number'])
		.describe(
			'How the colour is stored: "css" is a CSS colour string, and "number" is 0xTTRRGGBB, where TT is the transparency: 0 (or left out) is opaque and 0xff is fully transparent. This is the inverse of the usual alpha byte.'
		),
	allowTransparency: z.boolean().describe('Whether the colour can be partly transparent.'),
	presets: z.array(ColorPresetSchema).describe('Colours offered for quick picking.'),
}

const CustomValuesShape = {
	allowCustomValues: z.boolean().describe('Whether a value which is not one of the choices can be entered.'),
	customValuePattern: z.string().nullable().describe('A regular expression a custom value must match.'),
}

const MultiSelectShape = {
	minSelected: z.number().nullable().describe('The fewest values which must be picked.'),
	maxSelected: z.number().nullable().describe('The most values which may be picked.'),
	...CustomValuesShape,
}

const StaticTextShape = {
	text: z.string().describe('The text to show.'),
}

const TextFieldSchema = z
	.object({
		...valueShape('text', z.string()),
		...TextShape,
		supportsVariables: z
			.boolean()
			.describe('Whether variables in the text, such as `$(internal:time_hms)`, are replaced.'),
	})
	.meta({ id: 'TextOptionField', description: 'A line or more of text.' })

const ExpressionFieldSchema = z
	.object(valueShape('expression', z.string()))
	.meta({ id: 'ExpressionOptionField', description: 'An expression, which is evaluated when it is used.' })

const NumberFieldSchema = z
	.object({ ...valueShape('number', z.number().nullable()), ...NumberShape })
	.meta({ id: 'NumberOptionField', description: 'A number.' })

const BooleanFieldSchema = z
	.object(valueShape('boolean', z.boolean()))
	.meta({ id: 'BooleanOptionField', description: 'On or off.' })

const ColorFieldSchema = z
	.object({ ...valueShape('color', z.union([z.string(), z.number()])), ...ColorShape })
	.meta({ id: 'ColorOptionField', description: 'A colour.' })

const SelectFieldSchema = z
	.object({
		...valueShape('select', ChoiceValueSchema),
		choices: z.array(ChoiceSchema).describe('The values to choose from.'),
		...CustomValuesShape,
	})
	.meta({ id: 'SelectOptionField', description: 'One value, picked from a list.' })

const MultiSelectFieldSchema = z
	.object({
		...valueShape('multiSelect', z.array(ChoiceValueSchema)),
		choices: z.array(ChoiceSchema).describe('The values to choose from.'),
		...MultiSelectShape,
	})
	.meta({ id: 'MultiSelectOptionField', description: 'Any number of values, picked from a list.' })

const StaticTextFieldSchema = z
	.object({ ...baseShape(OptionCommonShape, 'staticText'), ...StaticTextShape })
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

const TextConfigFieldSchema = z
	.object({ ...configValueShape('text', z.string()), ...TextShape })
	.meta({ id: 'TextConnectionConfigField', description: 'A line or more of text.' })

const SecretConfigFieldSchema = z
	.object({
		...configValueShape('secret', z.string()),
		minLength: TextShape.minLength,
		pattern: TextShape.pattern,
	})
	.meta({
		id: 'SecretConnectionConfigField',
		description: 'Text which is kept secret, such as a password. Its value goes in the secrets, not the config.',
	})

const NumberConfigFieldSchema = z
	.object({ ...configValueShape('number', z.number().nullable()), ...NumberShape })
	.meta({ id: 'NumberConnectionConfigField', description: 'A number.' })

const BooleanConfigFieldSchema = z
	.object(configValueShape('boolean', z.boolean()))
	.meta({ id: 'BooleanConnectionConfigField', description: 'On or off.' })

const ColorConfigFieldSchema = z
	.object({ ...configValueShape('color', z.union([z.string(), z.number()])), ...ColorShape })
	.meta({ id: 'ColorConnectionConfigField', description: 'A colour.' })

const DynamicChoicesSchema = z
	.boolean()
	.describe(
		'Whether the connection provides the choices only while its config is open in the web UI. If so, `choices` may be empty or out of date, and any value is accepted.'
	)

const SelectConfigFieldSchema = z
	.object({
		...configValueShape('select', ConfigChoiceValueSchema),
		choices: z.array(ConfigChoiceSchema).describe('The values to choose from.'),
		dynamicChoices: DynamicChoicesSchema,
		...CustomValuesShape,
	})
	.meta({ id: 'SelectConnectionConfigField', description: 'One value, picked from a list.' })

const MultiSelectConfigFieldSchema = z
	.object({
		...configValueShape('multiSelect', z.array(ConfigChoiceValueSchema)),
		choices: z.array(ConfigChoiceSchema).describe('The values to choose from.'),
		dynamicChoices: DynamicChoicesSchema,
		...MultiSelectShape,
	})
	.meta({ id: 'MultiSelectConnectionConfigField', description: 'Any number of values, picked from a list.' })

const StaticTextConfigFieldSchema = z
	.object({ ...baseShape(ConfigCommonShape, 'staticText'), ...StaticTextShape })
	.meta({ id: 'StaticTextConnectionConfigField', description: 'Text shown to the user, which holds no value.' })

const BonjourDeviceConfigFieldSchema = z
	.object({
		...configValueShape('bonjourDevice', z.null()),
		valueFormat: z
			.enum(['address', 'service'])
			.describe(
				'The format of the value: "address" is a `host:port` string, and "service" is the service as it was when picked: an object of `name`, `fqdn`, `hostname`, `type`, `protocol` ("tcp" or "udp"), `host`, `port` and `txt` (a record of strings).'
			),
	})
	.meta({ id: 'BonjourDeviceConnectionConfigField', description: 'A device found on the network with Bonjour.' })

const ButtonConfigFieldSchema = z
	.object({
		...baseShape(ConfigCommonShape, 'button'),
		disabledWhileDirty: z
			.boolean()
			.describe('Whether the button is disabled while the config has unsaved changes, as it acts on the saved config.'),
	})
	.meta({
		id: 'ButtonConnectionConfigField',
		description:
			'A button the connection handles while its config is open in the web UI. It holds no value, and can not be pressed from the API.',
	})

const TlsTrustValueRestSchema = TlsTrustValueSchema.meta({
	id: 'TlsTrustValue',
	description:
		'Which TLS certificates the connection accepts: { mode: "verify" } for only those which pass normal verification, { mode: "any" } for any (insecure), or { mode: "pinned", publicKey, fingerprint } to also accept the certificate with that public key, with the SHA-256 of the public key and of the certificate as lowercase hex.',
})

const TlsTrustConfigFieldSchema = z
	.object(configValueShape('tlsTrust', TlsTrustValueRestSchema))
	.meta({ id: 'TlsTrustConnectionConfigField', description: 'Which TLS certificates the connection accepts.' })

/**
 * A config field of a connection. The `type` says which properties it has, and what its value is. A client should skip
 * a field of a type it does not know, as more may be added.
 */
export const ConnectionConfigFieldSchema = z
	.discriminatedUnion('type', [
		TextConfigFieldSchema,
		SecretConfigFieldSchema,
		NumberConfigFieldSchema,
		BooleanConfigFieldSchema,
		ColorConfigFieldSchema,
		SelectConfigFieldSchema,
		MultiSelectConfigFieldSchema,
		StaticTextConfigFieldSchema,
		BonjourDeviceConfigFieldSchema,
		ButtonConfigFieldSchema,
		TlsTrustConfigFieldSchema,
	])
	.meta({
		id: 'ConnectionConfigField',
		description:
			'A config field of a connection. The `type` says which properties it has, and what its value is. Skip a field of a type you do not know, as more may be added.',
	})
export type ConnectionConfigField = z.infer<typeof ConnectionConfigFieldSchema>

type InternalField<TType extends SomeCompanionInputField['type']> = Extract<SomeCompanionInputField, { type: TType }>

function toBase(field: SomeCompanionInputField) {
	return {
		id: field.id,
		label: field.label,
		description: field.description ?? null,
		tooltip: field.tooltip ?? null,
		visibleWhen: toVisibleWhen(field.isVisibleUi),
	}
}

/** Only the expression form can be described. The function form, of older modules, is JS run in the web UI */
function toVisibleWhen(isVisible: IsVisibleUiFn | undefined): string | null {
	if (!isVisible) return null
	switch (isVisible.type) {
		case 'expression':
			return isVisible.fn
		case 'function':
			return null
		default:
			assertNever(isVisible.type)
			return null
	}
}

function toTextProps(field: InternalField<'textinput'>) {
	return {
		multiline: !!field.multiline,
		placeholder: field.placeholder ?? null,
		minLength: field.minLength ?? null,
		pattern: field.regex ?? null,
	}
}

function toNumberProps(field: InternalField<'number'>) {
	return {
		min: field.min ?? null,
		max: field.max ?? null,
		step: field.step ?? null,
		integer: !!field.asInteger,
		clampToRange: !!field.clampValues,
		allowAuto: !!field.allowNull,
	}
}

function toColorProps(field: InternalField<'colorpicker'>) {
	return {
		valueFormat: field.returnType === 'string' ? ('css' as const) : ('number' as const),
		allowTransparency: field.enableAlpha,
		presets: (field.presetColors ?? []).map(toColorPreset),
	}
}

function toMultiSelectProps(field: InternalField<'multidropdown'>) {
	return {
		minSelected: field.minSelection ?? null,
		maxSelected: field.maxSelection ?? null,
		allowCustomValues: !!field.allowCustom,
		customValuePattern: field.regex ?? null,
	}
}

/** Fields which describe a value, and which only the web UI uses, such as how it lays them out, are left out */
function toOptionField(field: SomeCompanionInputField): OptionField {
	const base = toBase(field)
	const supportsExpressions = !field.disableAutoExpression

	switch (field.type) {
		case 'textinput':
			return {
				...base,
				type: 'text',
				default: field.default ?? '',
				supportsExpressions,
				...toTextProps(field),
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
			return { ...base, type: 'number', default: field.default, supportsExpressions, ...toNumberProps(field) }
		case 'checkbox':
			return { ...base, type: 'boolean', default: field.default, supportsExpressions }
		case 'colorpicker':
			return { ...base, type: 'color', default: field.default, supportsExpressions, ...toColorProps(field) }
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
		case 'internal:execution_mode':
			return fixedSelect(
				base,
				field.default,
				supportsExpressions,
				ChildExecutionModeSchema.options.map((mode) => [mode, EXECUTION_MODE_LABELS[mode]])
			)
		case 'multidropdown':
			return {
				...base,
				type: 'multiSelect',
				default: field.default,
				supportsExpressions,
				choices: field.choices.map(toChoice),
				...toMultiSelectProps(field),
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

/** As {@link toOptionField}, for the fields a connection's config can have */
function toConnectionConfigField(field: SomeCompanionInputField): ConnectionConfigField {
	const base = toBase(field)

	switch (field.type) {
		case 'textinput':
			return { ...base, type: 'text', default: field.default ?? '', ...toTextProps(field) }
		case 'secret-text':
			return {
				...base,
				type: 'secret',
				default: field.default ?? '',
				minLength: field.minLength ?? null,
				pattern: field.regex ?? null,
			}
		case 'number':
			return { ...base, type: 'number', default: field.default, ...toNumberProps(field) }
		case 'checkbox':
			return { ...base, type: 'boolean', default: field.default }
		case 'colorpicker':
			return { ...base, type: 'color', default: field.default, ...toColorProps(field) }
		case 'dropdown':
			return {
				...base,
				type: 'select',
				default: field.default,
				choices: field.choices.map(toChoice),
				dynamicChoices: !!field.dynamicChoices,
				// Dynamic choices are validated as if custom values were allowed
				allowCustomValues: !!field.allowCustom || !!field.dynamicChoices,
				customValuePattern: field.regex ?? null,
			}
		case 'multidropdown': {
			const props = toMultiSelectProps(field)
			return {
				...base,
				type: 'multiSelect',
				default: field.default,
				choices: field.choices.map(toChoice),
				dynamicChoices: !!field.dynamicChoices,
				...props,
				// Dynamic choices are validated as if custom values were allowed
				allowCustomValues: props.allowCustomValues || !!field.dynamicChoices,
			}
		}
		case 'static-text':
			return { ...base, type: 'staticText', text: field.value }
		case 'bonjour-device':
			return { ...base, type: 'bonjourDevice', default: null, valueFormat: field.valueFormat }
		case 'button':
			// pressState is left out: the api has no config panel session, so it would always be 'unavailable'
			return { ...base, type: 'button', disabledWhileDirty: field.disabledWhileDirty }
		case 'tls-trust':
			// untrustedCertificate is left out: it is only for the user to approve in the config panel
			return { ...base, type: 'tlsTrust', default: field.default ?? { mode: 'verify' } }
		case 'expression':
		case 'internal:horizontal-alignment':
		case 'internal:vertical-alignment':
		case 'internal:text-styles':
		case 'internal:variable':
		case 'custom-variable':
		case 'internal:custom_variable':
		case 'internal:variable_value':
		case 'internal:time':
		case 'internal:date':
		case 'internal:page':
		case 'internal:trigger':
		case 'internal:trigger_collection':
		case 'internal:connection_id':
		case 'internal:connection_collection':
		case 'internal:surface_serial':
		case 'internal:outbound_surface_id':
		case 'internal:surface_integration_id':
		case 'internal:image-file':
		case 'internal:table':
		case 'internal:list':
		case 'internal:keyboard-key':
		case 'internal:execution_mode':
			throw new Error(`A ${field.type} field can't be in connection config`)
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
	base: Pick<OptionField, 'id' | 'label' | 'description' | 'tooltip' | 'visibleWhen'>,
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

/**
 * Converts an internal config field of a connection to how the REST API describes it, checking the result. Parse with
 * this when building a response, and describe the response with {@link ConnectionConfigFieldSchema}.
 */
export const ConnectionConfigFieldFromInternalSchema = z.preprocess(
	(field: SomeCompanionInputField) => toConnectionConfigField(field),
	ConnectionConfigFieldSchema
)
