import { isLabelValid } from './Label.js'
import type { ClientEntityDefinition } from './Model/EntityDefinitionModel.js'
import { EntityModelType, FeedbackEntitySubType, type RawStoreResult } from './Model/EntityModel.js'
import type { ExpressionOrValue } from './Model/Options.js'
import { assertNever } from './Util.js'
import { isValidExpression, validateOptionValues, type OptionValues } from './ValidateOptionValues.js'

/** New values for some of the fields of an action or feedback. Fields which are left out are not checked */
export interface EntityValuesChange {
	options?: OptionValues
	/** Action only. Null to not write the result */
	storeResult?: RawStoreResult | null
	/** Action only, by output id. Null to not write that output */
	outputTargets?: Record<string, RawStoreResult | null>
	/** Boolean feedback only */
	isInverted?: ExpressionOrValue<boolean>
	/** Feedback only, for a local variable. Empty for none */
	variableName?: string
}

/** Prefix the keys of some errors, such as to say which field they are in */
export function prefixErrors(prefix: string, errors: Record<string, string>): Record<string, string> {
	return Object.fromEntries(Object.entries(errors).map(([key, message]) => [`${prefix}${key}`, message]))
}

/** Check where a result is to be written. Errors are keyed by its field */
export function validateStoreResult(target: RawStoreResult): Record<string, string> {
	const values: Record<string, ExpressionOrValue<string>> = {}
	switch (target.type) {
		case 'custom-variable':
			values.variableName = target.variableName
			break
		case 'local-variable':
			values.location = target.location
			values.variableName = target.variableName
			break
		case 'page-variable':
			values.page = target.page
			values.variableName = target.variableName
			break
		default:
			assertNever(target)
			return { type: 'Unknown target' }
	}

	const errors: Record<string, string> = {}
	for (const [key, value] of Object.entries(values)) {
		if (value.isExpression && !isValidExpression(value.value)) errors[key] = 'Not a valid expression'
	}
	return errors
}

/**
 * Check new values for an action or feedback against its definition, as {@link validateOptionValues} does for its
 * options. Errors are keyed by the field, such as `options.input` or `storeResult.variableName`
 */
export function validateEntityValues(
	definition: ClientEntityDefinition,
	values: EntityValuesChange
): Record<string, string> {
	const errors: Record<string, string> = {}

	if (values.options) {
		Object.assign(errors, prefixErrors('options.', validateOptionValues(definition.options, values.options)))
	}

	if (values.storeResult) {
		if (definition.entityType !== EntityModelType.Action || !definition.actionHasResult) {
			errors.storeResult = 'Only an action which gives a result can write it'
		} else {
			Object.assign(errors, prefixErrors('storeResult.', validateStoreResult(values.storeResult)))
		}
	}

	for (const [outputId, target] of Object.entries(values.outputTargets ?? {})) {
		const outputs = definition.entityType === EntityModelType.Action ? definition.actionOutputs : null
		if (!outputs?.some((output) => output.id === outputId)) {
			errors[`outputTargets.${outputId}`] = `Unknown output "${outputId}"`
		} else if (target) {
			Object.assign(errors, prefixErrors(`outputTargets.${outputId}.`, validateStoreResult(target)))
		}
	}

	if (values.isInverted) {
		// As the web UI offers it
		if (
			definition.entityType !== EntityModelType.Feedback ||
			definition.feedbackType !== FeedbackEntitySubType.Boolean ||
			definition.showInvert === false
		) {
			errors.isInverted = 'Only a boolean feedback can be inverted'
		} else if (values.isInverted.isExpression) {
			if (definition.invertDisableAutoExpression) {
				errors.isInverted = 'Can not be an expression'
			} else if (!isValidExpression(values.isInverted.value)) {
				errors.isInverted = 'Not a valid expression'
			}
		}
	}

	if (values.variableName !== undefined) {
		if (definition.entityType !== EntityModelType.Feedback) {
			errors.variableName = 'Only a feedback can be a variable'
		} else if (values.variableName !== '' && !isLabelValid(values.variableName)) {
			errors.variableName = `Invalid name "${values.variableName}"`
		}
	}

	return errors
}
