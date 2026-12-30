import type { JsonObject, JsonValue } from 'type-fest'
import { describe, expect, test } from 'vitest'
import type { ExpressionOrValue, SomeCompanionInputField } from '../Model/Options.js'
import { SomeButtonGraphicsElementSchema } from '../Model/StyleLayersModel.js'
import { isValidExpression, validateOptionValues, validateStyleElementValues } from '../ValidateOptionValues.js'

const fields = [
	{
		id: 'input',
		type: 'dropdown',
		label: 'Input',
		default: 1,
		choices: [
			{ id: 1, label: 'Camera 1' },
			{ id: 2, label: 'Camera 2' },
		],
	},
	{ id: 'note', type: 'static-text', label: 'Note', value: 'Info' },
	{ id: 'wide', type: 'checkbox', label: 'Wide', default: false },
	{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 10, allowInvalidValues: true },
	{ id: 'name', type: 'textinput', label: 'Name', default: '', disableAutoExpression: true },
	{ id: 'time', type: 'expression', label: 'Time', default: '1000', allowInvalidValues: true },
] as SomeCompanionInputField[]

describe('isValidExpression', () => {
	test.each(['1 + 2', '$(internal:time_s) * 1000', '"text"'])('%j is valid', (expression) => {
		expect(isValidExpression(expression)).toBe(true)
	})

	test.each(['(', '1 +'])('%j is not valid', (expression) => {
		expect(isValidExpression(expression)).toBe(false)
	})
})

describe('validateOptionValues', () => {
	test('accepts valid values', () => {
		expect(
			validateOptionValues(fields, {
				input: { isExpression: false, value: 2 },
				wide: { isExpression: false, value: true },
				level: { isExpression: false, value: 5 },
				time: { isExpression: false, value: '$(internal:time_s) * 1000' },
			})
		).toEqual({})
	})

	test('accepts nothing', () => {
		expect(validateOptionValues(fields, {})).toEqual({})
	})

	test('refuses unknown options and static text, keyed by option id', () => {
		expect(
			validateOptionValues(fields, {
				nope: { isExpression: false, value: 1 },
				note: { isExpression: false, value: 'x' },
			})
		).toEqual({ nope: 'Unknown option: "nope"', note: 'Unknown option: "note"' })
	})

	test('refuses a value outside the field', () => {
		expect(Object.keys(validateOptionValues(fields, { input: { isExpression: false, value: 99 } }))).toEqual(['input'])
	})

	test('holds a fixed value to the field even when it allows invalid values', () => {
		expect(Object.keys(validateOptionValues(fields, { level: { isExpression: false, value: 50 } }))).toEqual(['level'])
	})

	test('refuses a value which would be coerced to another type', () => {
		expect(validateOptionValues(fields, { wide: { isExpression: false, value: 'yes' } })).toEqual({
			wide: 'Invalid value for "wide": expected true',
		})
	})

	test('accepts an option stored without a value', () => {
		expect(validateOptionValues(fields, { wide: { isExpression: false, value: undefined } })).toEqual({})
	})

	test('accepts a valid expression, which is checked when it runs', () => {
		expect(validateOptionValues(fields, { level: { isExpression: true, value: '$(internal:time_s) * 100' } })).toEqual(
			{}
		)
	})

	test('refuses an expression which does not parse', () => {
		expect(validateOptionValues(fields, { wide: { isExpression: true, value: '(' } })).toEqual({
			wide: 'Option "wide" is not a valid expression',
		})
	})

	test('refuses an expression for a field which can not be one', () => {
		expect(validateOptionValues(fields, { name: { isExpression: true, value: '"x"' } })).toEqual({
			name: 'Option "name" can not be an expression',
		})
	})

	test('parses the value of an expression field', () => {
		expect(validateOptionValues(fields, { time: { isExpression: false, value: '(' } })).toEqual({
			time: 'Option "time" is not a valid expression',
		})
		expect(validateOptionValues(fields, { time: { isExpression: false, value: 5 } })).toEqual({
			time: 'Option "time" is not a valid expression',
		})
	})
})

describe('validateStyleElementValues', () => {
	const text = SomeButtonGraphicsElementSchema.parse({ type: 'text', id: 'text1' })
	const composite = SomeButtonGraphicsElementSchema.parse({
		type: 'composite',
		id: 'meter1',
		connectionId: 'conn1',
		elementId: 'meter',
	})
	const compositeOptions = [
		{ id: 'level', type: 'number', label: 'Level', default: 0, min: 0, max: 100 },
	] as SomeCompanionInputField[]

	test('accepts values for the fields of the element type', () => {
		expect(
			validateStyleElementValues(text, null, {
				text: { isExpression: false, value: 'CAM 2' },
				halign: { isExpression: false, value: 'left' },
			})
		).toEqual({})
	})

	test('refuses a property which is not a field, such as its type', () => {
		expect(
			Object.keys(validateStyleElementValues(text, null, { type: { isExpression: false, value: 'box' } }))
		).toEqual(['type'])
	})

	test('refuses a value its field does not allow', () => {
		expect(validateStyleElementValues(text, null, { halign: { isExpression: false, value: 'sideways' } })).toEqual({
			halign: 'Value must be one of left, center, right',
		})
	})

	test('checks the options of a composite element against its definition', () => {
		expect(
			validateStyleElementValues(composite, compositeOptions, { 'opt:level': { isExpression: false, value: 50 } })
		).toEqual({})
		expect(
			Object.keys(
				validateStyleElementValues(composite, compositeOptions, {
					'opt:level': { isExpression: false, value: 500 },
					'opt:nope': { isExpression: false, value: 1 },
					level: { isExpression: false, value: 1 },
				})
			).sort()
		).toEqual(['level', 'opt:level', 'opt:nope'])
	})

	test('needs the options of a composite element', () => {
		expect(() => validateStyleElementValues(composite, null, {})).toThrow()
	})

	describe('the stops of a gauge', () => {
		const gauge = SomeButtonGraphicsElementSchema.parse({ type: 'gauge', id: 'gauge1' })
		const stop = (value: ExpressionOrValue<JsonValue>): JsonObject => ({
			_id: { isExpression: false, value: 'stop1' },
			value,
			color: { isExpression: false, value: 'rgba(0, 255, 0, 1)' },
			gradient: { isExpression: false, value: false },
		})

		test('accepts rows as they are read back, with their ids', () => {
			expect(
				validateStyleElementValues(gauge, null, {
					stops: { isExpression: false, value: [stop({ isExpression: false, value: 10 })] },
				})
			).toEqual({})
		})

		test('accepts a valid expression in a cell', () => {
			expect(
				validateStyleElementValues(gauge, null, {
					stops: { isExpression: false, value: [stop({ isExpression: true, value: '$(internal:time_s)' })] },
				})
			).toEqual({})
		})

		test('refuses no stops, an invalid expression in a cell, or the list as an expression', () => {
			const cases: ExpressionOrValue<JsonValue>[] = [
				{ isExpression: false, value: [] },
				{ isExpression: false, value: [stop({ isExpression: true, value: '(' })] },
				{ isExpression: true, value: '[]' },
			]
			for (const stops of cases) {
				expect(Object.keys(validateStyleElementValues(gauge, null, { stops }))).toEqual(['stops'])
			}
		})
	})
})
