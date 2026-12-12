import type { JsonValue } from 'type-fest'
import { describe, expect, test, vi } from 'vitest'
import type { ResolvedFeedbackStyleOverride } from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import { VARIABLE_UNKNOWN_VALUE } from '@companion-app/shared/Variables.js'
import {
	createElementReferences,
	createParseElementsContext,
	ElementExpressionHelper,
	type ElementReferences,
	type ExpressionReferences,
} from '../../../lib/Graphics/ConvertGraphicsElements/Helper.js'
import type { CompositeElementDefinition, InstanceDefinitions } from '../../../lib/Instance/Definitions.js'
import {
	executeExpression,
	parseVariablesInString,
	type VariableValueCache,
	type VariableValueData,
} from '../../../lib/Variables/Util.js'
import type { VariablesAndExpressionParser } from '../../../lib/Variables/VariablesAndExpressionParser.js'

function val<T>(value: T): ExpressionOrValue<T> {
	return { isExpression: false, value }
}

function expr<T>(value: string): ExpressionOrValue<T> {
	return { isExpression: true, value }
}

/** A boolean/advanced style override (applied as-is, no `this:value` binding). */
function staticOverride(value: ExpressionOrValue<JsonValue | undefined>): ResolvedFeedbackStyleOverride {
	return { value, thisContext: null }
}

/** A value-feedback style override: an expression transform of `$(this:value)`. */
function valueOverride(expression: string, thisValue: JsonValue | undefined): ResolvedFeedbackStyleOverride {
	return { value: { isExpression: true, value: expression }, thisContext: { value: thisValue } }
}

function createMockParser(
	variableValues: Record<string, Record<string, string | number | boolean>> = {}
): VariablesAndExpressionParser {
	const rawVariableValues: VariableValueData = variableValues
	const createCache = (): VariableValueCache => new Map()
	const blinker = null as any

	const buildParser = (raw: VariableValueData, overrides: VariableValues): VariablesAndExpressionParser => {
		const parser = {
			executeExpression: (str: string, requiredType: string | undefined) => {
				const cache = createCache()
				for (const [key, value] of Object.entries(overrides)) {
					cache.set(key, value)
				}
				return executeExpression(blinker, str, raw, requiredType, cache, undefined)
			},
			parseVariables: (str: string) => {
				const cache = createCache()
				for (const [key, value] of Object.entries(overrides)) {
					cache.set(key, value)
				}
				return parseVariablesInString(str, raw, cache, VARIABLE_UNKNOWN_VALUE)
			},
			createChildParser: (childOverrides: VariableValues) => {
				return buildParser(raw, { ...overrides, ...childOverrides })
			},
			// Mirrors VariablesAndExpressionParser.createIsolatedChildParser: no global variable
			// values and only the provided overrides are resolvable.
			createIsolatedChildParser: (childOverrides: VariableValues) => {
				return buildParser({}, { ...childOverrides })
			},
		}
		return parser as unknown as VariablesAndExpressionParser
	}

	return buildParser(rawVariableValues, {})
}

type TestEl = {
	id: string
	strProp: ExpressionOrValue<string | null | undefined>
	numProp: ExpressionOrValue<number>
	boolProp: ExpressionOrValue<boolean>
	enumProp: ExpressionOrValue<string>
	arrProp: ExpressionOrValue<string[]>
	anyProp: ExpressionOrValue<JsonValue | undefined>
	colorProp: ExpressionOrValue<number | string>
}

function makeEl(overrides: Partial<TestEl> = {}): TestEl {
	return {
		id: 'el1',
		strProp: val('hello'),
		numProp: val(42),
		boolProp: val(true),
		enumProp: val('left'),
		arrProp: val([]),
		anyProp: val(99),
		colorProp: val(0xff0000),
		...overrides,
	}
}

function makeHelper(
	element: TestEl,
	variableValues: Record<string, Record<string, string | number | boolean>> = {},
	overrides?: ReadonlyMap<string, ResolvedFeedbackStyleOverride>
): { helper: ElementExpressionHelper<TestEl>; usedVariables: Set<string> } {
	const references = createElementReferences()
	const parser = createMockParser(variableValues)
	const helper = new ElementExpressionHelper(parser, references, element, overrides)
	return { helper, usedVariables: references.usedVariables }
}

function makeGlobalRefs(): ExpressionReferences {
	return {
		variables: { drawn: new Set(), hidden: new Set() },
		compositeElements: { drawn: new Set(), hidden: new Set() },
		referencedLocations: { drawn: new Set(), hidden: new Set() },
		cyclicLocations: new Set(),
		clockCycleMs: 0,
	}
}

function createMockInstanceDefinitions(
	elements: Record<string, Record<string, CompositeElementDefinition>> = {}
): InstanceDefinitions {
	return {
		getCompositeElementDefinition: vi.fn((connectionId: string, elementId: string) => {
			return elements[connectionId]?.[elementId]
		}),
	} as unknown as InstanceDefinitions
}

const mockDrawPixelBuffers = vi.fn(async () => undefined)

function makeCtx(
	options: {
		compositeElements?: Record<string, Record<string, CompositeElementDefinition>>
		variableValues?: Record<string, Record<string, string | number | boolean>>
		feedbackOverrides?: ReadonlyMap<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>
	} = {}
) {
	return createParseElementsContext(
		createMockInstanceDefinitions(options.compositeElements),
		createMockParser(options.variableValues),
		mockDrawPixelBuffers,
		options.feedbackOverrides ?? new Map(),
		true,
		null,
		makeGlobalRefs(),
		new Set(),
		null,
		null,
		new Set()
	)
}

describe('ElementExpressionHelper', () => {
	describe('executeExpressionAndTrackVariables', () => {
		test('returns expression result and tracks referenced variable IDs', () => {
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { x: 10 } })
			const result = helper.executeExpressionAndTrackVariables('$(ns:x) + 1', 'number')
			expect(result.ok).toBe(true)
			if (result.ok) expect(result.value).toBe(11)
			expect(usedVariables.has('ns:x')).toBe(true)
		})

		test('tracks variable IDs even when expression type check fails', () => {
			// Numeric variable with requiredType:'object' forces ok:false (no coercion for object)
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { x: 10 } })
			const result = helper.executeExpressionAndTrackVariables('$(ns:x)', 'object')
			expect(result.ok).toBe(false)
			expect(usedVariables.has('ns:x')).toBe(true)
		})

		test('returns failed result and empty variable set for syntax error', () => {
			const { helper, usedVariables } = makeHelper(makeEl())
			const result = helper.executeExpressionAndTrackVariables(')', undefined)
			expect(result.ok).toBe(false)
			expect(usedVariables.size).toBe(0)
		})

		test('accumulates variables across multiple calls', () => {
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { a: 1, b: 2 } })
			helper.executeExpressionAndTrackVariables('$(ns:a)', undefined)
			helper.executeExpressionAndTrackVariables('$(ns:b)', undefined)
			expect(usedVariables.has('ns:a')).toBe(true)
			expect(usedVariables.has('ns:b')).toBe(true)
		})

		test('empty expression string evaluates to undefined (ok:true, not a syntax error)', () => {
			const { helper } = makeHelper(makeEl())
			const result = helper.executeExpressionAndTrackVariables('', undefined)
			expect(result.ok).toBe(true)
			if (result.ok) expect(result.value).toBeUndefined()
		})
	})

	describe('parseVariablesInString', () => {
		test('substitutes known variables and tracks their IDs', () => {
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { name: 'World' } })
			const result = helper.parseVariablesInString('Hello $(ns:name)!', '')
			expect(result).toBe('Hello World!')
			expect(usedVariables.has('ns:name')).toBe(true)
		})

		test('returns string unchanged when no variable references present', () => {
			const { helper, usedVariables } = makeHelper(makeEl())
			const result = helper.parseVariablesInString('plain text', 'default')
			expect(result).toBe('plain text')
			expect(usedVariables.size).toBe(0)
		})

		test('returns defaultValue and does not throw when parser throws', () => {
			const throwingParser = {
				parseVariables: (): never => {
					throw new Error('parse error')
				},
				executeExpression: (): never => {
					throw new Error('should not be called')
				},
				createChildParser: () => throwingParser,
			} as unknown as VariablesAndExpressionParser
			const helper = new ElementExpressionHelper(throwingParser, createElementReferences(), makeEl(), undefined)
			expect(helper.parseVariablesInString('$(ns:x)', 'fallback')).toBe('fallback')
		})

		test('substitutes multiple variables in one string', () => {
			const { helper } = makeHelper(makeEl(), { ns: { a: 'foo', b: 'bar' } })
			const result = helper.parseVariablesInString('$(ns:a) and $(ns:b)', '')
			expect(result).toBe('foo and bar')
		})

		test('replaces undefined variable reference with VARIABLE_UNKNOWN_VALUE', () => {
			const { helper } = makeHelper(makeEl())
			// ns:missing is not in the variable store
			const result = helper.parseVariablesInString('value: $(ns:missing)', '')
			expect(result).toBe(`value: ${VARIABLE_UNKNOWN_VALUE}`)
		})

		test('returns empty string for empty input', () => {
			const { helper } = makeHelper(makeEl())
			expect(helper.parseVariablesInString('', 'default')).toBe('')
		})
	})

	describe('getUnknown', () => {
		test('returns plain value directly without calling parser', () => {
			const { helper, usedVariables } = makeHelper(makeEl({ anyProp: val(42) }))
			expect(helper.getUnknown('anyProp', 0)).toBe(42)
			expect(usedVariables.size).toBe(0)
		})

		test('evaluates expression and returns resolved value', () => {
			const { helper } = makeHelper(makeEl({ anyProp: expr('$(ns:x) + 1') }), { ns: { x: 5 } })
			expect(helper.getUnknown('anyProp', 0)).toBe(6)
		})

		test('returns defaultValue when expression has syntax error', () => {
			const { helper } = makeHelper(makeEl({ anyProp: expr(')') }))
			expect(helper.getUnknown('anyProp', 'fallback')).toBe('fallback')
		})

		test('returns null plain value as-is', () => {
			const { helper } = makeHelper(makeEl({ anyProp: val(null) }))
			expect(helper.getUnknown('anyProp', 'default')).toBeNull()
		})

		test('returns undefined plain value as-is (not the defaultValue)', () => {
			const { helper } = makeHelper(makeEl({ anyProp: val(undefined) }))
			expect(helper.getUnknown('anyProp', 'default')).toBeUndefined()
		})

		test('returns undefined when expression resolves undefined variable (ok:true but value is undefined)', () => {
			// Missing variable resolves to undefined — ok:true, so defaultValue is NOT used
			const { helper } = makeHelper(makeEl({ anyProp: expr('$(ns:missing)') }))
			expect(helper.getUnknown('anyProp', 'default')).toBeUndefined()
		})
	})

	describe('getParsedString', () => {
		test('parses variables in non-expression string value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val('$(ns:name)') }), { ns: { name: 'World' } })
			expect(helper.getParsedString('strProp', '')).toBe('World')
		})

		test('value-feedback override transforms $(this:value) for a string property', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['strProp', valueOverride('$(this:value)', 'Hello')],
			])
			const { helper } = makeHelper(makeEl({ strProp: val('base') }), {}, overrides)
			expect(helper.getParsedString('strProp', 'default')).toBe('Hello')
		})

		test('value-feedback override resolving to undefined uses the element value, still interpolating variables', () => {
			// `$(ns:missing)` is unknown -> the override resolves to undefined ("no override"), so the element's
			// own template `$(ns:name)` must be rendered AND variable-interpolated.
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['strProp', valueOverride('$(ns:missing)', 'ignored')],
			])
			const { helper } = makeHelper(makeEl({ strProp: val('$(ns:name)') }), { ns: { name: 'World' } }, overrides)
			expect(helper.getParsedString('strProp', 'default')).toBe('World')
		})

		test('value-feedback override resolving to undefined, without a value of its own, returns defaultValue', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['strProp', valueOverride('$(ns:missing)', 'ignored')],
			])
			const { helper } = makeHelper(makeEl({ strProp: undefined }), {}, overrides)
			expect(helper.getParsedString('strProp', 'default')).toBe('default')
		})

		test('evaluates expression and stringifies result', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr('$(ns:count) + 1') }), { ns: { count: 5 } })
			expect(helper.getParsedString('strProp', '')).toBe('6')
		})

		test('expression resolving to undefined (missing variable) returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr('$(ns:missing)') }))
			expect(helper.getParsedString('strProp', 'default')).toBe('default')
		})

		test('null non-expression value stringifies to "null"', () => {
			// stringifyVariableValue(null) = JSON.stringify(null) = 'null'
			const { helper } = makeHelper(makeEl({ strProp: val(null as any) }))
			expect(helper.getParsedString('strProp', 'default')).toBe('null')
		})

		test('undefined non-expression value stringifies to empty string', () => {
			// stringifyVariableValue(undefined) = undefined, then ?? '' gives ''
			const { helper } = makeHelper(makeEl({ strProp: val(undefined as any) }))
			expect(helper.getParsedString('strProp', 'default')).toBe('')
		})
	})

	describe('getExpressionFieldValue', () => {
		test('evaluates its own value as an expression, even when not marked as one', () => {
			const { helper } = makeHelper(makeEl({ anyProp: val('1 + 1') }))
			expect(helper.getExpressionFieldValue('anyProp', 'default')).toBe(2)
		})

		test('value-feedback override resolving to undefined evaluates its own value as an expression', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['anyProp', valueOverride('$(ns:missing)', 'ignored')],
			])
			const { helper } = makeHelper(makeEl({ anyProp: val('1 + 1') }), {}, overrides)
			expect(helper.getExpressionFieldValue('anyProp', 'default')).toBe(2)
		})

		test('value-feedback override resolving to undefined, without a value of its own, returns defaultValue', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['anyProp', valueOverride('$(ns:missing)', 'ignored')],
			])
			const { helper } = makeHelper(makeEl({ anyProp: undefined }), {}, overrides)
			expect(helper.getExpressionFieldValue('anyProp', 'default')).toBe('default')
		})

		test('a successful value-feedback override is not evaluated again', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['anyProp', valueOverride('$(this:value)', '1 + 1')],
			])
			const { helper } = makeHelper(makeEl({ anyProp: val('3') }), {}, overrides)
			expect(helper.getExpressionFieldValue('anyProp', 'default')).toBe('1 + 1')
		})
	})

	describe('evaluateDefaultExpression', () => {
		test('evaluates the default as an expression', () => {
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { count: 5 } })
			expect(helper.evaluateDefaultExpression('$(ns:count) * 2')).toBe(10)
			expect(usedVariables).toEqual(new Set(['ns:count']))
		})

		test('returns the expression itself when it fails, as for a stored default', () => {
			const { helper } = makeHelper(makeEl())
			expect(helper.evaluateDefaultExpression('1 +')).toBe('1 +')
		})
	})

	describe('getNumber', () => {
		test('returns Number() of plain value', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(42) }))
			expect(helper.getNumber('numProp', 0)).toBe(42)
		})

		test('applies scale factor to plain value', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(100) }))
			expect(helper.getNumber('numProp', 0, 0.01)).toBeCloseTo(1)
		})

		test('evaluates expression and applies scale', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:x) * 2') }), { ns: { x: 5 } })
			expect(helper.getNumber('numProp', 0, 2)).toBe(20)
		})

		test('returns defaultValue when expression has syntax error', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr(')') }))
			expect(helper.getNumber('numProp', 99)).toBe(99)
		})

		test('scale defaults to 1 when not provided', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(7) }))
			expect(helper.getNumber('numProp', 0)).toBe(7)
		})

		test('null value coerces to 0 via Number()', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(null) as any }))
			expect(helper.getNumber('numProp', 99)).toBe(0)
		})

		test('undefined value falls back to defaultValue (NaN is treated as missing)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(undefined) as any }))
			expect(helper.getNumber('numProp', 99)).toBe(99)
		})

		test('numeric string value coerces correctly', () => {
			const { helper } = makeHelper(makeEl({ numProp: val('3.14') as any }))
			expect(helper.getNumber('numProp', 0)).toBeCloseTo(3.14)
		})

		test('non-numeric string value falls back to defaultValue (NaN treated as missing)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val('not-a-number') as any }))
			expect(helper.getNumber('numProp', 99)).toBe(99)
		})

		test('expression resolving to undefined (empty expression) returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('') }))
			expect(helper.getNumber('numProp', 99)).toBe(99)
		})

		test('expression resolving to undefined (missing variable) returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:missing)') }))
			expect(helper.getNumber('numProp', 99)).toBe(99)
		})
	})

	describe('getNumberOrNull', () => {
		// --- Plain values ---
		test('returns Number() of a plain numeric value', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(42) }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(42)
		})

		test('preserves an explicit 0 (does not treat it as empty/auto)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(0) }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(0)
		})

		test('coerces a numeric string', () => {
			const { helper } = makeHelper(makeEl({ numProp: val('3.14') as any }))
			expect(helper.getNumberOrNull('numProp', null)).toBeCloseTo(3.14)
		})

		test('null value yields null (auto)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(null) as any }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('undefined value yields null (auto)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(undefined) as any }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('empty-string value yields null (auto)', () => {
			const { helper } = makeHelper(makeEl({ numProp: val('') as any }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('non-numeric string falls back to defaultValue', () => {
			const { helper } = makeHelper(makeEl({ numProp: val('not-a-number') as any }))
			expect(helper.getNumberOrNull('numProp', 7)).toBe(7)
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		// --- Expressions ---
		test('evaluates an expression to a number', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:x) * 2') }), { ns: { x: 5 } })
			expect(helper.getNumberOrNull('numProp', null)).toBe(10)
		})

		test('coerces a numeric-string expression result', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:x)') }), { ns: { x: '40' } })
			expect(helper.getNumberOrNull('numProp', null)).toBe(40)
		})

		// The regression that motivated this method: requesting the 'number' result type coerces
		// null/'' to 0 before we see it, so an expression meaning "auto" would wrongly become 0.
		test('expression resolving to null yields null (not 0)', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:x)') }), { ns: { x: null as any } })
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('expression resolving to an empty string yields null (not 0)', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:x)') }), { ns: { x: '' } })
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('expression resolving to a missing variable yields null', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('$(ns:missing)') }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('empty expression yields null', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr('') }))
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})

		test('expression with a syntax error falls back to defaultValue', () => {
			const { helper } = makeHelper(makeEl({ numProp: expr(')') }))
			expect(helper.getNumberOrNull('numProp', 5)).toBe(5)
		})

		// --- Value-feedback overrides ---
		test('a value-feedback override transforms $(this:value) into a number', () => {
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['numProp', valueOverride('$(this:value) * 2', 21)],
			])
			const { helper } = makeHelper(makeEl({ numProp: val(0) }), {}, overrides)
			expect(helper.getNumberOrNull('numProp', null)).toBe(42)
		})

		test('a value-feedback override resolving to undefined falls back to the element value', () => {
			// undefined = no override
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['numProp', valueOverride('$(this:value)', undefined)],
			])
			const { helper } = makeHelper(makeEl({ numProp: val(7) }), {}, overrides)
			expect(helper.getNumberOrNull('numProp', null)).toBe(7)
		})

		test('a value-feedback override resolving to null yields null (auto), not the element value', () => {
			// null is a real "auto" result, unlike the undefined no-override sentinel
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['numProp', valueOverride('$(this:value)', null)],
			])
			const { helper } = makeHelper(makeEl({ numProp: val(9) }), {}, overrides)
			expect(helper.getNumberOrNull('numProp', null)).toBe(null)
		})
	})

	describe('getColor', () => {
		test('plain number is returned as a number', () => {
			const { helper } = makeHelper(makeEl({ colorProp: val(0xff0000) }))
			expect(helper.getColor('colorProp', 0)).toBe(0xff0000)
		})

		test('numeric string coerces to a number', () => {
			const { helper } = makeHelper(makeEl({ colorProp: val('255') }))
			expect(helper.getColor('colorProp', 0)).toBe(255)
		})

		// Named colors (e.g. 'red') need colord's names plugin, which is not registered - matches parseColor
		test.each(['#ff0000', '#f00', 'rgb(255, 0, 0)', 'rgb(255 0 0)', 'hsl(0, 100%, 50%)', 'rgba(255, 0, 0, 0.5)'])(
			'valid css color string %s is kept as-is',
			(css) => {
				const { helper } = makeHelper(makeEl({ colorProp: val(css) }))
				expect(helper.getColor('colorProp', 0)).toBe(css)
			}
		)

		test('invalid string falls back to defaultValue', () => {
			const { helper } = makeHelper(makeEl({ colorProp: val('not-a-color') }))
			expect(helper.getColor('colorProp', 0x123456)).toBe(0x123456)
		})

		test('expression resolving to a number returns a number', () => {
			const { helper } = makeHelper(makeEl({ colorProp: expr('$(ns:x) * 2') }), { ns: { x: 5 } })
			expect(helper.getColor('colorProp', 0)).toBe(10)
		})

		test('expression resolving to a css color string is kept as a string', () => {
			// This is the regression getNumber fails: a css string expression result must survive
			const { helper } = makeHelper(makeEl({ colorProp: expr('"#00ff00"') }))
			expect(helper.getColor('colorProp', 0)).toBe('#00ff00')
		})

		test('expression with syntax error returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ colorProp: expr(')') }))
			expect(helper.getColor('colorProp', 0x123456)).toBe(0x123456)
		})

		test('preserves alpha by default', () => {
			const withAlpha = makeHelper(makeEl({ colorProp: val(0xff0000 + 0x80 * 0x1000000) }))
			expect(withAlpha.helper.getColor('colorProp', 0)).toBe(0xff0000 + 0x80 * 0x1000000)

			const cssAlpha = makeHelper(makeEl({ colorProp: val('rgba(255, 0, 0, 0.5)') }))
			expect(cssAlpha.helper.getColor('colorProp', 0)).toBe('rgba(255, 0, 0, 0.5)')
		})

		test('discards alpha from a number when allowAlpha is false', () => {
			const { helper } = makeHelper(makeEl({ colorProp: val(0xff0000 + 0x80 * 0x1000000) }))
			expect(helper.getColor('colorProp', 0, false)).toBe(0xff0000)
		})

		test('forces a translucent css string opaque when allowAlpha is false', () => {
			const { helper } = makeHelper(makeEl({ colorProp: val('rgba(255, 0, 0, 0.5)') }))
			expect(helper.getColor('colorProp', 0, false)).toBe('rgb(255, 0, 0)')
		})

		test('leaves an already-opaque value untouched when allowAlpha is false', () => {
			const num = makeHelper(makeEl({ colorProp: val(0xff0000) }))
			expect(num.helper.getColor('colorProp', 0, false)).toBe(0xff0000)

			const css = makeHelper(makeEl({ colorProp: val('#ff0000') }))
			expect(css.helper.getColor('colorProp', 0, false)).toBe('#ff0000')
		})
	})

	describe('getString', () => {
		test('returns null for null plain value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val(null) }))
			expect(helper.getString('strProp', '')).toBeNull()
		})

		test('returns undefined for undefined plain value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val(undefined) }))
			expect(helper.getString('strProp', undefined)).toBeUndefined()
		})

		test('stringifies string plain value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val('hello') }))
			expect(helper.getString('strProp', '')).toBe('hello')
		})

		test('evaluates expression returning a string', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr('"computed"') }))
			expect(helper.getString('strProp', '')).toBe('computed')
		})

		test('returns defaultValue for syntax error expression', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr(')') }))
			expect(helper.getString('strProp', 'fallback')).toBe('fallback')
		})

		test('stringifies boolean plain value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val(true as any) }))
			expect(helper.getString('strProp', '')).toBe('true')
		})

		test('stringifies number plain value', () => {
			const { helper } = makeHelper(makeEl({ strProp: val(42 as any) }))
			expect(helper.getString('strProp', '')).toBe('42')
		})

		test('expression resolving to undefined (empty expression) returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr('') }))
			expect(helper.getString('strProp', 'fallback')).toBe('fallback')
		})

		test('expression resolving to undefined (missing variable) returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ strProp: expr('$(ns:missing)') }))
			expect(helper.getString('strProp', 'fallback')).toBe('fallback')
		})
	})

	describe('getEnum', () => {
		test('returns plain value when it is in the enum list', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('left') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('left')
		})

		test('returns defaultValue when plain value is not in the enum list', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('invalid') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('center')
		})

		test('evaluates expression and returns valid enum value', () => {
			const { helper } = makeHelper(makeEl({ enumProp: expr('"right"') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('right')
		})

		test('returns defaultValue when expression result is not in the enum list', () => {
			const { helper } = makeHelper(makeEl({ enumProp: expr('"unknown"') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('center')
		})

		test('works with numeric enum values', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(2) }))
			expect(helper.getEnum('numProp', [1, 2, 3], 1)).toBe(2)
		})

		test('returns numeric defaultValue for out-of-range plain value', () => {
			const { helper } = makeHelper(makeEl({ numProp: val(99) }))
			expect(helper.getEnum('numProp', [1, 2, 3], 1)).toBe(1)
		})

		test('null plain value returns defaultValue', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val(null) as any }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('center')
		})

		test('expression coerced to string but not in list returns defaultValue', () => {
			// 42 coerces to '42' via requiredType:'string', but '42' is not in the enum
			const { helper } = makeHelper(makeEl({ enumProp: expr('42') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('center')
		})

		test('returns defaultValue for empty expression string', () => {
			const { helper } = makeHelper(makeEl({ enumProp: expr('') }))
			expect(helper.getEnum('enumProp', ['left', 'center', 'right'], 'center')).toBe('center')
		})
	})

	describe('getEnumArray', () => {
		const STYLES = ['italic', 'underline', 'strikethrough'] as const

		test('returns the plain array when all values are in the allowed list', () => {
			const { helper } = makeHelper(makeEl({ arrProp: val(['italic', 'underline']) }))
			expect(helper.getEnumArray('arrProp', STYLES, [])).toEqual(['italic', 'underline'])
		})

		test('filters out values that are not in the allowed list', () => {
			const { helper } = makeHelper(makeEl({ arrProp: val(['italic', 'bogus', 'strikethrough']) }))
			expect(helper.getEnumArray('arrProp', STYLES, [])).toEqual(['italic', 'strikethrough'])
		})

		test('returns empty array when no values match', () => {
			const { helper } = makeHelper(makeEl({ arrProp: val(['bogus', 'nope']) }))
			expect(helper.getEnumArray('arrProp', STYLES, [])).toEqual([])
		})

		test('returns defaultValue when the plain value is not an array', () => {
			const { helper } = makeHelper(makeEl({ arrProp: val('italic' as unknown as string[]) }))
			expect(helper.getEnumArray('arrProp', STYLES, ['underline'])).toEqual(['underline'])
		})

		test('evaluates an expression that produces an array', () => {
			const { helper } = makeHelper(makeEl({ arrProp: expr('["italic", "strikethrough"]') }))
			expect(helper.getEnumArray('arrProp', STYLES, [])).toEqual(['italic', 'strikethrough'])
		})

		test('returns defaultValue when the expression result is not an array', () => {
			const { helper } = makeHelper(makeEl({ arrProp: expr('"italic"') }))
			expect(helper.getEnumArray('arrProp', STYLES, [])).toEqual([])
		})

		test('returns defaultValue when the expression fails', () => {
			const { helper } = makeHelper(makeEl({ arrProp: expr(')') }))
			expect(helper.getEnumArray('arrProp', STYLES, ['italic'])).toEqual(['italic'])
		})
	})

	describe('getTolerantEnum', () => {
		test('matches first character case-insensitively', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('Horizontal') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('horizontal')
		})

		test('matches vertical by first char v', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('vertical') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('vertical')
		})

		test('single character input matches correctly', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('v') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('vertical')
		})

		test('uppercase single character matches', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('H') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'vertical')).toBe('horizontal')
		})

		test('returns defaultValue when no match', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('x') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('horizontal')
		})

		test('empty string returns defaultValue (no first character to match)', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('horizontal')
		})

		test('whitespace-only string returns defaultValue after trimming', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('   ') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('horizontal')
		})

		test('leading whitespace is trimmed before matching first character', () => {
			const { helper } = makeHelper(makeEl({ enumProp: val('  vertical') }))
			expect(helper.getTolerantEnum('enumProp', ['horizontal', 'vertical'], 'horizontal')).toBe('vertical')
		})
	})

	describe('getBoolean', () => {
		test('returns Boolean() of truthy plain value', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val(true) }))
			expect(helper.getBoolean('boolProp', false)).toBe(true)
		})

		test('returns false for falsy plain value', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val(false) }))
			expect(helper.getBoolean('boolProp', true)).toBe(false)
		})

		test('evaluates expression returning a boolean', () => {
			const { helper } = makeHelper(makeEl({ boolProp: expr('1 > 0') }))
			expect(helper.getBoolean('boolProp', false)).toBe(true)
		})

		test('coerces truthy non-boolean expression result to true', () => {
			// $(ns:x) is a number; requiredType:'boolean' coerces it via Boolean()
			const { helper } = makeHelper(makeEl({ boolProp: expr('$(ns:x)') }), { ns: { x: 1 } })
			expect(helper.getBoolean('boolProp', false)).toBe(true)
		})

		test('coerces falsy non-boolean expression result to false', () => {
			const { helper } = makeHelper(makeEl({ boolProp: expr('$(ns:x)') }), { ns: { x: 0 } })
			expect(helper.getBoolean('boolProp', true)).toBe(false)
		})

		test('returns defaultValue when expression has syntax error', () => {
			const { helper } = makeHelper(makeEl({ boolProp: expr(')') }))
			expect(helper.getBoolean('boolProp', true)).toBe(true)
		})

		test('returns defaultValue when expression resolves to a missing value (e.g. disabled connection)', () => {
			// A variable from a disabled connection resolves to undefined; it must not be coerced to
			// false, so a default-true property (e.g. an element's `enabled`) stays enabled.
			const { helper } = makeHelper(makeEl({ boolProp: expr('$(ns:missing)') }))
			expect(helper.getBoolean('boolProp', true)).toBe(true)
		})

		test('numeric 0 is falsy', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val(0 as any) }))
			expect(helper.getBoolean('boolProp', true)).toBe(false)
		})

		test('numeric 1 is truthy', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val(1 as any) }))
			expect(helper.getBoolean('boolProp', false)).toBe(true)
		})

		test('null is falsy', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val(null as any) }))
			expect(helper.getBoolean('boolProp', true)).toBe(false)
		})

		test('undefined (missing property) falls back to defaultValue', () => {
			// A boolean field added to the schema after an element was saved is absent (undefined)
			// and must use its default rather than coercing to false.
			const { helper } = makeHelper(makeEl({ boolProp: val(undefined as any) }))
			expect(helper.getBoolean('boolProp', true)).toBe(true)
			expect(helper.getBoolean('boolProp', false)).toBe(false)
		})

		test('empty string is falsy', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val('' as any) }))
			expect(helper.getBoolean('boolProp', true)).toBe(false)
		})

		test('non-empty string "false" is truthy (Boolean coercion, not parsing)', () => {
			const { helper } = makeHelper(makeEl({ boolProp: val('false' as any) }))
			expect(helper.getBoolean('boolProp', false)).toBe(true)
		})
	})

	describe('getHorizontalAlignment', () => {
		describe('non-expression (exact enum match)', () => {
			test('returns left', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('left') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('left')
			})

			test('returns center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('center') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})

			test('returns right', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('right') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('right')
			})

			test('returns center for invalid value (aliases only work for expressions)', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('start') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})
		})

		describe('expression (first-character matching)', () => {
			test('l → left', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"left"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('left')
			})

			test('s → left', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"start"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('left')
			})

			test('r → right', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"right"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('right')
			})

			test('e → right', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"end"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('right')
			})

			test('c → center (default)', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"center"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})

			test('unrecognised first char → center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"other"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})

			test('failed expression → center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr(')') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})

			test('empty string expression result → center (no first character)', () => {
				// $(ns:missing) with requiredType:'string' coerces undefined → ''
				const { helper } = makeHelper(makeEl({ enumProp: expr('$(ns:missing)') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('center')
			})

			test('expression with leading whitespace uses trimmed first char', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"  left"') }))
				expect(helper.getHorizontalAlignment('enumProp')).toBe('left')
			})
		})
	})

	describe('getVerticalAlignment', () => {
		describe('non-expression (exact enum match)', () => {
			test('returns top', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('top') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('top')
			})

			test('returns center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('center') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})

			test('returns bottom', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('bottom') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('bottom')
			})

			test('returns center for invalid value (aliases only work for expressions)', () => {
				const { helper } = makeHelper(makeEl({ enumProp: val('start') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})
		})

		describe('expression (first-character matching)', () => {
			test('t → top', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"top"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('top')
			})

			test('s → top', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"start"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('top')
			})

			test('b → bottom', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"bottom"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('bottom')
			})

			test('e → bottom', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"end"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('bottom')
			})

			test('c → center (default)', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"center"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})

			test('unrecognised first char → center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"other"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})

			test('failed expression → center', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr(')') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})

			test('empty string expression result → center (no first character)', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('$(ns:missing)') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('center')
			})

			test('expression with leading whitespace uses trimmed first char', () => {
				const { helper } = makeHelper(makeEl({ enumProp: expr('"  top"') }))
				expect(helper.getVerticalAlignment('enumProp')).toBe('top')
			})
		})
	})

	describe('forRow', () => {
		test('wraps plain object values as non-expression ExpressionOrValue', () => {
			const { helper } = makeHelper(makeEl())
			const rowHelper = helper.forRow({ myStr: 'hello', myNum: 42 })
			expect(rowHelper.getString('myStr', '')).toBe('hello')
			expect(rowHelper.getNumber('myNum', 0)).toBe(42)
		})

		test('leaves already-wrapped ExpressionOrValue values as-is', () => {
			const { helper } = makeHelper(makeEl(), { ns: { x: 'world' } })
			const rowHelper = helper.forRow({ myProp: expr<string>('$(ns:x)') })
			expect(rowHelper.getString('myProp', '')).toBe('world')
		})

		test('shares usedVariables set with parent helper', () => {
			const { helper, usedVariables } = makeHelper(makeEl(), { ns: { x: 'world' } })
			const rowHelper = helper.forRow({ myProp: expr<string>('$(ns:x)') })
			rowHelper.getString('myProp', '')
			expect(usedVariables.has('ns:x')).toBe(true)
		})

		test('handles null row gracefully (returns helper with no properties)', () => {
			const { helper } = makeHelper(makeEl())
			expect(() => helper.forRow(null)).not.toThrow()
		})

		test('handles array row gracefully (treated as empty object)', () => {
			const { helper } = makeHelper(makeEl())
			expect(() => helper.forRow(['a', 'b'])).not.toThrow()
		})

		test('handles non-object primitive row gracefully', () => {
			const { helper } = makeHelper(makeEl())
			expect(() => helper.forRow('not an object')).not.toThrow()
		})

		test('row property with undefined value wraps it; getString returns undefined not the default', () => {
			const { helper } = makeHelper(makeEl())
			// undefined gets wrapped as val(undefined); getString returns undefined, not the defaultValue
			const rowHelper = helper.forRow({ myProp: undefined })
			expect(rowHelper.getString('myProp', 'should-not-appear')).toBeUndefined()
		})

		test('row property with null value wraps it; getString returns null', () => {
			const { helper } = makeHelper(makeEl())
			const rowHelper = helper.forRow({ myProp: null })
			expect(rowHelper.getString('myProp', 'should-not-appear')).toBeNull()
		})

		test('row with numeric-like string keys is accessible', () => {
			const { helper } = makeHelper(makeEl())
			const rowHelper = helper.forRow({ '0': 'zero', '1': 'one' })
			expect(rowHelper.getString('0', '')).toBe('zero')
		})

		test('accessing a property absent from the row returns defaultValue instead of throwing', () => {
			// Regression: #getValue returned undefined for missing keys, causing a TypeError on
			// value.isExpression. Gauge rows may omit cells that should default to 0.
			const { helper } = makeHelper(makeEl())
			const rowHelper = helper.forRow({ color: 0xff0000 })
			// getNumber: Number(undefined) = NaN → falls back to defaultValue
			expect(() => rowHelper.getNumber('value', 0)).not.toThrow()
			expect(rowHelper.getNumber('value', 0)).toBe(0)
			// getEnum: undefined not in list → defaultValue
			expect(rowHelper.getEnum('value', ['a', 'b'], 'a')).toBe('a')
			// getString: follows val(undefined) contract — returns undefined, not defaultValue
			expect(rowHelper.getString('value', 'fallback')).toBeUndefined()
		})
	})

	describe('missing element properties', () => {
		test('missing property on base element returns defaultValue instead of throwing', () => {
			// Same crash as the forRow case: elements from deserialised / external data may be
			// missing properties that TypeScript's type claims are present.
			const incompleteEl = { id: 'el1' } // no ExpressionOrValue properties at all
			const helper = new ElementExpressionHelper(
				createMockParser(),
				createElementReferences(),
				incompleteEl as any,
				undefined
			)

			expect(() => helper.getNumber('numProp' as any, 0)).not.toThrow()
			expect(helper.getNumber('numProp' as any, 0)).toBe(0)
			expect(helper.getEnum('enumProp' as any, ['a', 'b'], 'a')).toBe('a')
			// getString follows val(undefined) contract: returns undefined, not defaultValue
			expect(helper.getString('strProp' as any, 'fallback')).toBeUndefined()
		})
	})

	describe('clock cycle propagation', () => {
		// Build a helper exposing its per-element references so we can observe the propagation
		function makeHelperWithRefs(
			element: TestEl,
			variableValues: Record<string, Record<string, string | number | boolean>> = {}
		): { helper: ElementExpressionHelper<TestEl>; refs: ElementReferences } {
			const refs = createElementReferences()
			const helper = new ElementExpressionHelper(createMockParser(variableValues), refs, element, undefined)
			return { helper, refs }
		}

		test('an oscillate expression sets references.clockCycleMs', () => {
			const { helper, refs } = makeHelperWithRefs(makeEl())
			expect(refs.clockCycleMs).toBe(0)
			helper.executeExpressionAndTrackVariables('oscillate(1000)', 'number')
			expect(refs.clockCycleMs).toBe(1000)
		})

		test('a non-oscillate expression leaves clockCycleMs at 0', () => {
			const { helper, refs } = makeHelperWithRefs(makeEl(), { ns: { x: 1 } })
			helper.executeExpressionAndTrackVariables('$(ns:x) + 1', 'number')
			expect(refs.clockCycleMs).toBe(0)
		})

		test('property getters that evaluate an oscillate expression also propagate', () => {
			const { helper, refs } = makeHelperWithRefs(makeEl({ numProp: expr('oscillate(1000)') }))
			helper.getNumber('numProp', 0)
			expect(refs.clockCycleMs).toBe(1000)
		})

		test('variable interpolation never sets clockCycleMs', () => {
			const { helper, refs } = makeHelperWithRefs(makeEl(), { ns: { name: 'World' } })
			helper.parseVariablesInString('Hello $(ns:name)', '')
			expect(refs.clockCycleMs).toBe(0)
		})

		test('a child row helper shares the same references', () => {
			const { helper, refs } = makeHelperWithRefs(makeEl())
			const rowHelper = helper.forRow({ cell: expr<number>('oscillate(1000)') })
			rowHelper.getNumber('cell', 0)
			// The oscillate in the child row flips the parent's shared references
			expect(refs.clockCycleMs).toBe(1000)
		})
	})

	describe('elementOverrides', () => {
		test('override takes precedence over element property value', () => {
			const element = makeEl({ strProp: val('original') })
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([['strProp', staticOverride(val('overridden'))]])
			const { helper } = makeHelper(element, {}, overrides)
			expect(helper.getString('strProp', '')).toBe('overridden')
		})

		test('non-overridden properties use the element value', () => {
			const element = makeEl({ strProp: val('original'), numProp: val(42) })
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([['strProp', staticOverride(val('overridden'))]])
			const { helper } = makeHelper(element, {}, overrides)
			expect(helper.getNumber('numProp', 0)).toBe(42)
		})

		test('override can itself be an expression', () => {
			const element = makeEl({ strProp: val('original') })
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['strProp', staticOverride(expr<JsonValue>('"computed"'))],
			])
			const { helper } = makeHelper(element, {}, overrides)
			expect(helper.getString('strProp', '')).toBe('computed')
		})

		test('override expression tracks its variable IDs', () => {
			const element = makeEl({ strProp: val('original') })
			const overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['strProp', staticOverride(expr<JsonValue>('$(ns:x)'))],
			])
			const { helper, usedVariables } = makeHelper(element, { ns: { x: 'value' } }, overrides)
			helper.getString('strProp', '')
			expect(usedVariables.has('ns:x')).toBe(true)
		})
	})
})

describe('createParseElementsContext', () => {
	describe('createHelper', () => {
		test('each call produces an independent references accumulator', () => {
			const ctx = makeCtx({ variableValues: { ns: { x: 5 } } })
			const { references: r1 } = ctx.createHelper({ id: 'el1', enumProp: expr<string>('$(ns:x)') })
			const { references: r2 } = ctx.createHelper({ id: 'el2', enumProp: val('left') })
			expect(r1).not.toBe(r2)
			expect(r1.usedVariables).not.toBe(r2.usedVariables)
		})

		test('applies feedback overrides to the matching element ID only', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['el1', new Map([['strProp', staticOverride(val('overridden'))]])],
			])
			const ctx = makeCtx({ feedbackOverrides })

			const { helper: h1 } = ctx.createHelper({ id: 'el1', strProp: val('original') })
			const { helper: h2 } = ctx.createHelper({ id: 'el2', strProp: val('original') })

			expect(h1.getString('strProp', '')).toBe('overridden')
			expect(h2.getString('strProp', '')).toBe('original')
		})

		test('element without matching feedback override uses its own property', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['other-id', new Map([['strProp', staticOverride(val('overridden'))]])],
			])
			const ctx = makeCtx({ feedbackOverrides })
			const { helper } = ctx.createHelper({ id: 'el1', strProp: val('original') })
			expect(helper.getString('strProp', '')).toBe('original')
		})

		test('value-feedback override transforms $(this:value) into the property', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['el1', new Map([['numProp', valueOverride('$(this:value) * 2', 21)]])],
			])
			const ctx = makeCtx({ feedbackOverrides })
			const { helper } = ctx.createHelper({ id: 'el1', numProp: val(0) })
			expect(helper.getNumber('numProp', -1)).toBe(42)
		})

		test('value-feedback override returning undefined falls back to the base value', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				// `$(ns:missing)` is unknown, so the expression resolves to undefined -> no override
				['el1', new Map([['strProp', valueOverride('$(ns:missing)', 'ignored')]])],
			])
			const ctx = makeCtx({ feedbackOverrides })
			const { helper } = ctx.createHelper({ id: 'el1', strProp: val('base') })
			expect(helper.getString('strProp', '')).toBe('base')
		})

		test('value-feedback override tracks variables referenced alongside $(this:value)', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['el1', new Map([['numProp', valueOverride('$(this:value) + $(ns:x)', 10)]])],
			])
			const ctx = makeCtx({ feedbackOverrides, variableValues: { ns: { x: 5 } } })
			const { helper, references } = ctx.createHelper({ id: 'el1', numProp: val(0) })
			expect(helper.getNumber('numProp', -1)).toBe(15)
			expect(references.usedVariables.has('ns:x')).toBe(true)
		})

		test('a value-feedback override is not evaluated or tracked until its property is read', () => {
			const feedbackOverrides = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['el1', new Map([['strProp', valueOverride('$(ns:x)', 1)]])],
			])
			const ctx = makeCtx({ feedbackOverrides, variableValues: { ns: { x: 5 } } })
			const { helper, references } = ctx.createHelper({ id: 'el1', strProp: val('base'), numProp: val(0) })

			// Reading a different property must not evaluate the strProp override or register its variables
			helper.getNumber('numProp', -1)
			expect(references.usedVariables.has('ns:x')).toBe(false)

			// Reading the overridden property now evaluates it and registers the dependency
			helper.getString('strProp', '')
			expect(references.usedVariables.has('ns:x')).toBe(true)
		})
	})

	describe('withCompositeChild', () => {
		test('variables injected via propOverrides are resolved in the child context', () => {
			const ctx = makeCtx()
			const child = ctx.withCompositeChild('conn:elem', { 'ns:x': 'injected' })
			const { helper } = child.createHelper({ id: 'el1', strProp: expr<string>('$(ns:x)') })
			expect(helper.getString('strProp', '')).toBe('injected')
		})

		test('injected propOverrides do not affect the parent context', () => {
			const ctx = makeCtx()
			ctx.withCompositeChild('conn:elem', { 'ns:x': 'injected' })
			// Parent parser has no ns:x; missing variable resolves to undefined → defaultValue
			const { helper } = ctx.createHelper({ id: 'el1', strProp: expr<string>('$(ns:x)') })
			expect(helper.getString('strProp', 'default')).toBe('default')
		})

		test('adds the composite to the ancestors of the child context only', () => {
			const ctx = makeCtx()
			const child = ctx.withCompositeChild('conn:elem', {})
			const grandchild = child.withCompositeChild('conn:other', {})
			expect(ctx.compositeAncestors).toEqual(new Set())
			expect(child.compositeAncestors).toEqual(new Set(['conn:elem']))
			expect(grandchild.compositeAncestors).toEqual(new Set(['conn:elem', 'conn:other']))
		})

		test('child context is isolated from parent global variable values', () => {
			const ctx = makeCtx({ variableValues: { ns: { existing: 'base' } } })
			const child = ctx.withCompositeChild('conn:elem', { 'ns:injected': 'extra' })
			// The child can only see its own propOverrides, not the parent's global variables
			const { helper } = child.createHelper({ id: 'el1', strProp: expr<string>('$(ns:existing)') })
			expect(helper.getString('strProp', 'default')).toBe('default')
			// ...but the injected override is resolvable
			const { helper: helper2 } = child.createHelper({ id: 'el2', strProp: expr<string>('$(ns:injected)') })
			expect(helper2.getString('strProp', '')).toBe('extra')
		})
	})

	describe('resolveCompositeElement', () => {
		test('returns the definition when found', () => {
			const definition: CompositeElementDefinition = {
				id: 'elem1',
				name: 'My Element',
				sortKey: null,
				description: undefined,
				options: [],
				elements: [],
			}
			const ctx = makeCtx({ compositeElements: { conn1: { elem1: definition } } })
			expect(ctx.resolveCompositeElement('conn1', 'elem1')).toBe(definition)
		})

		test('returns null when connection not found', () => {
			const ctx = makeCtx()
			expect(ctx.resolveCompositeElement('unknown-conn', 'elem1')).toBeNull()
		})

		test('returns null when element ID not found within connection', () => {
			const definition: CompositeElementDefinition = {
				id: 'elem1',
				name: 'My Element',
				sortKey: null,
				description: undefined,
				options: [],
				elements: [],
			}
			const ctx = makeCtx({ compositeElements: { conn1: { elem1: definition } } })
			expect(ctx.resolveCompositeElement('conn1', 'unknown-elem')).toBeNull()
		})
	})
})
