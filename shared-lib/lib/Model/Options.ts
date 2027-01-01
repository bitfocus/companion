import type { JsonValue } from 'type-fest'
import z from 'zod'
import { BANNED_PROPS } from '@companion-app/expressions'
import type { CompanionOptionValues, CompanionPresetOptionValues } from '@companion-module/host'
import { ALL_CONTROL_ID_KINDS, type ControlIdKind } from '../ControlId.js'
import { assertNever } from '../Util.js'
import { ChildExecutionModeSchema } from './ActionExecutionMode.js'
import type { DropdownChoice } from './Common.js'

/** Any JSON value */
export const JsonValueSchema: z.ZodType<JsonValue> = z.json()
// Registered rather than `.meta()`, which would name a copy, not the schema that `z.json()` recurses through
z.globalRegistry.add(JsonValueSchema, { id: 'JsonValue' })

export const JsonObjectSchema = z.record(z.string(), JsonValueSchema.optional())

/** An expression, which is the same whatever the kind of value it is for */
const ExpressionSchema = z
	.object({
		value: z.string(),
		isExpression: z.literal(true),
	})
	.meta({ id: 'Expression' })

export function createExpressionOrValueSchema<T extends JsonValue | undefined>(
	schema: z.ZodType<T>
): z.ZodType<ExpressionOrValue<T>> {
	return z.union([
		z.object({
			value: schema,
			isExpression: z.literal(false),
		}),
		ExpressionSchema,
	])
}
// The common kinds of value, named so that a JSON schema describes each once rather than at every use
export const ExpressionOrJsonValueSchema = createExpressionOrValueSchema(JsonValueSchema.optional()).meta({
	id: 'ExpressionOrJsonValue',
})
export const ExpressionOrNumberSchema = createExpressionOrValueSchema(z.number()).meta({ id: 'ExpressionOrNumber' })
export const ExpressionOrStringSchema = createExpressionOrValueSchema(z.string()).meta({ id: 'ExpressionOrString' })
export const ExpressionOrBooleanSchema = createExpressionOrValueSchema(z.boolean()).meta({ id: 'ExpressionOrBoolean' })
/** A colour, as a number or a css string */
export const ExpressionOrColorSchema = createExpressionOrValueSchema(z.union([z.number(), z.string()])).meta({
	id: 'ExpressionOrColor',
})

export const ExpressionableOptionsObjectSchema: z.ZodType<ExpressionableOptionsObject> = z.record(
	z.string(),
	ExpressionOrJsonValueSchema.optional()
)

export const CompanionColorPresetValueSchema = z
	.union([
		z.string(),
		z.object({
			color: z.string(),
			title: z.string(),
		}),
	])
	.meta({ id: 'ColorPreset' })
export type CompanionColorPresetValue = z.infer<typeof CompanionColorPresetValueSchema>

export enum CompanionFieldVariablesSupport {
	/** Uses the internal parser, and supports all the features */
	InternalParser = 'internalParser',
	/** Old style parsing, with limited local variables */
	LocalVariables = 'local',
	/** Old style parsing, with no local variables */
	Basic = 'basic',
}

// The id DropdownChoice is taken, by the satellite protocol's schema
export const DropdownChoiceSchema: z.ZodType<DropdownChoice> = z
	.object({
		id: z.union([z.string(), z.number()]),
		label: z.string(),
		disabled: z.boolean().optional(),
	})
	.meta({ id: 'InputFieldChoice' })

export const IsVisibleUiFnSchema = z
	.object({
		type: z.enum(['function', 'expression']),
		fn: z.string(),
		data: z.any().optional(),
	})
	.meta({ id: 'IsVisibleUiFn' })
export type IsVisibleUiFn = z.infer<typeof IsVisibleUiFnSchema>

export const ContextVariableResolutionSchema = z
	.discriminatedUnion('type', [
		z.object({ type: z.literal('localVariable'), locationFieldId: z.string(), nameFieldId: z.string() }),
		z.object({ type: z.literal('pageVariable'), pageFieldId: z.string(), nameFieldId: z.string() }),
		z.object({ type: z.literal('customVariable'), nameFieldId: z.string() }),
	])
	.meta({ id: 'ContextVariableResolution' })
export type ContextVariableResolution = z.infer<typeof ContextVariableResolutionSchema>

const ControlIdKindSchema = z.enum(ALL_CONTROL_ID_KINDS).meta({ id: 'ControlIdKind' })

/**
 * The properties shared by every input field, except for `type`, `default` and `defaultForControlType`
 */
const CompanionInputFieldCommonShape = {
	/** The unique id of this input field within the input group */
	id: z.string(),
	/** The label of the field */
	label: z.string(),
	/** A hover tooltip for this field */
	tooltip: z.string().optional(),
	/** A description for this field */
	description: z.string().optional(),
	/** A description for this field when in expression mode. This will replace the normal description */
	expressionDescription: z.string().optional(),

	isVisibleUi: IsVisibleUiFnSchema.optional(),

	/** For connection config */
	width: z.number().optional(),

	/**
	 * Whether to disable support for toggling this field to be an expression
	 * Note: This is only available for internal connections
	 */
	disableAutoExpression: z.boolean().optional(),

	/**
	 * Whether to allow 'invalid' values to be passed to the module when an expression is used in this field.
	 * If false, the default value will be used instead.
	 */
	allowInvalidValues: z.boolean().optional(),

	/**
	 * If true, this field is skipped during the standard parseEntityOptions pass.
	 * The action handler must parse the raw value itself via action.rawEntity.rawOptions using an enhanced parser.
	 * Only valid for internal actions that need runtime context (e.g. current variable value) before parsing.
	 */
	deferParsing: z.boolean().optional(),

	/**
	 * Describes which sibling option fields identify the target variable for a deferred-parsing
	 * field. Drives both the variable picker (showing $(this:current)) and the live expression preview.
	 * Only valid alongside deferParsing: true.
	 */
	contextVariableResolution: ContextVariableResolutionSchema.optional(),

	/**
	 * Disable this field when the entity is on one of the given kinds of control, as it has no meaning there.
	 * It is hidden in the editor, and parsed as its `defaultForControlType` (or `default`) instead of its value.
	 * Only available for internal connections
	 */
	disabledForControlTypes: z.array(ControlIdKindSchema).optional(),
}

/**
 * Build the properties of a field relating to its default value
 * @param valueSchema The schema of a value of the field (excluding `undefined`)
 * @param required Whether the default value is required
 */
function defaultShape<TValue extends z.ZodType<JsonValue>, TRequired extends boolean>(
	valueSchema: TValue,
	required: TRequired
) {
	return {
		/** The default value */
		default: (required ? valueSchema : valueSchema.optional()) as TRequired extends true
			? TValue
			: z.ZodOptional<TValue>,
		/**
		 * Replaces `default` when creating an entity on the given kinds of control, eg a trigger has no grid location.
		 * Only available for internal connections
		 */
		defaultForControlType: z.partialRecord(ControlIdKindSchema, valueSchema).optional(),
	}
}

/**
 * Build the properties shared by every input field
 * @param type The type of the field
 * @param valueSchema The schema of a value of the field (excluding `undefined`)
 * @param required Whether the default value is required
 */
function fieldShape<const TType extends string, TValue extends z.ZodType<JsonValue>, TRequired extends boolean>(
	type: TType,
	valueSchema: TValue,
	required: TRequired
) {
	return {
		...CompanionInputFieldCommonShape,
		/** The type of this input field */
		type: z.literal(type),
		...defaultShape(valueSchema, required),
	}
}

/**
 * The base of every input field. `default` is required unless `TDefault` includes `undefined`
 * @typeParam TDefault - the type of the field's `default` value, `undefined` for fields without one
 */
export type CompanionInputFieldBaseExtended<TDefault extends JsonValue | undefined> = z.infer<
	z.ZodObject<typeof CompanionInputFieldCommonShape>
> & {
	/**
	 * Replaces `default` when creating an entity on the given kinds of control, eg a trigger has no grid location.
	 * Only available for internal connections
	 */
	defaultForControlType?: Partial<Record<ControlIdKind, Exclude<TDefault, undefined>>>
} & (undefined extends TDefault
		? {
				/** The default value */
				default?: TDefault
			}
		: {
				/** The default value */
				default: TDefault
			})

/** A field without a value */
const NoValueSchema = z.never() as unknown as z.ZodType<never>

const DropdownChoiceIdSchema = z.union([z.string(), z.number()])

export const InternalInputFieldTimeSchema = z.object(fieldShape('internal:time', NoValueSchema, false))
export type InternalInputFieldTime = z.infer<typeof InternalInputFieldTimeSchema>

export const InternalInputFieldDateSchema = z.object(fieldShape('internal:date', NoValueSchema, false))
export type InternalInputFieldDate = z.infer<typeof InternalInputFieldDateSchema>

export const InternalInputFieldVariableSchema = z.object({
	...fieldShape('internal:variable', NoValueSchema, false),
	supportsLocal: z.boolean(),
})
export type InternalInputFieldVariable = z.infer<typeof InternalInputFieldVariableSchema>

export const InternalInputFieldCustomVariableSchema = z.object({
	...fieldShape('internal:custom_variable', NoValueSchema, false),
	includeNone: z.boolean().optional(),
})
export type InternalInputFieldCustomVariable = z.infer<typeof InternalInputFieldCustomVariableSchema>

export const InternalInputFieldVariableValueSchema = z.object(
	fieldShape('internal:variable_value', JsonValueSchema, true)
)
export type InternalInputFieldVariableValue = z.infer<typeof InternalInputFieldVariableValueSchema>

export const InternalInputFieldTriggerSchema = z.object({
	...fieldShape('internal:trigger', z.string(), false),
	includeSelf: z.union([z.boolean(), z.literal('abort')]).optional(),
})
export type InternalInputFieldTrigger = z.infer<typeof InternalInputFieldTriggerSchema>

export const InternalInputFieldTriggerCollectionSchema = z.object(
	fieldShape('internal:trigger_collection', z.string(), false)
)
export type InternalInputFieldTriggerCollection = z.infer<typeof InternalInputFieldTriggerCollectionSchema>

export const InternalInputFieldConnectionCollectionSchema = z.object(
	fieldShape('internal:connection_collection', z.string(), false)
)
export type InternalInputFieldConnectionCollection = z.infer<typeof InternalInputFieldConnectionCollectionSchema>

export const InternalInputFieldConnectionIdSchema = z.object({
	...fieldShape('internal:connection_id', z.array(z.string()), false),
	multiple: z.boolean(),
	includeAll: z.boolean().optional(),
	filterActionsRecorder: z.boolean().optional(),
})
export type InternalInputFieldConnectionId = z.infer<typeof InternalInputFieldConnectionIdSchema>

export const InternalInputFieldSurfaceSerialSchema = z.object({
	...fieldShape('internal:surface_serial', z.string(), true),
	includeSelf: z.boolean(),
	/**
	 * Which entries to offer in the picker:
	 * - `groups`: surface groups only (group-level actions, e.g. lock, set page)
	 * - `surfaces`: individual surfaces only (per-surface actions where a group makes no sense)
	 * - `groups-and-surfaces`: both, so either a whole group or a single surface can be targeted
	 */
	listMode: z.enum(['groups', 'surfaces', 'groups-and-surfaces']),
})
export type InternalInputFieldSurfaceSerial = z.infer<typeof InternalInputFieldSurfaceSerialSchema>

export const InternalInputFieldOutboundSurfaceIdSchema = z.object(
	fieldShape('internal:outbound_surface_id', NoValueSchema, false)
)
export type InternalInputFieldOutboundSurfaceId = z.infer<typeof InternalInputFieldOutboundSurfaceIdSchema>

export const InternalInputFieldSurfaceIntegrationIdSchema = z.object(
	fieldShape('internal:surface_integration_id', NoValueSchema, false)
)
export type InternalInputFieldSurfaceIntegrationId = z.infer<typeof InternalInputFieldSurfaceIntegrationIdSchema>

export const InternalInputFieldPageSchema = z.object({
	...fieldShape('internal:page', z.number(), true),
	includeStartup: z.boolean(),
	includeDirection: z.boolean(),
})
export type InternalInputFieldPage = z.infer<typeof InternalInputFieldPageSchema>

export const InternalInputFieldHorizontalAlignmentSchema = z.object(
	fieldShape('internal:horizontal-alignment', z.enum(['left', 'center', 'right']), true)
)
export type InternalInputFieldHorizontalAlignment = z.infer<typeof InternalInputFieldHorizontalAlignmentSchema>

export const InternalInputFieldVerticalAlignmentSchema = z.object(
	fieldShape('internal:vertical-alignment', z.enum(['top', 'center', 'bottom']), true)
)
export type InternalInputFieldVerticalAlignment = z.infer<typeof InternalInputFieldVerticalAlignmentSchema>

export const InternalInputFieldTextStylesSchema = z.object(
	fieldShape('internal:text-styles', z.array(z.enum(['italic', 'underline', 'strikethrough'])), true)
)
export type InternalInputFieldTextStyles = z.infer<typeof InternalInputFieldTextStylesSchema>

export const InternalInputFieldPngImageSchema = z.object({
	...fieldShape('internal:image-file', z.string().nullable(), true),
	/** Minimum image dimensions */
	min: z.object({ width: z.number(), height: z.number() }).optional(),
})
export type InternalInputFieldPngImage = z.infer<typeof InternalInputFieldPngImageSchema>

/** A key on the keyboard, as its `KeyboardEvent.code` (the physical key, whatever the layout) */
export const InternalInputFieldKeyboardKeySchema = z.object(
	fieldShape('internal:keyboard-key', z.string().nullable(), true)
)
export type InternalInputFieldKeyboardKey = z.infer<typeof InternalInputFieldKeyboardKeySchema>

/** How the actions in the entity's child groups are run, see {@link ChildExecutionModeSchema} */
export const InternalInputFieldExecutionModeSchema = z.object(
	fieldShape('internal:execution_mode', ChildExecutionModeSchema, true)
)
export type InternalInputFieldExecutionMode = z.infer<typeof InternalInputFieldExecutionModeSchema>

const TableRowSchema = z.record(z.string(), JsonValueSchema)

const InternalInputFieldTableBaseSchema = z.object(fieldShape('internal:table', z.array(TableRowSchema), true))
export type InternalInputFieldTable = z.infer<typeof InternalInputFieldTableBaseSchema> & {
	columns: SomeCompanionInputField[]
}
export const InternalInputFieldTableSchema = InternalInputFieldTableBaseSchema.extend({
	columns: z.array(z.lazy(() => SomeCompanionInputFieldSchema)),
})

const InternalInputFieldListBaseSchema = z.object({
	...fieldShape('internal:list', z.array(TableRowSchema), true),
	addLabel: z.string().optional(),
	minItems: z.number().optional(),
})
export type InternalInputFieldList = z.infer<typeof InternalInputFieldListBaseSchema> & {
	fields: SomeCompanionInputField[]
}
export const InternalInputFieldListSchema = InternalInputFieldListBaseSchema.extend({
	fields: z.array(z.lazy(() => SomeCompanionInputFieldSchema)),
})

export const CompanionInputFieldStaticTextExtendedSchema = z.object({
	...fieldShape('static-text', NoValueSchema, false),
	value: z.string(),
})
export type CompanionInputFieldStaticTextExtended = z.infer<typeof CompanionInputFieldStaticTextExtendedSchema>

export const CompanionInputFieldColorExtendedSchema = z.object({
	...fieldShape('colorpicker', z.union([z.string(), z.number()]), true),
	enableAlpha: z.boolean(),
	returnType: z.enum(['string', 'number']),
	presetColors: z.array(CompanionColorPresetValueSchema).optional(),
})
export type CompanionInputFieldColorExtended = z.infer<typeof CompanionInputFieldColorExtendedSchema>

/**
 * Default expression-mode hint for a color field. Any color field accepts either form and normalizes it to
 * the field's returnType, so the guidance is the same regardless of returnType.
 */
export const DEFAULT_COLOR_EXPRESSION_DESCRIPTION =
	"Return a color number (e.g. 16711680 or 0xff0000) or a css color string (e.g. '#ff0000' or 'rgb(255, 0, 0))'"

/**
 * The default expression-mode hint for a color field, or undefined for non-color fields.
 */
export function colorFieldExpressionHint(field: SomeCompanionInputField): string | undefined {
	return field.type === 'colorpicker' ? DEFAULT_COLOR_EXPRESSION_DESCRIPTION : undefined
}

export const CompanionInputFieldTextInputExtendedSchema = z.object({
	...fieldShape('textinput', z.string(), false),

	minLength: z.number().optional(),

	regex: z.string().optional(),

	useVariables: z.enum(CompanionFieldVariablesSupport).optional(),

	placeholder: z.string().optional(),
	multiline: z.boolean().optional(),

	/**
	 * Internal use only: disable the sanitisation and validation rules defined above, and allow any value to be passed to the execution
	 * This is so that expression results don't get mangled
	 */
	disableSanitisation: z.boolean().optional(),

	/**
	 * Internal use only: when a `$(...)` variable reference is pasted into this field (in value mode), unwrap it to
	 * just the inner name. Set to a namespace (e.g. `local`) to also strip a matching `namespace:` prefix, so pasting
	 * `$(local:foo)` yields `foo`. Used by the local/page variable name fields.
	 */
	unwrapPastedVariableNamespace: z.string().optional(),
})
export type CompanionInputFieldTextInputExtended = z.infer<typeof CompanionInputFieldTextInputExtendedSchema>

export const CompanionInputFieldExpressionExtendedSchema = z.object(fieldShape('expression', z.string(), false))
export type CompanionInputFieldExpressionExtended = z.infer<typeof CompanionInputFieldExpressionExtendedSchema>

export const CompanionInputFieldDropdownExtendedSchema = z.object({
	...fieldShape('dropdown', DropdownChoiceIdSchema, true),
	choices: z.array(DropdownChoiceSchema),
	allowCustom: z.boolean().optional(),
	regex: z.string().optional(),
	/**
	 * Config fields only: the choices come from the connection while a config panel is open. 'waiting' until it has
	 * provided them, then 'ready'. The value is validated as if allowCustom were set. Default: static choices
	 */
	dynamicChoices: z.enum(['waiting', 'ready']).optional(),
})
export type CompanionInputFieldDropdownExtended = z.infer<typeof CompanionInputFieldDropdownExtendedSchema>

export const CompanionInputFieldMultiDropdownExtendedSchema = z.object({
	...fieldShape('multidropdown', z.array(DropdownChoiceIdSchema), true),
	/** The possible choices */
	choices: z.array(DropdownChoiceSchema),
	/** The minimum number of selected values */
	minSelection: z.number().optional(),
	/** The maximum number of selected values */
	maxSelection: z.number().optional(),
	/**
	 * If true, the ui should sort the selected values by the order they appear in the choices array
	 * Any custom values will be sorted alphabetically at the end of the list
	 */
	sortSelection: z.boolean().optional(),

	allowCustom: z.boolean().optional(),
	regex: z.string().optional(),
	/**
	 * Config fields only: the choices come from the connection while a config panel is open. 'waiting' until it has
	 * provided them, then 'ready'. The value is validated as if allowCustom were set. Default: static choices
	 */
	dynamicChoices: z.enum(['waiting', 'ready']).optional(),
})
export type CompanionInputFieldMultiDropdownExtended = z.infer<typeof CompanionInputFieldMultiDropdownExtendedSchema>

export const CompanionInputFieldNumberExtendedSchema = z.object({
	...fieldShape('number', z.number().nullable(), true),
	/**
	 * The minimum value to allow
	 * Note: values may not conform to this
	 * `undefined` means no lower limit.
	 */
	min: z.number().optional(),
	/**
	 * The maximum value to allow
	 * Note: values may not conform to this
	 * `undefined` means no upper limit.
	 */
	max: z.number().optional(),
	/** The stepping of the arrows */
	step: z.number().optional(),
	/** Whether to show a slider for the input */
	range: z.boolean().optional(),
	/** When true, show the min value as a visual -∞ when value <= min */
	showMinAsNegativeInfinity: z.boolean().optional(),
	/** When true, show the max value as a visual ∞ when value >= max */
	showMaxAsPositiveInfinity: z.boolean().optional(),

	/** When value validation occurs, clamp values to the min/max instead of rejecting them as invalid */
	clampValues: z.boolean().optional(),
	/** Whether to only allow integer values */
	asInteger: z.boolean().optional(),
	/**
	 * When true, the field can be cleared to `null`, shown in the UI as "auto". The consumer decides what
	 * "auto" resolves to. Requires the value type to permit `null`. A `null` default is only valid with this set.
	 */
	allowNull: z.boolean().optional(),
})
export type CompanionInputFieldNumberExtended = z.infer<typeof CompanionInputFieldNumberExtendedSchema>

export const CompanionInputFieldCheckboxExtendedSchema = z.object({
	...fieldShape('checkbox', z.boolean(), true),
	/** Display as a toggle */
	displayToggle: z.boolean().optional(),
})
export type CompanionInputFieldCheckboxExtended = z.infer<typeof CompanionInputFieldCheckboxExtendedSchema>

export const CompanionInputFieldCustomVariableExtendedSchema = z.object(
	fieldShape('custom-variable', NoValueSchema, false)
)
export type CompanionInputFieldCustomVariableExtended = z.infer<typeof CompanionInputFieldCustomVariableExtendedSchema>

/** The value of a `bonjour-device` field with `valueFormat: 'service'`: the service when the user selected it */
export const BonjourDeviceServiceValueSchema = z.object({
	name: z.string(),
	fqdn: z.string().nullable(),
	hostname: z.string().nullable(),
	type: z.string(),
	protocol: z.enum(['tcp', 'udp']),
	host: z.string(),
	port: z.number(),
	txt: z.record(z.string(), z.string()),
})
export type BonjourDeviceServiceValue = z.infer<typeof BonjourDeviceServiceValueSchema>

export const CompanionInputFieldBonjourDeviceExtendedSchema = z.object({
	...fieldShape('bonjour-device', NoValueSchema, false),
	/** The format of the value: a `host:port` string, or a {@link BonjourDeviceServiceValue} */
	valueFormat: z.enum(['address', 'service']),
	/** 'service' only. Gives the identity of a service, to dedupe and match the value. Default: the fqdn */
	identityExpression: z.string().optional(),
	/** 'service' only. Gives the label of a choice. Default: `name (host:port)` */
	labelExpression: z.string().optional(),
})
export type CompanionInputFieldBonjourDeviceExtended = z.infer<typeof CompanionInputFieldBonjourDeviceExtendedSchema>

export const CompanionInputFieldSecretExtendedSchema = z.object({
	...fieldShape('secret-text', z.string(), false),
	/**
	 * Whether a value is required
	 */
	minLength: z.number().optional(),

	regex: z.string().optional(),
})
export type CompanionInputFieldSecretExtended = z.infer<typeof CompanionInputFieldSecretExtendedSchema>

/** The input fields available to modules */
export const ExtendedInputFieldSchemas = [
	CompanionInputFieldStaticTextExtendedSchema,
	CompanionInputFieldColorExtendedSchema,
	CompanionInputFieldTextInputExtendedSchema,
	CompanionInputFieldExpressionExtendedSchema,
	CompanionInputFieldDropdownExtendedSchema,
	CompanionInputFieldMultiDropdownExtendedSchema,
	CompanionInputFieldNumberExtendedSchema,
	CompanionInputFieldCheckboxExtendedSchema,
	CompanionInputFieldCustomVariableExtendedSchema,
] as const
export type ExtendedInputField = z.infer<(typeof ExtendedInputFieldSchemas)[number]>

/** The input fields a module can give a local variable of a preset, for the user to edit it with */
export const PresetLocalVariableInputFieldSchema = z
	.discriminatedUnion('type', [
		CompanionInputFieldTextInputExtendedSchema,
		// Dynamic choices are only for connection config
		CompanionInputFieldDropdownExtendedSchema.omit({ dynamicChoices: true }),
		CompanionInputFieldMultiDropdownExtendedSchema.omit({ dynamicChoices: true }),
		CompanionInputFieldNumberExtendedSchema,
		CompanionInputFieldCheckboxExtendedSchema,
		CompanionInputFieldColorExtendedSchema,
	])
	.meta({ id: 'PresetLocalVariableInputField' })
export type PresetLocalVariableInputField = z.infer<typeof PresetLocalVariableInputFieldSchema>

export const CompanionInputFieldButtonExtendedSchema = z.object({
	...fieldShape('button', NoValueSchema, false),
	/** Disable the button while the config panel has unsaved changes, as the press acts on the saved config */
	disabledWhileDirty: z.boolean(),
	/**
	 * Whether the button can be pressed: 'unavailable' while the config panel session has no handler for it, 'running'
	 * while a press is being handled, otherwise 'ready'
	 */
	pressState: z.enum(['unavailable', 'ready', 'running']),
})
export type CompanionInputFieldButtonExtended = z.infer<typeof CompanionInputFieldButtonExtendedSchema>

const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/)

/** The value of a `tls-trust` config field: which TLS certificates the connection accepts */
export const TlsTrustValueSchema = z.discriminatedUnion('mode', [
	/** Only certificates which pass normal verification */
	z.object({ mode: z.literal('verify') }),
	/** Also a certificate with this public key, whatever its hostname, expiry and issuer */
	z.object({
		mode: z.literal('pinned'),
		/** The SHA-256 of the public key of the certificate (SPKI DER), as lowercase hex. This is what is enforced */
		publicKey: Sha256HexSchema,
		/** The SHA-256 of the whole certificate (DER), as lowercase hex. Shown, for the user to check */
		fingerprint: Sha256HexSchema,
		subject: z.string().optional(),
		/** The `host:port` the certificate was first trusted at. Shown only: the public key is trusted at any address */
		approvedFor: z.string().optional(),
	}),
	/** Any certificate. This is insecure */
	z.object({ mode: z.literal('any') }),
])
export type TlsTrustValue = z.infer<typeof TlsTrustValueSchema>

/** A certificate the module did not trust, which it reported for the user to approve */
export const UntrustedCertificateSchema = z.object({
	host: z.string(),
	port: z.number(),
	/** The SHA-256 of the public key of the certificate (SPKI DER), as lowercase hex */
	publicKey: Sha256HexSchema,
	/** The SHA-256 of the whole certificate (DER), as lowercase hex */
	fingerprint: Sha256HexSchema,
	reason: z.enum(['self-signed', 'expired', 'unknown-issuer', 'wrong-hostname', 'changed', 'other']),
	/** The error code given by node, eg `DEPTH_ZERO_SELF_SIGNED_CERT` */
	errorCode: z.string().optional(),
	subject: z.string().optional(),
	issuer: z.string().optional(),
	/** When the certificate expires, as an ISO 8601 string */
	validTo: z.string().optional(),
})
export type UntrustedCertificate = z.infer<typeof UntrustedCertificateSchema>

export const CompanionInputFieldTlsTrustExtendedSchema = z.object({
	...fieldShape('tls-trust', TlsTrustValueSchema, false),
	/** The certificate the module last reported as not trusted, for the user to approve, or null when there is none */
	untrustedCertificate: UntrustedCertificateSchema.nullable(),
})
export type CompanionInputFieldTlsTrustExtended = z.infer<typeof CompanionInputFieldTlsTrustExtendedSchema>

/** The input fields only available for connection config */
export const SomeCompanionConfigInputFieldSchemas = [
	CompanionInputFieldBonjourDeviceExtendedSchema,
	CompanionInputFieldSecretExtendedSchema,
	CompanionInputFieldButtonExtendedSchema,
	CompanionInputFieldTlsTrustExtendedSchema,
] as const
export type SomeCompanionConfigInputField = z.infer<(typeof SomeCompanionConfigInputFieldSchemas)[number]>

/** The input fields only available to the internal module, which are not recursive */
const InternalInputFieldSimpleSchemas = [
	InternalInputFieldTimeSchema,
	InternalInputFieldDateSchema,
	InternalInputFieldVariableSchema,
	InternalInputFieldVariableValueSchema,
	InternalInputFieldCustomVariableSchema,
	InternalInputFieldTriggerSchema,
	InternalInputFieldTriggerCollectionSchema,
	InternalInputFieldConnectionIdSchema,
	InternalInputFieldConnectionCollectionSchema,
	InternalInputFieldSurfaceSerialSchema,
	InternalInputFieldOutboundSurfaceIdSchema,
	InternalInputFieldSurfaceIntegrationIdSchema,
	InternalInputFieldPageSchema,
	InternalInputFieldHorizontalAlignmentSchema,
	InternalInputFieldVerticalAlignmentSchema,
	InternalInputFieldTextStylesSchema,
	InternalInputFieldPngImageSchema,
	InternalInputFieldKeyboardKeySchema,
	InternalInputFieldExecutionModeSchema,
] as const
export type InternalInputField =
	z.infer<(typeof InternalInputFieldSimpleSchemas)[number]> | InternalInputFieldTable | InternalInputFieldList

export type SomeCompanionInputField = ExtendedInputField | SomeCompanionConfigInputField | InternalInputField

/**
 * Schema of any input field definition
 */
export const SomeCompanionInputFieldSchema: z.ZodType<SomeCompanionInputField> = z.discriminatedUnion('type', [
	...ExtendedInputFieldSchemas,
	...SomeCompanionConfigInputFieldSchemas,
	...InternalInputFieldSimpleSchemas,
	InternalInputFieldTableSchema,
	InternalInputFieldListSchema,
])

/**
 * The properties of an input field which a user can't author: those only used by fields defined by Companion or a
 * module, and visibility, as user authored fields are always shown and always allow expressions
 */
const NOT_AUTHORABLE_FIELD_PROPERTIES = {
	expressionDescription: true,
	width: true,
	allowInvalidValues: true,
	deferParsing: true,
	contextVariableResolution: true,
	disabledForControlTypes: true,
	defaultForControlType: true,
	isVisibleUi: true,
	disableAutoExpression: true,
} as const

/** The pattern the id of an input field authored by a user must match, as it is used in a variable */
export const INPUT_FIELD_ID_PATTERN = /^[\w-]+$/

/**
 * Whether an id can be used for an input field authored by a user. It is used in a variable, and as the key of the
 * value given for it, so can't be a property which every object has, such as `__proto__`
 */
export function isAuthorableFieldId(id: string): boolean {
	return INPUT_FIELD_ID_PATTERN.test(id) && !BANNED_PROPS.has(id)
}

/**
 * Schema of an input field which a user can author, such as an input of a custom action. It is one of the types of
 * field which the input field editor offers, without the properties a user can't author, which are dropped when
 * parsed
 */
export const AuthorableInputFieldSchema = z
	.discriminatedUnion('type', [
		// Variables are always parsed by the internal parser, as the other ways are only kept for modules
		CompanionInputFieldTextInputExtendedSchema.omit(NOT_AUTHORABLE_FIELD_PROPERTIES).extend({
			useVariables: z.literal(CompanionFieldVariablesSupport.InternalParser).optional(),
		}),
		// The value is never 'auto', so the default is always a number
		CompanionInputFieldNumberExtendedSchema.omit({ ...NOT_AUTHORABLE_FIELD_PROPERTIES, allowNull: true }).extend({
			default: z.number(),
		}),
		CompanionInputFieldCheckboxExtendedSchema.omit({ ...NOT_AUTHORABLE_FIELD_PROPERTIES, displayToggle: true }),
		CompanionInputFieldDropdownExtendedSchema.omit({ ...NOT_AUTHORABLE_FIELD_PROPERTIES, dynamicChoices: true }),
		CompanionInputFieldMultiDropdownExtendedSchema.omit({ ...NOT_AUTHORABLE_FIELD_PROPERTIES, dynamicChoices: true }),
		// The value of a colour is always a CSS string, so it isn't stored (see toCompanionInputField)
		CompanionInputFieldColorExtendedSchema.omit({ ...NOT_AUTHORABLE_FIELD_PROPERTIES, returnType: true }),
		CompanionInputFieldExpressionExtendedSchema.omit(NOT_AUTHORABLE_FIELD_PROPERTIES),
		CompanionInputFieldStaticTextExtendedSchema.omit(NOT_AUTHORABLE_FIELD_PROPERTIES),
	])
	.refine((field) => isAuthorableFieldId(field.id), {
		message: "Id can't be used in a variable",
		path: ['id'],
	})
	.meta({ id: 'AuthorableInputField' })

export type AuthorableInputField = z.infer<typeof AuthorableInputFieldSchema>

/**
 * The full definition of an input field authored by a user, with what is implied by it not being stored
 */
export function toCompanionInputField(field: AuthorableInputField): SomeCompanionInputField {
	switch (field.type) {
		case 'colorpicker':
			return { ...field, returnType: 'string' as const }
		case 'textinput':
		case 'number':
		case 'checkbox':
		case 'dropdown':
		case 'multidropdown':
		case 'expression':
		case 'static-text':
			return field
		default:
			assertNever(field)
			return field
	}
}

/** The types of input field which a user can author */
export const AUTHORABLE_INPUT_FIELD_TYPES: ReadonlySet<AuthorableInputField['type']> = new Set(
	AuthorableInputFieldSchema.options.map((option) => option.shape.type.value)
)

export type ExpressionOrValue<T> = { value: T; isExpression: false } | { value: string; isExpression: true }
export type ExpressionableOptionsObject = {
	[key: string]: ExpressionOrValue<JsonValue | undefined> | undefined
}

export type ExpressionValueType<ExprOrValue extends ExpressionOrValue<unknown>> = [ExprOrValue] extends [
	ExpressionOrValue<infer Value>,
]
	? Value
	: never

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function isExpressionOrValue(input: any): input is ExpressionOrValue<any> {
	return !!input && typeof input === 'object' && 'isExpression' in input && typeof input.isExpression === 'boolean'
}

export function optionsObjectToExpressionOptions(
	options: CompanionOptionValues | CompanionPresetOptionValues<any>,
	allowExpressions = true
): ExpressionableOptionsObject {
	const res: ExpressionableOptionsObject = {}

	for (const [key, val] of Object.entries(options)) {
		res[key] = allowExpressions && isExpressionOrValue(val) ? val : { value: val, isExpression: false }
	}

	return res
}

export function convertExpressionOptionsWithoutParsing(options: ExpressionableOptionsObject): CompanionOptionValues {
	const res: CompanionOptionValues = {}

	for (const [key, val] of Object.entries(options)) {
		res[key] = val?.value
	}

	return res
}

/** The values a field's default can take, including any per-control-type override */
type FieldDefaultValue<TField extends SomeCompanionInputField> = TField extends unknown
	? | TField['default']
		| ('defaultForControlType' extends keyof TField
				? NonNullable<TField['defaultForControlType']>[keyof NonNullable<TField['defaultForControlType']>]
				: never)
	: never

/**
 * The default value of a field, for a new entity on a control of the given kind
 */
export function getFieldDefaultForControl<TField extends SomeCompanionInputField>(
	field: TField,
	controlKind: ControlIdKind | null
): FieldDefaultValue<TField> {
	// An undefined override counts as unset, as it would be dropped when the definition is sent as JSON
	const override = controlKind ? field.defaultForControlType?.[controlKind] : undefined
	if (override !== undefined) return override as FieldDefaultValue<TField>
	return field.default as FieldDefaultValue<TField>
}

/**
 * Whether a field is disabled for an entity on a control of the given kind
 */
export function isFieldDisabledForControl(field: SomeCompanionInputField, controlKind: ControlIdKind | null): boolean {
	return !!controlKind && !!field.disabledForControlTypes?.includes(controlKind)
}

export function exprVal<T extends JsonValue | undefined>(value: T): ExpressionOrValue<T> {
	return { value: value, isExpression: false }
}
export function exprExpr(value: string): ExpressionOrValue<any> {
	return { value: value, isExpression: true }
}
