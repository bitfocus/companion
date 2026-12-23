/*
 * This file is part of the Companion project
 * Copyright (c) 2018 Bitfocus AS
 * Authors: William Viker <william@bitfocus.io>, Håkon Nessjøen <haakon@bitfocus.io>
 *
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for companion along with
 * this program.
 */

import type { JsonValue, ReadonlyDeep } from 'type-fest'
import type { ExecuteExpressionResult } from '@companion-app/shared/ExpressionResult.js'
import {
	ParseExpression,
	ResolveExpression,
	type GetVariableValueProps,
	type ResolveExpressionLimits,
} from '@companion-app/shared/Expressions.js'
import { clockCycleOfPeriod, combineClockCycles } from '@companion-app/shared/Graphics/AnimationTiming.js'
import { getCompiledIsVisibleExpressionFn } from '@companion-app/shared/IsVisible.js'
import {
	EntityModelType,
	isInternalUserValueFeedback,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import {
	exprVal,
	isExpressionOrValue,
	type ExpressionableOptionsObject,
	type ExpressionOrValue,
	type SomeCompanionInputField,
} from '@companion-app/shared/Model/Options.js'
import {
	stringifyVariableValue,
	type VariableValue,
	type VariableValues,
} from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { VARIABLE_UNKNOWN_VALUE } from '@companion-app/shared/Variables.js'
import { buildCustomActionInputVariables } from '../Controls/CustomActionRunFrame.js'
import type { RunActionExtras } from '../Instance/Connection/ChildHandlerApi.js'
import type { EntityDefinition } from '../Instance/Definitions.js'
import LogController from '../Log/Controller.js'
import type { VariablesBlinker } from './VariablesBlinker.js'

// Everybody stand back. I know regular expressions. - xckd #208 /ck/kc/
const VARIABLE_REGEX = /\$\((([^:$)]+):([^)$]+))\)/
// Like VARIABLE_REGEX but allows $ in the variable name part, to support nested variables
const REPLACE_VARIABLE_REGEX = /\$\(([^:$)]+):([^)]+)\)/

const logger = LogController.createLogger('Variables/Util')

export type VariableValueData = Record<string, Record<string, VariableValue | undefined> | undefined>
export type VariablesCache = Map<string, VariableValue | undefined>
export interface ParseVariablesResult {
	text: string
	variableIds: Set<string>
	/** The clock cycle of what it read, if any read is worked out from a clock-sensitive expression */
	clockCycleMs: number
}

export interface VisitEntityOptionValueOptions {
	/** Whether expressions are allowed in the field */
	allowExpression: boolean
	/** Whether to parse variables in the field (only applies if not an expression) */
	parseVariables: boolean
	/** Force the field to be treated as an expression, even if not marked as such. */
	forceExpression?: boolean
}

/**
 * Visitor function for transforming entity option values based on field variable support.
 * Determines which fields support variables/expressions and invokes the visitor for each field.
 * @param definition The entity definition
 * @param options The raw options object
 * @param visitor Function to call for each field. fieldType will be null for passthrough fields.
 */
export function visitEntityOptionsForVariables<T>(
	definition: EntityDefinition,
	options: ExpressionableOptionsObject,
	visitor: (
		field: SomeCompanionInputField,
		value: ExpressionOrValue<any> | undefined,
		fieldType: VisitEntityOptionValueOptions | null
	) => T
): Record<string, T> {
	const result: Record<string, T> = {}

	if (!definition.legacyOptions) {
		// Modern approach: check field types
		for (const field of definition.options) {
			const optionValue = options[field.id]

			if (field.deferParsing) {
				// Deferred fields are passed through as-is; the action handler will parse them
				// with an enhanced parser after resolving the target context.
				result[field.id] = visitor(field, optionValue, null)
				continue
			}

			const fieldType: VisitEntityOptionValueOptions = {
				allowExpression: !field.disableAutoExpression,
				parseVariables: false,
			}

			if (field.type === 'textinput' && field.useVariables) {
				fieldType.parseVariables = true
			} else if (field.type === 'expression') {
				fieldType.forceExpression = true
			}

			result[field.id] = visitor(field, optionValue, fieldType)
		}
	} else {
		// Legacy approach: only textinput with useVariables
		for (const field of definition.options) {
			const optionValue = options[field.id]

			if (field.type === 'textinput' && field.useVariables) {
				// Parse variables only
				const fieldType: VisitEntityOptionValueOptions = {
					allowExpression: false,
					parseVariables: true,
				}
				result[field.id] = visitor(field, optionValue, fieldType)
			} else {
				// Field doesn't support variables or expressions, just pass through (null = passthrough)
				result[field.id] = visitor(field, optionValue, null)
			}
		}
	}

	return result
}

/**
 * Determine which of an entity's option fields are currently hidden by their `isVisible` logic.
 *
 * Mirrors the frontend's restricted visibility path (`useOptionsVisibility`): visibility depends
 * only on the raw values of sibling options that cannot themselves be expressions
 * (`disableAutoExpression`), plus the static `isVisibleData`. It never resolves expressions or
 * runtime variables, so it can be computed directly from the raw options object. Evaluation
 * fails open (treated as visible) on any error, so this can only ever suppress spurious
 * validation - never hide a field that should be validated.
 *
 * Only meaningful for definitions without `legacyOptions` - legacy definitions pass
 * their fields through without validation, so there are no errors to suppress.
 */
export function computeHiddenEntityOptionFields(
	definition: EntityDefinition,
	options: ExpressionableOptionsObject
): Set<string> {
	if (definition.legacyOptions) return new Set()

	return computeHiddenOptionFields(definition.options, (optionId) => options[optionId]?.value)
}

/**
 * Determine which of a list of option fields are currently hidden by their `isVisible` expression.
 *
 * An `isVisible` expression may only reference sibling options that cannot themselves be expressions
 * (`disableAutoExpression`); `getOptionValue` is only called for those, and should return their plain value.
 * Evaluation fails open (treated as visible) on any error, and the function form is never run on the backend.
 */
export function computeHiddenOptionFields(
	fields: ReadonlyArray<SomeCompanionInputField>,
	getOptionValue: (optionId: string) => JsonValue | undefined
): Set<string> {
	const hiddenFields = new Set<string>()

	const allowedReferences = new Set<string>()
	for (const field of fields) {
		if (field.disableAutoExpression && field.type !== 'expression') allowedReferences.add(field.id)
	}

	const restrictedGetOptionValue = (optionId: string): JsonValue | undefined => {
		if (!allowedReferences.has(optionId)) {
			throw new Error(`Access to option "${optionId}" not allowed, as it is either unknown or can be an expression.`)
		}
		return getOptionValue(optionId)
	}

	for (const field of fields) {
		if (!field.isVisibleUi) continue

		// The function form is a stringified module function and must never run on the backend;
		// leave those fields visible.
		const compiled = getCompiledIsVisibleExpressionFn(field.isVisibleUi)
		if (!compiled) continue

		if (!compiled(restrictedGetOptionValue, field.isVisibleUi.data)) {
			hiddenFields.add(field.id)
		}
	}

	return hiddenFields
}

export function parseVariablesInString(
	string: VariableValue,
	rawVariableValues: VariableValueData,
	cachedVariableValues: VariableValueCache,
	undefinedValue: string
): ParseVariablesResult {
	string = stringifyVariableValue(string)
	if (string === undefined || string === null || string === '') {
		return {
			text: '',
			variableIds: new Set(),
			clockCycleMs: 0,
		}
	}

	const referencedVariableIds = new Set<string>()
	let clockCycleMs = 0

	let matchCount = 0
	let matches: RegExpExecArray | null
	while ((matches = VARIABLE_REGEX.exec(string))) {
		if (matchCount++ > 100) {
			// Crudely avoid infinite loops with an iteration limit
			logger.info(`Reached iteration limit for variable parsing`)
			break
		}

		const fullReference = matches[0]
		const fullId = matches[1]
		let connectionLabel = matches[2]
		let variableId = matches[3]

		if (connectionLabel === 'internal' && variableId.substring(0, 7) === 'custom_') {
			connectionLabel = 'custom'
			variableId = variableId.substring(7)
		}

		referencedVariableIds.add(`${connectionLabel}:${variableId}`)

		let value: VariableValue | undefined
		if (cachedVariableValues.has(fullId)) {
			const cachedValue = cachedVariableValues.get(fullId)

			if (typeof cachedValue === 'function') {
				// Value is being lazy evaluated
				const computed = cachedValue()
				value = computed.value
				for (const id of computed.variableIds) {
					referencedVariableIds.add(id)
				}
				clockCycleMs = combineClockCycles(clockCycleMs, computed.clockCycleMs)
			} else {
				value = cachedValue
			}
		} else {
			// Set a temporary value, to stop the recursion going deep
			cachedVariableValues.set(fullId, '$RE')

			// Fetch the raw value, and parse variables inside of it
			const rawValue = rawVariableValues[connectionLabel]?.[variableId]
			if (rawValue !== undefined) {
				const result = parseVariablesInString(rawValue, rawVariableValues, cachedVariableValues, undefinedValue)
				value = result.text

				for (const id of result.variableIds) {
					referencedVariableIds.add(id)
				}
				clockCycleMs = combineClockCycles(clockCycleMs, result.clockCycleMs)
			} else {
				// Variable has no value
				value = undefinedValue
			}

			cachedVariableValues.set(fullId, value)
		}

		if (value === undefined) value = undefinedValue

		// Pass a function, to avoid special interpreting of `$$` and other sequences
		// Replace all occurrences of this reference in one pass, so that the iteration limit
		// guards against unbounded recursion rather than capping the total number of references
		const cachedValueConst = stringifyVariableValue(value) ?? ''
		string = string.replaceAll(fullReference, () => cachedValueConst)
	}

	return {
		text: string,
		variableIds: referencedVariableIds,
		clockCycleMs,
	}
}

/**
 * Replace all the variables in a string, to reference a new label
 */
export function replaceAllVariables(string: string, newLabel: string, preserveLabels: Set<string>): string {
	if (string && typeof string === 'string' && string.includes('$(')) {
		let matchCount = 0
		let matches: RegExpExecArray | null
		let fromIndex = 0
		while ((matches = REPLACE_VARIABLE_REGEX.exec(string.slice(fromIndex))) !== null) {
			if (matchCount++ > 100) {
				// Crudely avoid infinite loops with an iteration limit
				// logger.info(`Reached iteration limit for variable parsing`)
				break
			}

			// Index of this match within the current string
			const matchIndex = fromIndex + matches.index

			if (!preserveLabels.has(matches[1])) {
				// Splice the replacement in at the exact match position, so that identical
				// earlier (preserved) occurrences are not replaced by mistake
				string =
					string.slice(0, matchIndex) + `$(${newLabel}:${matches[2]})` + string.slice(matchIndex + matches[0].length)
			}

			// ensure we don't try and match the same thing again, but allow matching nested variables
			fromIndex = matchIndex + 1
		}
	}

	return string
}

/**
 * A variable value which is worked out when it is read. What it read is reported as read by whatever reads it, so that
 * is re-evaluated when those change
 */
export interface ComputedVariableValue {
	value: VariableValue | undefined
	variableIds: ReadonlySet<string>
	clockCycleMs: number
}

/**
 * A view of a simple cache for variable values, allowing for lazy evaluation
 * and writing back of looked up values. A lazy value isn't written back, as it caches itself.
 *
 * Variable ids in this interface have type `${connectionLabel}:${variableId}`,
 * e.g. `"custom:foo"`.  They are not enclosed in `$()`.
 */
export interface VariableValueCache {
	has(id: string): boolean
	get(id: string): VariableValue | (() => ComputedVariableValue) | undefined
	set(id: string, value: VariableValue | undefined): void
}

/**
 * Parse and execute an expression in a string
 * @param str - String containing the expression to parse
 * @param rawVariableValues
 * @param requiredType - Fail if the result is not of specified type
 * @param cachedVariableValues - Inject some variable values
 */
export function executeExpression(
	blinker: VariablesBlinker,
	str: string,
	rawVariableValues: ReadonlyDeep<VariableValueData>,
	requiredType: string | undefined,
	cachedVariableValues: VariableValueCache,
	defaultTimezone: string | undefined,
	limits?: ResolveExpressionLimits,
	allowClockSensitive = true
): ExecuteExpressionResult {
	const referencedVariableIds = new Set<string>()
	let clockCycleMs = 0

	try {
		const getVariableValue = (props: GetVariableValueProps): VariableValue | undefined => {
			referencedVariableIds.add(props.variableId)

			const fullId = props.variableId
			// First check for an injected value
			let value: VariableValue | undefined
			if (cachedVariableValues.has(fullId)) {
				const rawValue = cachedVariableValues.get(fullId)!

				if (typeof rawValue === 'function') {
					// Value is being lazy evaluated
					const computed = rawValue()
					value = computed.value
					for (const id of computed.variableIds) {
						referencedVariableIds.add(id)
					}
					clockCycleMs = combineClockCycles(clockCycleMs, computed.clockCycleMs)
				} else {
					value = rawValue
				}
			} else {
				// No value, lookup the raw value
				if (props.label == 'internal' && props.name.substring(0, 7) === 'custom_') {
					value = rawVariableValues['custom']?.[props.name.substring(7)]
				} else {
					value = rawVariableValues[props.label]?.[props.name]
				}

				cachedVariableValues.set(fullId, value)
			}

			// If its a string, make sure any references to other variables are resolved
			if (typeof value === 'string') {
				// First check if it is a direct reference to another variable, so that the type can be preserved
				const valueMatch = value.match(VARIABLE_REGEX)
				if (valueMatch && valueMatch[0] === value) {
					return getVariableValue({
						variableId: valueMatch[1],
						label: valueMatch[2],
						name: valueMatch[3],
					})
				} else {
					// Wrap the cache, to inject $RE for this variable to avoid unbound recursion
					const wrappedCache: VariableValueCache = {
						has: (id: string) => id === fullId || cachedVariableValues.has(id),
						get: (id: string) => (id === fullId ? '$RE' : cachedVariableValues.get(id)),
						set: (id: string, val: VariableValue | undefined) => {
							if (id === fullId) return

							cachedVariableValues.set(id, val)
						},
					}

					// Fallback to parsing the string
					const parsedValue = parseVariablesInString(value, rawVariableValues, wrappedCache, VARIABLE_UNKNOWN_VALUE)
					value = parsedValue.text

					for (const id of parsedValue.variableIds) {
						referencedVariableIds.add(id)
					}
					clockCycleMs = combineClockCycles(clockCycleMs, parsedValue.clockCycleMs)
				}
			}

			return value
		}

		let value = ResolveExpression(ParseExpression(str), {
			...limits,
			defaultTimezone: () => {
				// Reading the default timezone registers a dependency on the active timezone variable, so
				// the expression re-evaluates when the user changes it. Only date/time functions that fall
				// back to the default (i.e. no explicit `tz` argument) reach this.
				referencedVariableIds.add('internal:timezone')
				return defaultTimezone || undefined
			},

			getVariableValue,
			oscillate: {
				// The library applies the phase offset and waveform shaping; we only supply where we are
				// in the cycle and how finely we can tell (Companion redraws at 10Hz, so 100ms).
				getCycleFraction: (periodMs: number): number => {
					if (!allowClockSensitive) throw new Error('oscillate() is not supported in this context')

					clockCycleMs = combineClockCycles(clockCycleMs, clockCycleOfPeriod(periodMs))
					// Snap to the nearest 100ms grid to produce even steps regardless of when
					// within the tick this is called. Aligned to the unix epoch so separate
					// evaluations of the same period stay in sync.
					const quantizedNow = Math.round(Date.now() / 100) * 100
					return (quantizedNow % periodMs) / periodMs
				},
				granularityMs: 100,
			},
			blink: (intervalMs: number, dutyCycle: number): boolean => {
				// The library has already validated/clamped intervalMs (>= 100) and dutyCycle (0-1).
				// Fetch the name of the variable to watch
				const variableName = blinker.trackDependencyOnInterval(intervalMs, dutyCycle)
				if (!variableName) return false

				return !!getVariableValue(variableName)
			},
			parseVariables: (str: string, undefinedValue?: string): string => {
				const result = parseVariablesInString(
					str,
					rawVariableValues,
					cachedVariableValues,
					typeof undefinedValue === 'string' ? undefinedValue : VARIABLE_UNKNOWN_VALUE
				)

				// Track referenced variables
				for (const varId of result.variableIds) {
					referencedVariableIds.add(varId)
				}
				clockCycleMs = combineClockCycles(clockCycleMs, result.clockCycleMs)

				return result.text
			},
		})

		// Fix up the result for some types
		switch (requiredType) {
			case 'string':
				value = stringifyVariableValue(value) ?? ''
				break
			case 'number':
				value = Number(value)
				break
			case 'boolean':
				// A missing value (e.g. a variable from a disabled connection) is left as-is so the
				// type check below yields ok:false and consumers use their default, instead of
				// coercing undefined/null to a hard `false`. Mirrors the NaN/undefined handling
				// that getNumber/getString already apply.
				if (value !== null && value !== undefined) value = Boolean(value)
				break
		}

		if (requiredType && typeof value !== requiredType) {
			return {
				ok: false,
				error: 'Unexpected return type',
				variableIds: referencedVariableIds,
				clockCycleMs,
			}
		}

		return {
			ok: true,
			value,
			variableIds: referencedVariableIds,
			clockCycleMs,
		}
	} catch (e) {
		return {
			ok: false,
			error: stringifyError(e, true) || 'Unknown error',
			variableIds: referencedVariableIds,
			clockCycleMs,
		}
	}
}

export function injectOverriddenLocalVariableValues(
	localVariables: SomeEntityModel[],
	values: VariableValues
): VariableValues {
	const injectedValues: VariableValues = {}

	for (const localVariable of localVariables) {
		// Only a user value has a startup value to override
		if (localVariable.type !== EntityModelType.Feedback || !isInternalUserValueFeedback(localVariable)) continue

		const variableName = localVariable.variableName
		if (!variableName) continue

		const newValue = values[variableName]
		if (newValue !== undefined) {
			localVariable.options.startup_value = isExpressionOrValue(newValue) ? newValue : exprVal(newValue)
			injectedValues[variableName] = newValue
		}
	}

	return injectedValues
}

/**
 * The `$(this:*)` variables which only exist while an action is executing, such as the surface which pressed the
 * button. Unlike the other overrides of an execution, these are passed on into a custom feedback evaluated by it.
 */
export function buildExecutionThisVariables(extras: RunActionExtras): VariableValues {
	return {
		'this:surface_id': extras.surfaceId,
		'this:delta': extras.rotationDelta ?? undefined,
	}
}

/**
 * The overrides derived from an action's execution context: the `$(this:*)` variables, and the `$(options:*)` of
 * the custom action being run. Used when parsing the options of internal and connection actions, and of an
 * internal action's child feedbacks.
 */
export function buildActionExecutionOverrides(extras: RunActionExtras): VariableValues {
	return {
		...(extras.frame ? buildCustomActionInputVariables(extras.frame.inputValues) : {}),
		...buildExecutionThisVariables(extras),
	}
}
