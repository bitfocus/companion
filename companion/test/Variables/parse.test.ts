import { describe, expect, test } from 'vitest'
import { VARIABLE_UNKNOWN_VALUE } from '@companion-app/shared/Variables.js'
import { parseVariablesInString } from '../../lib/Variables/Util.js'

describe('variable parsing', () => {
	test('undefined string', () => {
		expect(parseVariablesInString(undefined, {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '',
			variableIds: new Set([]),
		})
	})

	test('empty string', () => {
		expect(parseVariablesInString('', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '',
			variableIds: new Set([]),
		})
	})

	test('simple unknown variable', () => {
		expect(parseVariablesInString('$(abc:def)', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: VARIABLE_UNKNOWN_VALUE,
			variableIds: new Set(['abc:def']),
		})
	})
	test('malformed variable', () => {
		expect(parseVariablesInString('$(abc)', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '$(abc)',
			variableIds: new Set([]),
		})
		expect(parseVariablesInString('$(abc:f', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '$(abc:f',
			variableIds: new Set([]),
		})
		expect(parseVariablesInString('$(abc:)', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '$(abc:)',
			variableIds: new Set([]),
		})
		expect(parseVariablesInString('$(:abc)', {}, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '$(:abc)',
			variableIds: new Set([]),
		})
	})

	test('unknown variable', () => {
		const variables = {
			abc: {
				def: 'val1',
			},
		}
		expect(
			parseVariablesInString('$(abc:def2) $(abc2:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)
		).toMatchObject({
			text: `${VARIABLE_UNKNOWN_VALUE} ${VARIABLE_UNKNOWN_VALUE}`,
			variableIds: new Set(['abc:def2', 'abc2:def']),
		})
		expect(parseVariablesInString('$(abc2:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: VARIABLE_UNKNOWN_VALUE,
			variableIds: new Set(['abc2:def']),
		})
	})

	test('basic variable', () => {
		const variables = {
			abc: {
				def: 'val1',
				v2: 'val2',
				3: 'val3',
			},
			another: {
				str: 'vvvv',
			},
		}
		expect(parseVariablesInString('$(abc:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: 'val1',
			variableIds: new Set(['abc:def']),
		})
		expect(
			parseVariablesInString(
				'$(abc:def) $(abc:v2) $(another:str) $(abc:3)',
				variables,
				new Map(),
				VARIABLE_UNKNOWN_VALUE
			)
		).toMatchObject({
			text: 'val1 val2 vvvv val3',
			variableIds: new Set(['abc:def', 'abc:v2', 'another:str', 'abc:3']),
		})
	})

	test('simple inter variable references', () => {
		const variables = {
			abc: {
				def: 'val1',
				v2: 'val2',
				3: 'val3',
			},
			another: {
				str: '$(abc:def) $(abc:3)',
				str2: '$(abc:v2)',
			},
		}
		expect(
			parseVariablesInString('$(another:str) $(abc:v2) $(another:str2)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)
		).toMatchObject({
			text: 'val1 val3 val2 val2',
			variableIds: new Set(['another:str', 'abc:def', 'abc:3', 'abc:v2', 'another:str2', 'abc:v2']),
		})
	})

	test('self referencing variable', () => {
		const variables = {
			abc: {
				def: '$(abc:def) + 1',
			},
		}
		expect(parseVariablesInString('$(abc:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: '$RE + 1',
			variableIds: new Set(['abc:def', 'abc:def']),
		})
	})

	test('many variable references', () => {
		const variables = {
			abc: {
				def: 'val1',
				second: 'val2',
			},
		}

		// More references than the iteration limit, all should be resolved
		const input = '$(abc:def),$(abc:second),'.repeat(150)
		expect(parseVariablesInString(input, variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toMatchObject({
			text: 'val1,val2,'.repeat(150),
			variableIds: new Set(['abc:def', 'abc:second']),
		})
	})

	test('infinite referencing variable', () => {
		const variables = {
			abc: {
				def: '$(abc:second)_1',
				second: '$(abc:def)_2',
			},
		}
		expect(parseVariablesInString('$(abc:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: '$RE_2_1',
			variableIds: new Set(['abc:def', 'abc:second', 'abc:def']),
			clockCycleMs: 0,
		})
		expect(parseVariablesInString('$(abc:second)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: '$RE_1_2',
			variableIds: new Set(['abc:second', 'abc:def', 'abc:second']),
			clockCycleMs: 0,
		})
	})

	test('variable name from variable name', () => {
		const variables = {
			abc: {
				def: 'second',
				second: 'val2',
				third: 'nope',
			},
		}
		expect(parseVariablesInString('$(abc:def)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: 'second',
			variableIds: new Set(['abc:def']),
			clockCycleMs: 0,
		})
		expect(parseVariablesInString('$(abc:$(abc:def))', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: 'val2',
			variableIds: new Set(['abc:def', 'abc:second']),
			clockCycleMs: 0,
		})
		expect(parseVariablesInString('$(abc:$(abc:third))', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: VARIABLE_UNKNOWN_VALUE,
			variableIds: new Set(['abc:third', 'abc:nope']),
			clockCycleMs: 0,
		})
	})

	test('internal:custom_* -> custom:* mapping and rewriting', () => {
		const variables = {
			custom: {
				textual: 'hello',
				numeric: 42,
				bool: false,
			},
		}

		expect(parseVariablesInString('$(internal:custom_textual)', variables, new Map(), VARIABLE_UNKNOWN_VALUE)).toEqual({
			text: 'hello',
			variableIds: new Set(['custom:textual']),
			clockCycleMs: 0,
		})
		expect(
			parseVariablesInString(
				'The answer to the Ultimate Question of Life, the Universe and Everything: $(internal:custom_numeric)',
				variables,
				new Map(),
				VARIABLE_UNKNOWN_VALUE
			)
		).toEqual({
			text: 'The answer to the Ultimate Question of Life, the Universe and Everything: 42',
			variableIds: new Set(['custom:numeric']),
			clockCycleMs: 0,
		})
		expect(
			parseVariablesInString(
				'$(internal:custom_bool): now place variable ref at start',
				variables,
				new Map(),
				VARIABLE_UNKNOWN_VALUE
			)
		).toEqual({
			text: 'false: now place variable ref at start',
			variableIds: new Set(['custom:bool']),
			clockCycleMs: 0,
		})
	})
})
