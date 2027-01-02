import { describe, expect, test } from 'vitest'
import type { ClientActionDefinition, ClientFeedbackDefinition } from '../Model/EntityDefinitionModel.js'
import { EntityModelType, FeedbackEntitySubType, type RawStoreResult } from '../Model/EntityModel.js'
import { prefixErrors, validateEntityValues, validateStoreResult } from '../ValidateEntityValues.js'

const action = {
	entityType: EntityModelType.Action,
	options: [{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 10 }],
	actionHasResult: true,
	actionOutputs: [{ id: 'status', label: 'Status' }],
} as unknown as ClientActionDefinition

const feedback = {
	entityType: EntityModelType.Feedback,
	feedbackType: FeedbackEntitySubType.Boolean,
	options: [],
	showInvert: true,
} as unknown as ClientFeedbackDefinition

const target: RawStoreResult = {
	type: 'custom-variable',
	variableName: { isExpression: false, value: 'result' },
	createIfNotExists: true,
}

describe('prefixErrors', () => {
	test('prefixes every key', () => {
		expect(prefixErrors('options.', { a: 'x', b: 'y' })).toEqual({ 'options.a': 'x', 'options.b': 'y' })
	})
})

describe('validateStoreResult', () => {
	test('accepts fixed values and valid expressions', () => {
		expect(validateStoreResult(target)).toEqual({})
		expect(
			validateStoreResult({
				type: 'page-variable',
				page: { isExpression: true, value: '$(this:page)' },
				variableName: { isExpression: false, value: 'x' },
			})
		).toEqual({})
	})

	test('refuses an expression which does not parse, keyed by its field', () => {
		expect(
			validateStoreResult({
				type: 'local-variable',
				location: { isExpression: true, value: '(' },
				variableName: { isExpression: true, value: '(' },
			})
		).toEqual({ location: 'Not a valid expression', variableName: 'Not a valid expression' })
	})
})

describe('validateEntityValues', () => {
	test('accepts nothing', () => {
		expect(validateEntityValues(action, {})).toEqual({})
	})

	test('checks options against the definition', () => {
		expect(
			Object.keys(validateEntityValues(action, { options: { level: { isExpression: false, value: 50 } } }))
		).toEqual(['options.level'])
	})

	test('accepts where an action writes its result and outputs', () => {
		expect(validateEntityValues(action, { storeResult: target, outputTargets: { status: target } })).toEqual({})
	})

	test('accepts clearing where results are written', () => {
		expect(validateEntityValues(action, { storeResult: null, outputTargets: { status: null } })).toEqual({})
	})

	test('refuses a result or output the definition does not have', () => {
		const noResult = { ...action, actionHasResult: false, actionOutputs: null }
		expect(
			Object.keys(validateEntityValues(noResult, { storeResult: target, outputTargets: { status: target } })).sort()
		).toEqual(['outputTargets.status', 'storeResult'])
		expect(Object.keys(validateEntityValues(feedback, { storeResult: target }))).toEqual(['storeResult'])
	})

	test('checks the expressions of a target', () => {
		const bad: RawStoreResult = { ...target, variableName: { isExpression: true, value: '(' } }
		expect(
			Object.keys(validateEntityValues(action, { storeResult: bad, outputTargets: { status: bad } })).sort()
		).toEqual(['outputTargets.status.variableName', 'storeResult.variableName'])
	})

	test('inverts a boolean feedback which offers it', () => {
		expect(validateEntityValues(feedback, { isInverted: { isExpression: false, value: true } })).toEqual({})
		expect(validateEntityValues(feedback, { isInverted: { isExpression: true, value: '1 > 0' } })).toEqual({})
	})

	test.each([
		['an action', action],
		['a value feedback', { ...feedback, feedbackType: FeedbackEntitySubType.Value }],
		['a feedback which does not offer it', { ...feedback, showInvert: false }],
	])('does not invert %s', (_name, definition) => {
		expect(Object.keys(validateEntityValues(definition, { isInverted: { isExpression: false, value: true } }))).toEqual(
			['isInverted']
		)
	})

	test('checks an inverted expression', () => {
		expect(validateEntityValues(feedback, { isInverted: { isExpression: true, value: '(' } })).toEqual({
			isInverted: 'Not a valid expression',
		})
		expect(
			validateEntityValues(
				{ ...feedback, invertDisableAutoExpression: true },
				{ isInverted: { isExpression: true, value: '1' } }
			)
		).toEqual({ isInverted: 'Can not be an expression' })
	})

	test('names a feedback as a variable, or clears its name', () => {
		expect(validateEntityValues(feedback, { variableName: 'level_2' })).toEqual({})
		expect(validateEntityValues(feedback, { variableName: '' })).toEqual({})
	})

	test('refuses an invalid variable name, or one for an action', () => {
		expect(validateEntityValues(feedback, { variableName: 'not valid!' })).toEqual({
			variableName: 'Invalid name "not valid!"',
		})
		expect(validateEntityValues(action, { variableName: 'level' })).toEqual({
			variableName: 'Only a feedback can be a variable',
		})
	})
})
