import { beforeEach, describe, expect, test, vi } from 'vitest'
import { formatLocation } from '@companion-app/shared/ControlId.js'
import type { HorizontalAlignment, VerticalAlignment } from '@companion-app/shared/Graphics/Util.js'
import type { ControlLocationString } from '@companion-app/shared/Model/Common.js'
import type { ResolvedFeedbackStyleOverride } from '@companion-app/shared/Model/EntityModel.js'
import { CompanionFieldVariablesSupport, type ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type {
	ButtonGraphicsBoxDrawElement,
	ButtonGraphicsBoxElement,
	ButtonGraphicsCanvasDrawElement,
	ButtonGraphicsCompositeElement,
	ButtonGraphicsGaugeDrawElement,
	ButtonGraphicsGaugeElement,
	ButtonGraphicsGroupDrawElement,
	ButtonGraphicsGroupElement,
	ButtonGraphicsImageElement,
	ButtonGraphicsReferenceDrawElement,
	ButtonGraphicsReferenceElement,
	ButtonGraphicsTextDrawElement,
	ButtonGraphicsTextElement,
	SomeButtonGraphicsDrawElement,
	SomeButtonGraphicsElement,
} from '@companion-app/shared/Model/StyleLayersModel.js'
import {
	ButtonGraphicsDecorationType,
	ButtonGraphicsElementUsage,
	ButtonGraphicsShowStatusIcons,
	type CompositeElementOptionKey,
} from '@companion-app/shared/Model/StyleModel.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import { VARIABLE_UNKNOWN_VALUE } from '@companion-app/shared/Variables.js'
import { ConvertSomeButtonGraphicsElementForDrawing } from '../../lib/Graphics/ConvertGraphicsElements.js'
import { collectContentHashes } from '../../lib/Graphics/ConvertGraphicsElements/Util.js'
import { ElementConversionCache } from '../../lib/Graphics/ElementConversionCache.js'
import { ImageResult } from '../../lib/Graphics/ImageResult.js'
import type { CompositeElementDefinition, InstanceDefinitions } from '../../lib/Instance/Definitions.js'
import {
	executeExpression,
	parseVariablesInString,
	type VariableValueCache,
	type VariableValueData,
} from '../../lib/Variables/Util.js'
import type { VariablesAndExpressionParser } from '../../lib/Variables/VariablesAndExpressionParser.js'

// Shorthand for usage enum
const USAGE = ButtonGraphicsElementUsage.Automatic

// Helper to create ExpressionOrValue
function val<T>(value: T): ExpressionOrValue<T> {
	return { isExpression: false, value }
}

function expr<T>(value: string): ExpressionOrValue<T> {
	return { isExpression: true, value }
}

// Element factories — provide sensible defaults so each test only specifies what matters.

function makeTextDrawEl(overrides: Partial<ButtonGraphicsTextDrawElement> = {}): ButtonGraphicsTextDrawElement {
	return {
		id: 'elem',
		type: 'text',
		usage: USAGE,
		enabled: true,
		opacity: 1,
		x: 0,
		y: 0,
		width: 100,
		height: 100,
		rotation: 0,
		text: 'Hello',
		fontsize: 100,
		fontsizeAllowShrink: true,
		font: 'companion-sans',
		weight: 'normal',
		styles: [],
		color: 0xffffff,
		halign: 'center',
		valign: 'center',
		outlineColor: 0,
		contentHash: 'hash',
		...overrides,
	}
}

function makeBoxDrawEl(overrides: Partial<ButtonGraphicsBoxDrawElement> = {}): ButtonGraphicsBoxDrawElement {
	return {
		id: 'elem',
		type: 'box',
		usage: USAGE,
		enabled: true,
		opacity: 1,
		x: 0,
		y: 0,
		width: 100,
		height: 100,
		rotation: 0,
		color: 0,
		cornerRadius: 0,
		borderWidth: 0,
		borderColor: 0,
		borderPosition: 'inside',
		contentHash: 'hash',
		...overrides,
	}
}

function makeTextEl(overrides: Partial<ButtonGraphicsTextElement> = {}): ButtonGraphicsTextElement {
	return {
		id: 'text1',
		name: '',
		type: 'text',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(100),
		height: val(100),
		rotation: val(0),
		text: val('Test'),
		fontsize: val(100),
		fontsizeAllowShrink: val(true),
		font: val('companion-sans'),
		weight: val('normal'),
		styles: val([]),
		color: val(0xffffff),
		halign: val('center'),
		valign: val('center'),
		outlineColor: val(0),
		...overrides,
	}
}

function makeBoxEl(overrides: Partial<ButtonGraphicsBoxElement> = {}): ButtonGraphicsBoxElement {
	return {
		id: 'box1',
		name: '',
		type: 'box',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(100),
		height: val(100),
		rotation: val(0),
		color: val(0),
		cornerRadius: val(0),
		borderWidth: val(0),
		borderColor: val(0),
		borderPosition: val('inside'),
		...overrides,
	}
}

function makeImageEl(overrides: Partial<ButtonGraphicsImageElement> = {}): ButtonGraphicsImageElement {
	return {
		id: 'image1',
		name: '',
		type: 'image',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(72),
		height: val(72),
		rotation: val(0),
		base64Image: val(null),
		halign: val('center'),
		valign: val('center'),
		fillMode: val('fit'),
		...overrides,
	}
}

function makeGroupEl(
	children: SomeButtonGraphicsElement[],
	overrides: Partial<ButtonGraphicsGroupElement> = {}
): ButtonGraphicsGroupElement {
	return {
		id: 'group1',
		name: '',
		type: 'group',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(100),
		height: val(100),
		rotation: val(0),
		squareCoords: val(false),
		...overrides,
		children,
	}
}

function makeGaugeEl(overrides: Partial<ButtonGraphicsGaugeElement> = {}): ButtonGraphicsGaugeElement {
	return {
		id: 'gauge1',
		name: '',
		type: 'gauge',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(100),
		height: val(100),
		rotation: val(0),
		value: val(50),
		min: val(0),
		max: val(100),
		origin: val(0),
		symmetric: val(false),
		orientation: val('horizontal'),
		reverse: val(false),
		trackWidth: val(100),
		startAngle: val(0),
		endAngle: val(360),
		ringWidth: val(20),
		roundedEnds: val(true),
		fillEnabled: val(true),
		multiColour: val(true),
		fillWidth: val(100),
		stops: val([
			{ value: 0, color: 0x00ff00, gradient: false },
			{ value: 66, color: 0xffff00, gradient: false },
			{ value: 85, color: 0xff0000, gradient: false },
		]),
		markerEnabled: val(false),
		markerValue: val(null),
		markerColor: val(0xffffff),
		markerWidth: val(15),
		trackStyle: val('transparent'),
		trackAmount: val(70),
		...overrides,
	}
}

function makeReferenceEl(overrides: Partial<ButtonGraphicsReferenceElement> = {}): ButtonGraphicsReferenceElement {
	return {
		id: 'ref1',
		name: '',
		type: 'reference',
		pinnedProperties: [],
		usage: USAGE,
		enabled: val(true),
		opacity: val(100),
		x: val(0),
		y: val(0),
		width: val(100),
		height: val(100),
		rotation: val(0),
		location: val(''),
		...overrides,
	}
}

/**
 * Creates a minimal mock ImageResult for use in reference element tests.
 */
function createMockImageResult(
	drawElements: SomeButtonGraphicsDrawElement[] = [],
	referencedLocations: ReadonlySet<ControlLocationString> = new Set()
): ImageResult {
	return new ImageResult(undefined, null, 1, 0, async () => Buffer.alloc(0), drawElements, referencedLocations)
}

/**
 * Creates a mock parser that uses the real parsing functions internally.
 * This ensures the test behavior matches production behavior.
 */
function createMockParser(
	variableValues: Record<string, Record<string, string | number | boolean>> = {}
): VariablesAndExpressionParser {
	// Convert the simple variableValues to the nested structure expected by the real functions
	const rawVariableValues: VariableValueData = variableValues

	// Create a cache that will be used across all calls
	const createCache = (): VariableValueCache => new Map()

	const blinker = null as any

	const buildParser = (raw: VariableValueData, overrides: VariableValues): VariablesAndExpressionParser => {
		const parser = {
			executeExpression: (str: string, requiredType: string | undefined) => {
				const cache = createCache()
				// Inject overrides into the cache
				for (const [key, value] of Object.entries(overrides)) {
					cache.set(key, value)
				}
				return executeExpression(blinker, str, raw, requiredType, cache, undefined)
			},
			parseVariables: (str: string) => {
				const cache = createCache()
				// Inject overrides into the cache
				for (const [key, value] of Object.entries(overrides)) {
					cache.set(key, value)
				}
				return parseVariablesInString(str, raw, cache, VARIABLE_UNKNOWN_VALUE)
			},
			createChildParser: (childOverrides: VariableValues) => {
				return buildParser(raw, { ...overrides, ...childOverrides })
			},
			// Mirrors VariablesAndExpressionParser.createCustomElementChildParser: the global variable values, but
			// not the overrides of the parent
			createCustomElementChildParser: (childOverrides: VariableValues) => {
				return buildParser(raw, { ...childOverrides })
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

// Create mock InstanceDefinitions
function createMockInstanceDefinitions(
	compositeElements: Record<string, Record<string, CompositeElementDefinition>> = {}
): InstanceDefinitions {
	return {
		getCompositeElementDefinition: vi.fn((connectionId: string, elementId: string) => {
			return compositeElements[connectionId]?.[elementId]
		}),
	} as unknown as InstanceDefinitions
}

// Mock for drawPixelBuffers
const mockDrawPixelBuffers = vi.fn(async () => undefined)

describe('collectContentHashes', () => {
	test('returns empty array for empty elements', () => {
		const result = collectContentHashes([])
		expect(result).toEqual([])
	})

	test('collects hash from single element', () => {
		const elements: SomeButtonGraphicsDrawElement[] = [makeTextDrawEl({ id: 'elem1', contentHash: 'hash123' })]

		const result = collectContentHashes(elements)
		expect(result).toEqual(['hash123'])
	})

	test('collects hashes from multiple elements', () => {
		const elements: SomeButtonGraphicsDrawElement[] = [
			makeTextDrawEl({ id: 'elem1', contentHash: 'hash1' }),
			makeBoxDrawEl({ id: 'elem2', x: 10, y: 10, width: 50, height: 50, color: 0xff0000, contentHash: 'hash2' }),
		]

		const result = collectContentHashes(elements)
		expect(result).toEqual(['hash1', 'hash2'])
	})

	test('collects hashes from nested group elements with structural markers', () => {
		const elements: SomeButtonGraphicsDrawElement[] = [
			{
				id: 'group1',
				type: 'group',
				usage: USAGE,
				enabled: true,
				opacity: 1,
				x: 0,
				y: 0,
				width: 100,
				height: 100,
				rotation: 0,
				squareCoords: false,
				contentHash: 'groupHash',
				children: [makeTextDrawEl({ id: 'child1', width: 50, height: 50, contentHash: 'childHash' })],
			},
		]

		const result = collectContentHashes(elements)
		expect(result).toEqual(['groupHash', '[', 'childHash', ']'])
	})

	test('handles deeply nested groups', () => {
		const elements: SomeButtonGraphicsDrawElement[] = [
			{
				id: 'outer',
				type: 'group',
				usage: USAGE,
				enabled: true,
				opacity: 1,
				x: 0,
				y: 0,
				width: 100,
				height: 100,
				rotation: 0,
				squareCoords: false,
				contentHash: 'outerHash',
				children: [
					{
						id: 'inner',
						type: 'group',
						usage: USAGE,
						enabled: true,
						opacity: 1,
						x: 0,
						y: 0,
						width: 50,
						height: 50,
						rotation: 0,
						squareCoords: false,
						contentHash: 'innerHash',
						children: [makeBoxDrawEl({ id: 'leaf', width: 25, height: 25, contentHash: 'leafHash' })],
					},
				],
			},
		]

		const result = collectContentHashes(elements)
		expect(result).toEqual(['outerHash', '[', 'innerHash', '[', 'leafHash', ']', ']'])
	})

	test('handles group without children', () => {
		const elements: SomeButtonGraphicsDrawElement[] = [
			{
				id: 'emptyGroup',
				type: 'group',
				usage: USAGE,
				enabled: true,
				opacity: 1,
				x: 0,
				y: 0,
				width: 100,
				height: 100,
				rotation: 0,
				squareCoords: false,
				contentHash: 'emptyGroupHash',
				children: [],
			},
		]

		const result = collectContentHashes(elements)
		expect(result).toEqual(['emptyGroupHash', '[', ']'])
	})
})

describe('ConvertSomeButtonGraphicsElementForDrawing', () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	describe('canvas element conversion', () => {
		test('converts canvas element with default decoration', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'canvas1',
					name: '',
					type: 'canvas',
					usage: USAGE,
					decoration: val(ButtonGraphicsDecorationType.FollowDefault),
					showStatusIcons: val(ButtonGraphicsShowStatusIcons.FollowDefault),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'canvas1',
				type: 'canvas',
				decoration: ButtonGraphicsDecorationType.FollowDefault,
			})
			expect(result.elements[0].contentHash).toBeTruthy()
		})
	})

	describe('text element conversion', () => {
		test('converts basic text element', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Hello World') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'text1',
				type: 'text',
				text: 'Hello World',
				fontsize: 100,
				fontsizeAllowShrink: true,
				font: 'companion-sans',
				color: 0xffffff,
			})
		})

		test('keeps a translucent color (the text color field allows alpha)', async () => {
			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				[makeTextEl({ color: val('rgba(255, 0, 0, 0.5)') })],
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({ type: 'text', color: 'rgba(255, 0, 0, 0.5)' })
		})

		test('filters disabled text element when onlyEnabled is true', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Hello'), enabled: val(false) })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(0)
		})

		test('keeps disabled element when onlyEnabled is false', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Hello'), enabled: val(false) })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				false,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect((result.elements[0] as { enabled: boolean }).enabled).toBe(false)
		})

		test('parses variables in text', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Value: $(test:myvar)') })]

			const mockParser = createMockParser({ test: { myvar: 'HELLO' } })

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				mockParser,
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({
				type: 'text',
				text: 'Value: HELLO',
			})
		})

		test('respects font property', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'text-sans', text: val('Sans') }),
				makeTextEl({ id: 'text-mono', text: val('Mono'), font: val('companion-mono') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(2)
			expect(result.elements[0]).toMatchObject({ type: 'text', font: 'companion-sans' })
			expect(result.elements[1]).toMatchObject({ type: 'text', font: 'companion-mono' })
		})

		test('resolves weight and styles properties', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'text-plain', text: val('Plain') }),
				makeTextEl({
					id: 'text-styled',
					text: val('Styled'),
					weight: val('bold'),
					styles: val(['italic', 'underline']),
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(2)
			expect(result.elements[0]).toMatchObject({ type: 'text', weight: 'normal', styles: [] })
			expect(result.elements[1]).toMatchObject({ type: 'text', weight: 'bold', styles: ['italic', 'underline'] })
		})

		test('filters invalid style values and defaults unknown weight', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({
					id: 'text-bad',
					text: val('Bad'),
					weight: val('heavy' as 'normal'),
					styles: val(['italic', 'bogus'] as ('italic' | 'underline' | 'strikethrough')[]),
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({ type: 'text', weight: 'normal', styles: ['italic'] })
		})
	})

	describe('box element conversion', () => {
		test('converts box element', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeBoxEl({
					x: val(10),
					y: val(20),
					width: val(50),
					height: val(60),
					color: val(0xff0000),
					cornerRadius: val(40),
					borderWidth: val(2),
					borderColor: val(0x00ff00),
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'box1',
				type: 'box',
				x: 0.1, // 10 * 0.01
				y: 0.2, // 20 * 0.01
				width: 0.5, // 50 * 0.01
				height: 0.6, // 60 * 0.01
				color: 0xff0000,
				cornerRadius: 0.4, // 40 * 0.01
				borderWidth: 0.02, // 2 * 0.01
				borderColor: 0x00ff00,
			})
		})

		test('keeps a css color string (plain value)', async () => {
			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				[makeBoxEl({ color: val('#ff8800') })],
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({ type: 'box', color: '#ff8800' })
		})

		test('keeps a css color string returned by an expression', async () => {
			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				[makeBoxEl({ color: expr('"#ff8800"') })],
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({ type: 'box', color: '#ff8800' })
		})

		test('keeps a translucent color (the box color field allows alpha)', async () => {
			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				[makeBoxEl({ color: val('rgba(255, 0, 0, 0.5)') })],
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({ type: 'box', color: 'rgba(255, 0, 0, 0.5)' })
		})
	})

	describe('image element conversion', () => {
		test('converts image element', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeImageEl({ base64Image: val('data:image/png;base64,abc123') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'image1',
				type: 'image',
				base64Image: 'data:image/png;base64,abc123',
				fillMode: 'fit',
			})
		})
	})

	describe('line element conversion', () => {
		test('converts line element', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'line1',
					name: '',
					type: 'line',
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					fromX: val(0),
					fromY: val(0),
					toX: val(100),
					toY: val(100),
					borderWidth: val(3),
					borderColor: val(0xffff00),
					borderPosition: val('left'),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'line1',
				type: 'line',
				fromX: 0,
				fromY: 0,
				toX: 1, // line coords not scaled
				toY: 1,
				borderWidth: 0.03, // 3 * 0.01
				borderPosition: 'left',
			})
		})
	})

	describe('circle element conversion', () => {
		test('converts circle element', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'circle1',
					name: '',
					type: 'circle',
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(10),
					y: val(10),
					width: val(50),
					height: val(50),
					color: val(0x00ff00),
					borderWidth: val(1),
					borderColor: val(0xff0000),
					borderPosition: val('inside'),
					startAngle: val(0),
					endAngle: val(360),
					drawSlice: val(false),
					borderOnlyArc: val(false),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0]).toMatchObject({
				id: 'circle1',
				type: 'circle',
				x: 0.1, // 10 * 0.01
				y: 0.1,
				width: 0.5, // 50 * 0.01
				height: 0.5,
				color: 0x00ff00,
			})
		})
	})

	describe('group element conversion', () => {
		test('converts group element with children', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeGroupEl([makeTextEl({ id: 'child1', width: val(50), height: val(50), text: val('Child') })]),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('group')
			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(groupElement.children).toHaveLength(1)
			expect(groupElement.children[0]).toMatchObject({
				id: 'child1',
				type: 'text',
				text: 'Child',
			})
		})

		test('filters disabled children in group when onlyEnabled is true', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeGroupEl([
					makeTextEl({ id: 'child1', width: val(50), height: val(50), text: val('Disabled'), enabled: val(false) }),
					makeTextEl({ id: 'child2', width: val(50), height: val(50), text: val('Enabled') }),
				]),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(groupElement.children).toHaveLength(1)
			expect(groupElement.children[0].id).toBe('child2')
		})
	})

	describe('expression evaluation', () => {
		test('evaluates expressions in element properties', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ x: expr<number>('10 + 5') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			// Note: x position is divided by 100 during conversion (0.01 scale), so 15 -> 0.15
			expect(result.elements[0]).toMatchObject({
				x: 0.15,
			})
		})
	})

	describe('variable tracking', () => {
		test('tracks referenced variables', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('$(test:var1) and $(test:var2)') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { var1: 'A', var2: 'B' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.variables.drawn.has('test:var1')).toBe(true)
			expect(result.variables.drawn.has('test:var2')).toBe(true)
		})

		test('tracks referenced variables in expression', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ text: val('abc'), height: expr<number>('$(test:var3)') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { var3: 10 } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.variables.drawn.has('test:var3')).toBe(true)
		})
	})

	describe('caching', () => {
		test('uses cache when available', async () => {
			const cache = new ElementConversionCache()

			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Cached text') })]

			// First conversion
			await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Cache should now contain the element
			const cachedEntry = cache.get('text1')
			expect(cachedEntry).toBeDefined()
			expect(cachedEntry?.drawElement).toBeDefined()

			// Second conversion with same elements should use cache
			const getSpy = vi.spyOn(cache, 'get')
			await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Verify cache was queried
			expect(getSpy).toHaveBeenCalledWith('text1')
			// Verify cache entry was returned (not undefined)
			expect(getSpy.mock.results[0].value).toBe(cachedEntry)
		})

		test('invalidates cache when variables change', async () => {
			const cache = new ElementConversionCache()

			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('$(test:myvar)') })]

			// First conversion
			const result1 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { myvar: 'A' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Queue invalidation for the variable and apply it
			cache.queueInvalidateVariables(new Set(['test:myvar']))
			cache.applyQueuedInvalidations()

			// Second conversion with different variable value
			const result2 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { myvar: 'B' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Content should be different
			expect((result2.elements[0] as { text: string }).text).toBe('B')
			expect((result1.elements[0] as { text: string }).text).toBe('A')
		})

		test('purges stale cache entries', async () => {
			const cache = new ElementConversionCache()

			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ text: val('Test') }),
				makeTextEl({ id: 'text2', text: val('Test2') }),
			]

			// First conversion with both elements
			await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			expect(cache.get('text1')).toBeDefined()
			expect(cache.get('text2')).toBeDefined()

			// Second conversion with only one element
			await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				[elements[0]],
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Cache should now only have text1
			expect(cache.get('text1')).toBeDefined()
			expect(cache.get('text2')).toBeUndefined()
		})

		test('preserves child cache entries when parent group is disabled', async () => {
			const cache = new ElementConversionCache()

			const elements: SomeButtonGraphicsElement[] = [
				makeGroupEl([makeTextEl({ id: 'child1', width: val(50), height: val(50), text: val('Child text') })]),
			]

			// First conversion with enabled group - populates cache for group and child
			await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Verify both are cached
			expect(cache.get('group1')).toBeDefined()
			expect(cache.get('child1')).toBeDefined()

			// Spy on cache.set to track new cache entries
			const setSpy = vi.spyOn(cache, 'set')

			// Disable the group
			const disabledElements: SomeButtonGraphicsElement[] = [
				{
					...elements[0],
					enabled: val(false),
				} as SomeButtonGraphicsElement,
			]

			// Invalidate the group cache entry since enabled changed
			cache.queueInvalidate('group1')

			// Second conversion with disabled group
			let result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				disabledElements,
				new Map(),
				true,
				cache,
				null,
				null
			)
			expect(result.elements).toHaveLength(0)

			// Child should still be cached (not purged) even though group is disabled
			expect(cache.get('child1')).toBeDefined()

			// Re-enable the group
			cache.queueInvalidate('group1')
			setSpy.mockClear()

			// Third conversion with re-enabled group
			result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Should have the group with its child
			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('group')
			expect((result.elements[0] as ButtonGraphicsGroupDrawElement).children).toHaveLength(1)

			// Child should NOT have been re-added to cache (it was already cached)
			const childSetCalls = setSpy.mock.calls.filter((call) => call[0] === 'child1')
			expect(childSetCalls).toHaveLength(0)
		})

		test("reports a disabled group's cached children variables as hiddenVariables", async () => {
			const cache = new ElementConversionCache()

			const elements: SomeButtonGraphicsElement[] = [
				makeGroupEl([makeTextEl({ id: 'child1', text: val('$(test:myvar)') })]),
			]

			// First conversion with the group enabled - draws the child and tracks its variable as used.
			const enabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { myvar: 'A' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)
			expect(enabledResult.variables.drawn.has('test:myvar')).toBe(true)
			expect(enabledResult.variables.hidden.has('test:myvar')).toBe(false)

			// Disable the group - the child is no longer drawn but its cache entry is preserved.
			const disabledElements: SomeButtonGraphicsElement[] = [
				{ ...elements[0], enabled: val(false) } as SomeButtonGraphicsElement,
			]
			cache.queueInvalidate('group1')

			const disabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { myvar: 'A' } }),
				mockDrawPixelBuffers,
				disabledElements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// The child's variable is now reported as hidden (not used), so a change to it can still evict
			// the stale cache entry even though the child was not drawn.
			expect(disabledResult.variables.drawn.has('test:myvar')).toBe(false)
			expect(disabledResult.variables.hidden.has('test:myvar')).toBe(true)
		})

		test("reports a disabled group's cached composite child as a hiddenCompositeElement", async () => {
			const cache = new ElementConversionCache()

			const mockDefinitions = createMockInstanceDefinitions({
				test: {
					myComposite: {
						id: 'myComposite',
						name: 'My Composite',
						sortKey: null,
						warning: null,
						description: undefined,
						elements: [makeTextEl({ id: 'inner-text', text: val('inner') })],
						options: [],
						optionsVariableLabel: 'options',
					},
				},
			})

			const compositeChild: SomeButtonGraphicsElement = {
				id: 'composite1',
				name: '',
				type: 'composite',
				rotation: val(0),
				usage: USAGE,
				connectionId: 'test',
				elementId: 'myComposite',
				enabled: val(true),
				opacity: val(100),
				x: val(0),
				y: val(0),
				width: val(100),
				height: val(100),
				pinnedProperties: [],
			}
			const elements: SomeButtonGraphicsElement[] = [makeGroupEl([compositeChild])]

			const enabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				mockDefinitions,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)
			expect(enabledResult.compositeElements.drawn.has('test:myComposite')).toBe(true)
			expect(enabledResult.compositeElements.hidden.has('test:myComposite')).toBe(false)

			// Disable the group - the composite child is preserved but no longer drawn.
			const disabledElements: SomeButtonGraphicsElement[] = [
				{ ...elements[0], enabled: val(false) } as SomeButtonGraphicsElement,
			]
			cache.queueInvalidate('group1')

			const disabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				mockDefinitions,
				createMockParser(),
				mockDrawPixelBuffers,
				disabledElements,
				new Map(),
				true,
				cache,
				null,
				null
			)
			expect(disabledResult.compositeElements.drawn.has('test:myComposite')).toBe(false)
			expect(disabledResult.compositeElements.hidden.has('test:myComposite')).toBe(true)
		})

		test("reports a disabled group's cached reference child as a hiddenReferencedLocation", async () => {
			const cache = new ElementConversionCache()
			const getRenderAtLocation = vi.fn(() => createMockImageResult([makeTextDrawEl({ id: 'ref-text', text: 'Hi' })]))

			const elements: SomeButtonGraphicsElement[] = [makeGroupEl([makeReferenceEl({ location: val('2/0/0') })])]

			const enabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)
			expect(enabledResult.referencedLocations.drawn.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(
				true
			)
			expect(enabledResult.referencedLocations.hidden.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(
				false
			)

			// Disable the group - the reference child is preserved but no longer drawn.
			const disabledElements: SomeButtonGraphicsElement[] = [
				{ ...elements[0], enabled: val(false) } as SomeButtonGraphicsElement,
			]
			cache.queueInvalidate('group1')

			const disabledResult = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				disabledElements,
				new Map(),
				true,
				cache,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)
			expect(disabledResult.referencedLocations.drawn.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(
				false
			)
			expect(disabledResult.referencedLocations.hidden.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(
				true
			)
		})

		test('preserves nested child cache entries when parent composite is disabled', async () => {
			const cache = new ElementConversionCache()

			const compositeElements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'inner-text', text: val('Composite inner') }),
			]

			const mockDefinitions = createMockInstanceDefinitions({
				test: {
					myComposite: {
						id: 'myComposite',
						name: 'My Composite',
						sortKey: null,
						warning: null,
						description: undefined,
						elements: compositeElements,
						options: [],
						optionsVariableLabel: 'options',
					},
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'composite1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					connectionId: 'test',
					elementId: 'myComposite',
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
				},
			]

			// Spy on cache.set to track what gets cached
			const setSpy = vi.spyOn(cache, 'set')
			const getSpy = vi.spyOn(cache, 'get')

			// First conversion with enabled composite
			await ConvertSomeButtonGraphicsElementForDrawing(
				mockDefinitions,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Find the child cache key from the spy calls (includes the propOverridesHash prefix)
			const childSetCall = setSpy.mock.calls.find((call) => call[0].includes('inner-text'))
			expect(childSetCall).toBeDefined()
			const childKey = childSetCall![0]

			// Reset spies for the next phase
			setSpy.mockClear()
			getSpy.mockClear()

			// Disable the composite
			const disabledElements: SomeButtonGraphicsElement[] = [
				{
					...elements[0],
					enabled: val(false),
				} as SomeButtonGraphicsElement,
			]

			cache.queueInvalidate('composite1')

			// Second conversion with disabled composite
			await ConvertSomeButtonGraphicsElementForDrawing(
				mockDefinitions,
				createMockParser(),
				mockDrawPixelBuffers,
				disabledElements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Child should still be in cache (verify by checking cache.get returns a value)
			expect(cache.get(childKey)).toBeDefined()

			// Re-enable and convert again
			cache.queueInvalidate('composite1')
			setSpy.mockClear()

			await ConvertSomeButtonGraphicsElementForDrawing(
				mockDefinitions,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			// Child should NOT have been re-cached (cache hit)
			const childSetCalls = setSpy.mock.calls.filter((call) => call[0] === childKey)
			expect(childSetCalls).toHaveLength(0)
		})

		test('cache hit still propagates referencedLocation into global referencedLocations', async () => {
			const cache = new ElementConversionCache()
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [makeTextDrawEl({ id: 'ref-text', text: 'Hi' })]
			const mockRender = createMockImageResult(referencedDrawElements)
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('2/0/0') })]

			// First call — populates cache
			const result1 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)
			expect(result1.referencedLocations.drawn.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(true)

			// Second call — cache hit path
			const result2 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)
			// Must still report '2/0/0' even though element was served from cache
			expect(result2.referencedLocations.drawn.has(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBe(true)
		})
	})

	describe('feedback overrides', () => {
		test('applies feedback overrides to element', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Original') })]

			// feedbackOverrides is Map<elementId, Map<propertyName, ResolvedFeedbackStyleOverride>>
			const text1Overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['text', { value: val('Overridden'), thisContext: null }],
			])
			const globalReferences = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['text1', text1Overrides],
			])

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				globalReferences,
				true,
				null,
				null,
				null
			)

			expect((result.elements[0] as { text: string }).text).toBe('Overridden')
		})

		test('applies a value-feedback override as an expression transform of $(this:value)', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Original') })]

			// A value feedback binds its value to $(this:value); the override is an expression transform of it
			const text1Overrides = new Map<string, ResolvedFeedbackStyleOverride>([
				['text', { value: { isExpression: true, value: '$(this:value) * 2' }, thisContext: { value: 21 } }],
			])
			const globalReferences = new Map<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>([
				['text1', text1Overrides],
			])

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				globalReferences,
				true,
				null,
				null,
				null
			)

			expect((result.elements[0] as { text: string }).text).toBe('42')
		})
	})

	describe('content hash stability', () => {
		test('produces same content hash for same input', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Stable text') })]

			const result1 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const result2 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result1.elements[0].contentHash).toBe(result2.elements[0].contentHash)
		})

		test('produces different content hash for different input', async () => {
			const elements1: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Text A') })]

			const elements2: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Text B') })]

			const result1 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements1,
				new Map(),
				true,
				null,
				null,
				null
			)

			const result2 = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements2,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result1.elements[0].contentHash).not.toBe(result2.elements[0].contentHash)
		})
	})

	describe('composite element conversion', () => {
		test('converts composite element to group', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'composite1',
				name: 'Test Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [],
				optionsVariableLabel: 'options',
				elements: [makeTextEl({ id: 'child1', text: val('Inside Composite') })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					composite1: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'composite1',
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('group')
			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(groupElement.children).toHaveLength(1)
			expect(groupElement.children[0]).toMatchObject({
				type: 'text',
				text: 'Inside Composite',
			})
		})

		function makeCompositeEl(elementId: string, overrides: Partial<ButtonGraphicsCompositeElement> = {}) {
			return {
				id: 'comp1',
				name: '',
				type: 'composite',
				rotation: val(0),
				pinnedProperties: [],
				usage: USAGE,
				enabled: val(true),
				opacity: val(100),
				x: val(0),
				y: val(0),
				width: val(100),
				height: val(100),
				connectionId: 'test-connection',
				elementId,
				...overrides,
			} satisfies ButtonGraphicsCompositeElement
		}

		function makeDefinition(id: string, elements: SomeButtonGraphicsElement[]): CompositeElementDefinition {
			return {
				id,
				name: id,
				sortKey: null,
				description: '',
				options: [],
				optionsVariableLabel: 'options',
				elements,
				warning: null,
			}
		}

		async function convert(
			instanceDefs: InstanceDefinitions,
			elements: SomeButtonGraphicsElement[],
			cache: ElementConversionCache | null
		) {
			return ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)
		}

		function placeholderText(element: SomeButtonGraphicsDrawElement | undefined): string | undefined {
			const group = element as ButtonGraphicsGroupDrawElement
			const text = group.children.find((c) => c.type === 'text')
			return text?.text
		}

		test('applies rotation to the group', async () => {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': { composite1: makeDefinition('composite1', [makeTextEl({ id: 'child1' })]) },
			})

			const result = await convert(instanceDefs, [makeCompositeEl('composite1', { rotation: val(45) })], null)

			expect(result.elements[0]).toMatchObject({ type: 'group', rotation: 45 })
		})

		test('defaults rotation to 0 when absent', async () => {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': { composite1: makeDefinition('composite1', [makeTextEl({ id: 'child1' })]) },
			})
			const { rotation: _rotation, ...element } = makeCompositeEl('composite1')

			const result = await convert(instanceDefs, [element as SomeButtonGraphicsElement], null)

			expect(result.elements[0]).toMatchObject({ type: 'group', rotation: 0 })
		})

		test('draws a placeholder for a missing composite definition', async () => {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': { composite1: makeDefinition('composite1', []) },
			})

			const result = await convert(instanceDefs, [makeCompositeEl('nonexistent')], null)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('group')
			expect(placeholderText(result.elements[0])).toBe('Missing\nElement')
			expect([...result.compositeElements.drawn]).toEqual(['test-connection:nonexistent'])
		})

		test('draws nothing for a disabled composite with a missing definition', async () => {
			const instanceDefs = createMockInstanceDefinitions({})

			const result = await convert(instanceDefs, [makeCompositeEl('nonexistent', { enabled: val(false) })], null)

			expect(result.elements).toHaveLength(0)
		})

		test('draws a placeholder for a composite that contains itself', async () => {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					loop: makeDefinition('loop', [makeTextEl({ id: 'text' }), makeCompositeEl('loop', { id: 'self' })]),
				},
			})

			const result = await convert(instanceDefs, [makeCompositeEl('loop')], null)

			const outer = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(outer.children).toHaveLength(2)
			expect(outer.children[0].type).toBe('text')
			expect(placeholderText(outer.children[1])).toBe('\u221e')
		})

		test('draws a placeholder for an indirect composite cycle', async () => {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					a: makeDefinition('a', [makeCompositeEl('b', { id: 'to-b' })]),
					b: makeDefinition('b', [makeCompositeEl('a', { id: 'to-a' })]),
				},
			})

			const cache = new ElementConversionCache()
			for (let i = 0; i < 2; i++) {
				// Second pass is served from the cache
				const result = await convert(instanceDefs, [makeCompositeEl('a')], cache)

				const a = result.elements[0] as ButtonGraphicsGroupDrawElement
				const b = a.children[0] as ButtonGraphicsGroupDrawElement
				expect(placeholderText(b.children[0])).toBe('\u221e')
			}
		})

		test('draws the new children after the definition is replaced', async () => {
			const definitions: Record<string, Record<string, CompositeElementDefinition>> = {
				'test-connection': {
					composite1: makeDefinition('composite1', [makeTextEl({ id: 'gen-1', text: val('Old') })]),
				},
			}
			const instanceDefs = createMockInstanceDefinitions(definitions)
			const cache = new ElementConversionCache()

			const before = await convert(instanceDefs, [makeCompositeEl('composite1')], cache)
			expect((before.elements[0] as ButtonGraphicsGroupDrawElement).children[0]).toMatchObject({ text: 'Old' })

			// A module update gives every child a fresh id
			definitions['test-connection'].composite1 = makeDefinition('composite1', [
				makeTextEl({ id: 'gen-2', text: val('New') }),
			])
			cache.queueInvalidateCompositeType(['test-connection:composite1'])

			const after = await convert(instanceDefs, [makeCompositeEl('composite1')], cache)
			const children = (after.elements[0] as ButtonGraphicsGroupDrawElement).children
			expect(children).toHaveLength(1)
			expect(children[0]).toMatchObject({ text: 'New' })
		})

		test('draws the changed children of an animated composite, which is not cached itself', async () => {
			const definitions: Record<string, Record<string, CompositeElementDefinition>> = {
				'test-connection': {
					composite1: makeDefinition('composite1', [makeTextEl({ id: 'child', text: val('Old') })]),
				},
			}
			const instanceDefs = createMockInstanceDefinitions(definitions)
			const cache = new ElementConversionCache()
			const use = makeCompositeEl('composite1', { rotation: expr('oscillate(1000)') })

			const before = await convert(instanceDefs, [use], cache)
			expect((before.elements[0] as ButtonGraphicsGroupDrawElement).children[0]).toMatchObject({ text: 'Old' })

			// The same child, with the same id, draws something else
			definitions['test-connection'].composite1 = makeDefinition('composite1', [
				makeTextEl({ id: 'child', text: val('New') }),
			])
			cache.queueInvalidateCompositeType(['test-connection:composite1'])

			const after = await convert(instanceDefs, [use], cache)
			expect((after.elements[0] as ButtonGraphicsGroupDrawElement).children[0]).toMatchObject({ text: 'New' })
		})
	})

	describe('id prefixing', () => {
		test('children within groups share same prefix', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeGroupEl([makeTextEl({ id: 'child1', width: val(50), height: val(50), text: val('Child') })]),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(groupElement.id).toBe('group1')
			// Children within groups use the same prefix (not nested)
			expect(groupElement.children[0].id).toBe('child1')
		})

		test('composite element children get prefixed with composite id', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'composite1',
				name: 'Test Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [],
				optionsVariableLabel: 'options',
				elements: [makeTextEl({ id: 'inner1', text: val('Inside Composite') })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					composite1: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'composite1',
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect(groupElement.id).toBe('comp1')
			// Composite children get prefixed with composite ID - variableshash + '/'
			expect(groupElement.children[0].id).toBe(
				`comp1-44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a/inner1`
			)
		})
	})

	describe('expression error handling', () => {
		test('handles failed expression with default value', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ x: expr<number>('invalid_syntax((') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			// Should use default value (0) when expression fails
			expect(result.elements).toHaveLength(1)
			expect((result.elements[0] as { x: number }).x).toBe(0)
		})

		test('handles missing variable reference gracefully', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Value: $(nonexistent:var)') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			// Missing variables should show $NA
			expect((result.elements[0] as { text: string }).text).toBe('Value: $NA')
			expect(result.variables.drawn.has('nonexistent:var')).toBe(true)
		})
	})

	describe('clockCycleMs', () => {
		test('reports the clock cycle when an element expression uses oscillate', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: expr('oscillate(1000)') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.clockCycleMs).toBe(1000)
		})

		test('reports no clock cycle for a plain element', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeTextEl({ text: val('Hello') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.clockCycleMs).toBe(0)
		})

		test('does not cache a clock-sensitive element, but does cache a plain one', async () => {
			const cache = new ElementConversionCache()
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'osc', text: expr('oscillate(1000)') }),
				makeTextEl({ id: 'plain', text: val('Hello') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			expect(result.clockCycleMs).toBe(1000)
			// The clock-sensitive element must recompute each tick, so it is not cached
			expect(cache.get('osc')).toBeUndefined()
			// A plain element running alongside a clock-sensitive one is not itself
			// clock-sensitive, so it is still cached
			expect(cache.get('plain')).toBeDefined()
		})

		test('follows the clock cycle of a referenced button', async () => {
			const target = new ImageResult(
				undefined,
				null,
				1,
				3000,
				async () => Buffer.alloc(0),
				[makeTextDrawEl({ id: 'ref-text', text: 'Hi' })],
				new Set()
			)
			const elements: SomeButtonGraphicsElement[] = [
				makeReferenceEl({ location: val('2/0/0') }),
				makeTextEl({ id: 'osc', text: expr('oscillate(2000)') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				vi.fn(() => target)
			)

			// The 3s cycle of the referenced button and the local 2s oscillate repeat together every 6s
			expect(result.clockCycleMs).toBe(6000)
		})

		test('does not cache either of two clock-sensitive siblings', async () => {
			// Regression: clock sensitivity is tracked per element, not via a shared flag.
			// Previously the first oscillating sibling set a shared flag, so the second was
			// wrongly seen as clock-insensitive, cached, and frozen.
			const cache = new ElementConversionCache()
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'osc1', text: expr('oscillate(1000)') }),
				makeTextEl({ id: 'osc2', text: expr('oscillate(2000)') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				cache,
				null,
				null
			)

			expect(result.clockCycleMs).toBe(2000)
			expect(cache.get('osc1')).toBeUndefined()
			expect(cache.get('osc2')).toBeUndefined()
		})
	})

	describe('composite element with options', () => {
		/** Convert a composite whose child shows one option, used with the given values and feedback overrides */
		async function convertWithOption(
			parser: VariablesAndExpressionParser,
			option: CompositeElementDefinition['options'][number],
			childText: string,
			values: Record<CompositeElementOptionKey, ExpressionOrValue<any>>,
			overrides: Map<string, ResolvedFeedbackStyleOverride>
		): Promise<string> {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					optionComposite: {
						id: 'optionComposite',
						name: 'Option Composite',
						sortKey: null,
						warning: null,
						description: '',
						options: [option],
						optionsVariableLabel: 'options',
						elements: [makeTextEl({ id: 'label', text: { isExpression: true, value: childText } })],
					},
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'optionComposite',
					...values,
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				parser,
				mockDrawPixelBuffers,
				elements,
				new Map([['comp1', overrides]]),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			return (groupElement.children[0] as { text: string }).text
		}

		test('a feedback can override a textinput option', async () => {
			const option = { id: 'label', type: 'textinput', label: 'Label', default: 'Default' } as const
			const overrides = new Map([['opt:label', { value: val('Overridden'), thisContext: null }]])

			expect(
				await convertWithOption(createMockParser(), option, '$(options:label)', { 'opt:label': val('Own') }, overrides)
			).toBe('Overridden')
			// Even one the use has no value of its own for
			expect(await convertWithOption(createMockParser(), option, '$(options:label)', {}, overrides)).toBe('Overridden')
			expect(await convertWithOption(createMockParser(), option, '$(options:label)', {}, new Map())).toBe('Default')
		})

		test('a textinput option is always a string, whatever the use stores or an expression gives', async () => {
			const option = { id: 'label', type: 'textinput', label: 'Label', default: 'Default' } as const
			// Strictly equal to the number only if it were passed on as one
			const childText = '$(options:label) === 5'

			expect(await convertWithOption(createMockParser(), option, childText, { 'opt:label': val(5) }, new Map())).toBe(
				'false'
			)
			expect(
				await convertWithOption(createMockParser(), option, childText, { 'opt:label': expr('2 + 3') }, new Map())
			).toBe('false')

			const withVariables = { ...option, useVariables: CompanionFieldVariablesSupport.InternalParser } as const
			expect(
				await convertWithOption(createMockParser(), withVariables, childText, { 'opt:label': expr('2 + 3') }, new Map())
			).toBe('false')
		})

		test('a feedback can override an expression option, which is evaluated', async () => {
			const option = { id: 'sum', type: 'expression', label: 'Sum', default: '0' } as const
			const overrides = new Map([['opt:sum', { value: val('2 * 21'), thisContext: null }]])

			expect(
				await convertWithOption(createMockParser(), option, '$(options:sum)', { 'opt:sum': val('1 + 1') }, new Map())
			).toBe('2')
			expect(
				await convertWithOption(createMockParser(), option, '$(options:sum)', { 'opt:sum': val('1 + 1') }, overrides)
			).toBe('42')
		})

		test('evaluates the default of an expression option, as when a use stores it as its own value', async () => {
			const option = { id: 'sum', type: 'expression', label: 'Sum', default: '2 + 3' } as const

			expect(await convertWithOption(createMockParser(), option, '$(options:sum)', {}, new Map())).toBe('5')
			expect(
				await convertWithOption(createMockParser(), option, '$(options:sum)', { 'opt:sum': val('2 + 3') }, new Map())
			).toBe('5')
		})

		test('uses the default of a css colour option the use has no value for', async () => {
			const option = {
				id: 'color',
				type: 'colorpicker',
				label: 'Color',
				default: '#cc0000',
				enableAlpha: false,
				returnType: 'string',
			} as const

			expect(await convertWithOption(createMockParser(), option, '$(options:color)', {}, new Map())).toBe('#cc0000')
			expect(
				await convertWithOption(
					createMockParser(),
					option,
					'$(options:color)',
					{ 'opt:color': val('#00ff00') },
					new Map()
				)
			).toBe('#00ff00')
		})

		test('parses the default of a text option which supports variables, as when a use stores it as its own value', async () => {
			const option = {
				id: 'label',
				type: 'textinput',
				label: 'Label',
				default: '$(test:x)',
				useVariables: CompanionFieldVariablesSupport.InternalParser,
			} as const
			const parser = createMockParser({ test: { x: 'Hello' } })

			expect(await convertWithOption(parser, option, '$(options:label)', {}, new Map())).toBe('Hello')
			expect(
				await convertWithOption(parser, option, '$(options:label)', { 'opt:label': val('$(test:x)') }, new Map())
			).toBe('Hello')
			// An empty value of its own is kept
			expect(await convertWithOption(parser, option, '$(options:label)', { 'opt:label': val('') }, new Map())).toBe('')
		})

		describe('a feedback which declines to override an option the use has no value for leaves its default', () => {
			// A value-feedback override whose transform gives undefined
			const declined = (key: string) =>
				new Map<string, ResolvedFeedbackStyleOverride>([
					[key, { value: expr('$(this:value)'), thisContext: { value: undefined } }],
				])

			test('an expression option', async () => {
				const option = { id: 'sum', type: 'expression', label: 'Sum', default: '2 + 3' } as const
				expect(await convertWithOption(createMockParser(), option, '$(options:sum)', {}, declined('opt:sum'))).toBe('5')
			})

			test('a multidropdown option', async () => {
				const option: CompositeElementDefinition['options'][number] = {
					id: 'tags',
					type: 'multidropdown',
					label: 'Tags',
					default: ['a'],
					choices: [
						{ id: 'a', label: 'A' },
						{ id: 'b', label: 'B' },
					],
				}
				expect(
					await convertWithOption(createMockParser(), option, 'join($(options:tags), ",")', {}, declined('opt:tags'))
				).toBe('a')
			})

			test('a checkbox option', async () => {
				const option = { id: 'on', type: 'checkbox', label: 'On', default: true } as const
				expect(
					await convertWithOption(createMockParser(), option, '$(options:on) ? "yes" : "no"', {}, declined('opt:on'))
				).toBe('yes')
			})
		})

		test('injects the selected choices of a multidropdown option', async () => {
			const option: CompositeElementDefinition['options'][number] = {
				id: 'tags',
				type: 'multidropdown',
				label: 'Tags',
				default: ['a'],
				choices: [
					{ id: 'a', label: 'A' },
					{ id: 'b', label: 'B' },
					{ id: 'c', label: 'C' },
				],
			}
			const join = 'join($(options:tags), ",")'

			// Only the known choices are kept
			expect(
				await convertWithOption(createMockParser(), option, join, { 'opt:tags': val(['b', 'c', 'nope']) }, new Map())
			).toBe('b,c')
			expect(await convertWithOption(createMockParser(), option, join, {}, new Map())).toBe('a')
			const overrides = new Map([['opt:tags', { value: val(['c']), thisContext: null }]])
			expect(await convertWithOption(createMockParser(), option, join, { 'opt:tags': val(['b']) }, overrides)).toBe('c')
		})

		test.each([
			['options', 'inputs'],
			['inputs', 'options'],
		] as const)('injects textinput option value into composite child as $(%s:x)', async (label, otherLabel) => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'labelComposite',
				name: 'Label Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'labelText',
						type: 'textinput',
						label: 'Label',
						default: 'Default',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
				optionsVariableLabel: label,
				elements: [
					makeTextEl({ id: 'label', text: val(`$(${label}:labelText)`) }),
					makeTextEl({ id: 'other', text: val(`$(${otherLabel}:labelText)`) }),
				],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					labelComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'labelComposite',
					'opt:labelText': val('Custom Label'),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect((groupElement.children[0] as { text: string }).text).toBe('Custom Label')
			// The other label is not the values of its options
			expect((groupElement.children[1] as { text: string }).text).not.toBe('Custom Label')
		})

		test('uses default option value when not provided', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'labelComposite',
				name: 'Label Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'labelText',
						type: 'textinput',
						label: 'Label',
						default: 'Default Label',
					},
				],
				optionsVariableLabel: 'options',
				elements: [makeTextEl({ id: 'label', text: val('$(options:labelText)') })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					labelComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'labelComposite',
					// No opt:labelText provided
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect((groupElement.children[0] as { text: string }).text).toBe('Default Label')
		})

		test('blocks global variables from being used in composite children', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'labelComposite',
				name: 'Label Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [],
				optionsVariableLabel: 'options',
				// Authored by the module - must NOT be able to reach global variables
				elements: [makeTextEl({ id: 'label', text: val('$(internal:foo)') })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					labelComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'labelComposite',
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser({ internal: { foo: 'GLOBAL VALUE' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			// The global variable is not resolvable inside the composite, so it falls back to the unknown placeholder
			expect((groupElement.children[0] as { text: string }).text).toBe(VARIABLE_UNKNOWN_VALUE)
		})

		test('forwards parent options into a nested composite while still blocking globals', async () => {
			const innerComposite: CompositeElementDefinition = {
				id: 'innerComposite',
				name: 'Inner Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'inner',
						type: 'textinput',
						label: 'Inner',
						default: 'inner-default',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
				optionsVariableLabel: 'options',
				elements: [
					makeTextEl({ id: 'inner-label', text: val('$(options:inner)') }),
					makeTextEl({ id: 'inner-global', text: val('$(internal:foo)') }),
				],
			}

			const outerComposite: CompositeElementDefinition = {
				id: 'outerComposite',
				name: 'Outer Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'outer',
						type: 'textinput',
						label: 'Outer',
						default: 'outer-default',
						useVariables: CompanionFieldVariablesSupport.InternalParser,
					},
				],
				optionsVariableLabel: 'options',
				elements: [
					// Nested composite child forwarding the outer option into the inner option
					{
						id: 'inner-instance',
						name: '',
						type: 'composite',
						rotation: val(0),
						pinnedProperties: [],
						usage: USAGE,
						enabled: val(true),
						opacity: val(100),
						x: val(0),
						y: val(0),
						width: val(100),
						height: val(100),
						connectionId: 'test-connection',
						elementId: 'innerComposite',
						'opt:inner': val('$(options:outer)'),
					},
				],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					outerComposite,
					innerComposite,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'outerComposite',
					'opt:outer': val('Forwarded'),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser({ internal: { foo: 'GLOBAL VALUE' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const outerGroup = result.elements[0] as ButtonGraphicsGroupDrawElement
			const innerGroup = outerGroup.children[0] as ButtonGraphicsGroupDrawElement
			// The outer option value was forwarded through to the inner composite's child
			expect((innerGroup.children[0] as { text: string }).text).toBe('Forwarded')
			// ...but the global variable is still blocked inside the nested composite
			expect((innerGroup.children[1] as { text: string }).text).toBe(VARIABLE_UNKNOWN_VALUE)
		})
	})

	describe('composite element reference tracking', () => {
		test('tracks composite element references', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'simpleComposite',
				name: 'Simple',
				sortKey: null,
				warning: null,
				description: '',
				options: [],
				optionsVariableLabel: 'options',
				elements: [makeBoxEl({ id: 'child', color: val(0xff0000) })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				myconn: {
					simpleComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'myconn',
					elementId: 'simpleComposite',
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.compositeElements.drawn.has('myconn:simpleComposite')).toBe(true)
		})
	})

	describe('alignment expression aliases', () => {
		test('converts "s" prefix to left/top (start alias)', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({
					halign: { isExpression: true, value: '"start"' } as ExpressionOrValue<HorizontalAlignment>,
					valign: { isExpression: true, value: '"start"' } as ExpressionOrValue<VerticalAlignment>,
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({
				halign: 'left',
				valign: 'top',
			})
		})

		test('converts "e" prefix to right/bottom (end alias)', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({
					halign: { isExpression: true, value: '"end"' } as ExpressionOrValue<HorizontalAlignment>,
					valign: { isExpression: true, value: '"end"' } as ExpressionOrValue<VerticalAlignment>,
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({
				halign: 'right',
				valign: 'bottom',
			})
		})

		test('defaults to center for invalid alignment expression', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({
					halign: { isExpression: true, value: '"xyz"' } as ExpressionOrValue<HorizontalAlignment>,
					valign: { isExpression: true, value: '"abc"' } as ExpressionOrValue<VerticalAlignment>,
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements[0]).toMatchObject({
				halign: 'center',
				valign: 'center',
			})
		})
	})

	describe('image element edge cases', () => {
		test('handles null base64Image', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeImageEl()]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect((result.elements[0] as { base64Image: string | null }).base64Image).toBeNull()
		})

		test('converts all fillMode options', async () => {
			const fillModes = ['crop', 'fill', 'fit'] as const

			for (const fillMode of fillModes) {
				const elements: SomeButtonGraphicsElement[] = [
					makeImageEl({ base64Image: val('data:image/png;base64,abc'), fillMode: val(fillMode) }),
				]

				const result = await ConvertSomeButtonGraphicsElementForDrawing(
					createMockInstanceDefinitions(),
					createMockParser(),
					mockDrawPixelBuffers,
					elements,
					new Map(),
					true,
					null,
					null,
					null
				)

				expect((result.elements[0] as { fillMode: string }).fillMode).toBe(fillMode)
			}
		})
	})

	describe('composite option types', () => {
		test('injects checkbox option value', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'checkboxComposite',
				name: 'Checkbox Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'showBorder',
						type: 'checkbox',
						label: 'Show Border',
						default: false,
					},
				],
				optionsVariableLabel: 'options',
				elements: [makeBoxEl({ id: 'box', color: val(0xff0000) })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					checkboxComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'checkboxComposite',
					'opt:showBorder': val(true),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('group')
		})

		test('injects number option value', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'numberComposite',
				name: 'Number Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'size',
						type: 'number',
						label: 'Size',
						default: 50,
						min: 0,
						max: 100,
					},
				],
				optionsVariableLabel: 'options',
				elements: [makeBoxEl({ id: 'box', color: val(0xff0000) })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					numberComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'numberComposite',
					'opt:size': val(75),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
		})

		test('injects dropdown option value', async () => {
			const compositeDefinition: CompositeElementDefinition = {
				id: 'dropdownComposite',
				name: 'Dropdown Composite',
				sortKey: null,
				warning: null,
				description: '',
				options: [
					{
						id: 'color',
						type: 'dropdown',
						label: 'Color',
						default: 'red',
						choices: [
							{ id: 'red', label: 'Red' },
							{ id: 'green', label: 'Green' },
							{ id: 'blue', label: 'Blue' },
						],
					},
				],
				optionsVariableLabel: 'options',
				elements: [makeBoxEl({ id: 'box', color: val(0xff0000) })],
			}

			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': {
					dropdownComposite: compositeDefinition,
				},
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'dropdownComposite',
					'opt:color': val('green'),
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
		})
	})

	describe('composite option visibility and disableAutoExpression', () => {
		const shapeComposite: CompositeElementDefinition = {
			id: 'shapeComposite',
			name: 'Shape Composite',
			sortKey: null,
			warning: null,
			description: '',
			options: [
				{
					id: 'shape',
					type: 'dropdown',
					label: 'Shape',
					default: 'circle',
					choices: [
						{ id: 'circle', label: 'Circle' },
						{ id: 'rect', label: 'Rectangle' },
					],
					disableAutoExpression: true,
				},
				{
					id: 'radius',
					type: 'number',
					label: 'Radius',
					default: 10,
					min: 0,
					max: 100,
					isVisibleUi: { type: 'expression', fn: "$(options:shape) == 'circle'", data: undefined },
				},
				{
					id: 'width',
					type: 'number',
					label: 'Width',
					default: 20,
					min: 0,
					max: 100,
					isVisibleUi: { type: 'expression', fn: "$(options:shape) == 'rect'", data: undefined },
				},
				{
					id: 'expr',
					type: 'expression',
					label: 'Expr',
					default: '',
					disableAutoExpression: true,
				},
				{
					id: 'exprDependent',
					type: 'number',
					label: 'Expr dependent',
					default: 0,
					min: 0,
					max: 100,
					// expression fields are always expressions, so may not be referenced
					isVisibleUi: { type: 'expression', fn: "$(options:expr) == 'x'", data: undefined },
				},
			],
			optionsVariableLabel: 'options',
			elements: [
				makeTextEl({
					id: 'label',
					text: expr("`${$(options:shape)}|${$(options:radius) ?? 'null'}|${$(options:width) ?? 'null'}`"),
				}),
				makeTextEl({
					id: 'exprLabel',
					text: expr("`${$(options:expr)}|${$(options:exprDependent) ?? 'null'}`"),
				}),
			],
		}

		async function convertShapeComposite(options: Record<CompositeElementOptionKey, ExpressionOrValue<any>>) {
			const instanceDefs = createMockInstanceDefinitions({
				'test-connection': { shapeComposite },
			})

			const elements: SomeButtonGraphicsElement[] = [
				{
					id: 'comp1',
					name: '',
					type: 'composite',
					rotation: val(0),
					pinnedProperties: [],
					usage: USAGE,
					enabled: val(true),
					opacity: val(100),
					x: val(0),
					y: val(0),
					width: val(100),
					height: val(100),
					connectionId: 'test-connection',
					elementId: 'shapeComposite',
					...options,
				},
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser({ custom: { shape: 'rect' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			return (groupElement.children[0] as { text: string }).text
		}

		test('an expression referencing an expression field leaves the field visible', async () => {
			const instanceDefs = createMockInstanceDefinitions({ 'test-connection': { shapeComposite } })
			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				instanceDefs,
				createMockParser(),
				mockDrawPixelBuffers,
				[
					{
						id: 'comp1',
						name: '',
						type: 'composite',
						rotation: val(0),
						pinnedProperties: [],
						usage: USAGE,
						enabled: val(true),
						opacity: val(100),
						x: val(0),
						y: val(0),
						width: val(100),
						height: val(100),
						connectionId: 'test-connection',
						elementId: 'shapeComposite',
						'opt:expr': val("'y'"),
						'opt:exprDependent': val(7),
					},
				],
				new Map(),
				true,
				null,
				null,
				null
			)

			const groupElement = result.elements[0] as ButtonGraphicsGroupDrawElement
			expect((groupElement.children[1] as { text: string }).text).toBe('y|7')
		})

		test('reads an option the use has no value for as its default, when hiding others', async () => {
			// The shape defaults to a circle, so the width is hidden
			expect(await convertShapeComposite({ 'opt:radius': val(5), 'opt:width': val(30) })).toBe('circle|5|null')
		})

		test('nulls options hidden by their isVisible expression', async () => {
			expect(
				await convertShapeComposite({ 'opt:shape': val('circle'), 'opt:radius': val(5), 'opt:width': val(30) })
			).toBe('circle|5|null')
			expect(
				await convertShapeComposite({ 'opt:shape': val('rect'), 'opt:radius': val(5), 'opt:width': val(30) })
			).toBe('rect|null|30')
		})

		test('does not evaluate a stored expression for a disableAutoExpression option', async () => {
			// The raw expression text is not a valid choice, so the dropdown falls back to the default, and hides both
			expect(
				await convertShapeComposite({
					'opt:shape': expr('$(custom:shape)'),
					'opt:radius': val(5),
					'opt:width': val(30),
				})
			).toBe('circle|null|null')
		})

		test('still evaluates expressions for other options', async () => {
			expect(
				await convertShapeComposite({
					'opt:shape': val('rect'),
					'opt:radius': val(5),
					'opt:width': expr('10 + 5'),
				})
			).toBe('rect|null|15')
		})
	})

	describe('enum fallback handling', () => {
		test('falls back to default for invalid enum value', async () => {
			const elements: SomeButtonGraphicsElement[] = [
				makeBoxEl({
					id: 'box1',
					width: val(50),
					height: val(50),
					color: val(0xff0000),
					borderWidth: val(2),
					borderColor: val(0x00ff00),
					borderPosition: expr<'inside' | 'center' | 'outside'>('"invalid"'),
				}),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			// Should fall back to 'inside' as default
			expect((result.elements[0] as { borderPosition: string }).borderPosition).toBe('inside')
		})
	})

	describe('reference element conversion', () => {
		test('shows placeholder when no getRenderAtLocation is provided (references disabled)', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/0') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				null,
				null
			)

			expect(result.elements).toHaveLength(1)
			expect(result.elements[0].type).toBe('reference')
			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(2)
			expect(refEl.children[0].type).toBe('box')
			expect(refEl.children[1].type).toBe('text')
			expect(refEl.children[0]).toMatchObject({ color: 0xf9b115 })
			expect(refEl.children[1]).toMatchObject({
				text: 'Unresolved\nReference',
				weight: 'bold',
				color: 0x3a2c0a,
				outlineColor: 'transparent',
			})
		})

		test('produces an empty reference element when location is empty', async () => {
			const getRenderAtLocation = vi.fn(() => null)
			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.elements).toHaveLength(1)
			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(0)
			expect(getRenderAtLocation).not.toHaveBeenCalled()
		})

		test('produces an empty reference element when location is invalid', async () => {
			const getRenderAtLocation = vi.fn(() => null)
			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('not-valid') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(0)
		})

		test('produces an empty reference element when no render exists at the location', async () => {
			const getRenderAtLocation = vi.fn(() => null)
			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(0)
		})

		test('embeds draw elements from the referenced location', async () => {
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [
				makeTextDrawEl({ id: 'ref-text', text: 'Hello from ref' }),
			]
			const mockRender = createMockImageResult(referencedDrawElements)
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.elements).toHaveLength(1)
			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.type).toBe('reference')
			expect(refEl.children).toHaveLength(1)
			expect(refEl.children[0]).toMatchObject({ type: 'text', text: 'Hello from ref' })
		})

		test('prefixes the ids of the embedded elements, so two references to the same button are unique', async () => {
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [
				makeTextDrawEl({ id: 'ref-text' }),
				{
					...makeTextDrawEl({ id: 'nested-ref' }),
					type: 'reference',
					children: [makeTextDrawEl({ id: 'nested-ref/deep' })],
				} as unknown as SomeButtonGraphicsDrawElement,
			]
			const getRenderAtLocation = vi.fn(() => createMockImageResult(referencedDrawElements))

			const elements: SomeButtonGraphicsElement[] = [
				makeReferenceEl({ id: 'refA', location: val('1/0/1') }),
				makeReferenceEl({ id: 'refB', location: val('1/0/1') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			const ids = (element: SomeButtonGraphicsDrawElement): unknown =>
				element.type === 'group' || element.type === 'reference'
					? { [element.id]: element.children.map(ids) }
					: element.id
			expect(result.elements.map(ids)).toEqual([
				{ refA: ['refA/ref-text', { 'refA/nested-ref': ['refA/nested-ref/deep'] }] },
				{ refB: ['refB/ref-text', { 'refB/nested-ref': ['refB/nested-ref/deep'] }] },
			])
			// The referenced render is shared, so must not be changed
			expect(ids(referencedDrawElements[0])).toBe('ref-text')
			expect(ids(referencedDrawElements[1])).toEqual({ 'nested-ref': ['nested-ref/deep'] })
		})

		test("prefixes the ids of the embedded elements, so they can't collide with the button's own", async () => {
			const getRenderAtLocation = vi.fn(() => createMockImageResult([makeTextDrawEl({ id: 'text1' })]))

			const elements: SomeButtonGraphicsElement[] = [
				makeTextEl({ id: 'text1' }),
				makeReferenceEl({ id: 'ref1', location: val('1/0/1') }),
			]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.elements[0].id).toBe('text1')
			const refEl = result.elements[1] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children.map((child) => child.id)).toEqual(['ref1/text1'])
		})

		test('excludes canvas elements from the referenced location', async () => {
			const canvasDrawEl: ButtonGraphicsCanvasDrawElement = {
				id: 'canvas1',
				type: 'canvas',
				usage: ButtonGraphicsElementUsage.Automatic,
				contentHash: 'hash-canvas',
				decoration: ButtonGraphicsDecorationType.FollowDefault,
				showStatusIcons: ButtonGraphicsShowStatusIcons.FollowDefault,
			}
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [
				canvasDrawEl,
				makeTextDrawEl({ id: 'ref-text', text: 'Visible' }),
			]
			const mockRender = createMockImageResult(referencedDrawElements)
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			// Canvas should be excluded; only the text should appear
			expect(refEl.children).toHaveLength(1)
			expect(refEl.children[0].type).toBe('text')
		})

		test('records the referenced location in referencedLocations', async () => {
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [makeTextDrawEl({ id: 'ref-text', text: 'Hi' })]
			const mockRender = createMockImageResult(referencedDrawElements)
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 1 }))).toBe(true)
		})

		test('shows placeholder when reference target is the current location (self-loop)', async () => {
			const getRenderAtLocation = vi.fn(() => null)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/0') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }), // same location as target → self-reference loop
				getRenderAtLocation
			)

			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(2)
			expect(refEl.children[0].type).toBe('box')
			expect(refEl.children[1].type).toBe('text')
		})

		test('shows placeholder when reference target transitively references the current location (indirect loop)', async () => {
			// Target '1/0/1' has already been rendered, and its render references back to '1/0/0'
			const targetRender = createMockImageResult(
				[makeTextDrawEl({ id: 'ref-text', text: 'Unreachable' })],
				new Set([formatLocation({ pageNumber: 1, row: 0, column: 0 })]) // back-reference to current button
			)
			const getRenderAtLocation = vi.fn(() => targetRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			const refEl = result.elements[0] as ButtonGraphicsReferenceDrawElement
			expect(refEl.children).toHaveLength(2)
			expect(refEl.children[0].type).toBe('box')
			expect(refEl.children[1].type).toBe('text')
		})

		test('propagates transitive referencedLocations from the target render', async () => {
			const targetRender = createMockImageResult(
				[makeTextDrawEl({ id: 'ref-text', text: 'Hi' })],
				new Set([
					formatLocation({ pageNumber: 1, row: 0, column: 2 }),
					formatLocation({ pageNumber: 1, row: 0, column: 3 }),
				])
			)
			const getRenderAtLocation = vi.fn(() => targetRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 1 }))).toBe(true)
			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 2 }))).toBe(true)
			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 3 }))).toBe(true)
		})

		test('reference element is omitted when disabled and onlyEnabled=true', async () => {
			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ enabled: val(false), location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				vi.fn(() => null)
			)

			expect(result.elements).toHaveLength(0)
		})

		test('resolves variable in location string when not an expression', async () => {
			const referencedDrawElements: SomeButtonGraphicsDrawElement[] = [makeTextDrawEl({ id: 'ref-text', text: 'Hi' })]
			const mockRender = createMockImageResult(referencedDrawElements)
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('$(test:loc)') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { loc: '1/0/1' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(getRenderAtLocation).toHaveBeenCalledWith({ pageNumber: 1, row: 0, column: 1 })
			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 1 }))).toBe(true)
		})

		test('tracks variables used in the location string', async () => {
			const getRenderAtLocation = vi.fn(() => null)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('$(test:loc)') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser({ test: { loc: '1/0/1' } }),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.variables.drawn.has('test:loc')).toBe(true)
		})

		test('cyclicLocations is empty when no cycle exists', async () => {
			const mockRender = createMockImageResult([makeTextDrawEl({ id: 'ref-text', text: 'Hi' })])
			const getRenderAtLocation = vi.fn(() => mockRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.cyclicLocations.size).toBe(0)
		})

		test('cyclicLocations contains the location on a self-reference loop', async () => {
			const getRenderAtLocation = vi.fn(() => null)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/0') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }), // self-reference
				getRenderAtLocation
			)

			expect(result.cyclicLocations.has(formatLocation({ pageNumber: 1, row: 0, column: 0 }))).toBe(true)
			// Also tracked in referencedLocations
			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 0 }))).toBe(true)
		})

		test('cyclicLocations contains the location on an indirect loop', async () => {
			// Target '1/0/1' has a render that references back to '1/0/0'
			const targetRender = createMockImageResult(
				[makeTextDrawEl({ id: 'ref-text', text: 'Loop' })],
				new Set([formatLocation({ pageNumber: 1, row: 0, column: 0 })])
			)
			const getRenderAtLocation = vi.fn(() => targetRender)

			const elements: SomeButtonGraphicsElement[] = [makeReferenceEl({ location: val('1/0/1') })]

			const result = await ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(),
				mockDrawPixelBuffers,
				elements,
				new Map(),
				true,
				null,
				formatLocation({ pageNumber: 1, row: 0, column: 0 }),
				getRenderAtLocation
			)

			expect(result.cyclicLocations.has(formatLocation({ pageNumber: 1, row: 0, column: 1 }))).toBe(true)
			// The direct location is still in referencedLocations
			expect(result.referencedLocations.drawn.has(formatLocation({ pageNumber: 1, row: 0, column: 1 }))).toBe(true)
			// Only the cyclic entry, not an unrelated location
			expect(result.cyclicLocations.size).toBe(1)
		})
	})

	describe('gauge element conversion', () => {
		async function convertGauge(
			element: ButtonGraphicsGaugeElement,
			variableValues: Record<string, Record<string, string | number | boolean>> = {},
			onlyEnabled = true
		) {
			return ConvertSomeButtonGraphicsElementForDrawing(
				createMockInstanceDefinitions(),
				createMockParser(variableValues),
				mockDrawPixelBuffers,
				[element],
				new Map(),
				onlyEnabled,
				null,
				null,
				null
			)
		}

		function gaugeDrawEl(result: Awaited<ReturnType<typeof convertGauge>>): ButtonGraphicsGaugeDrawElement {
			return result.elements[0] as ButtonGraphicsGaugeDrawElement
		}

		test('converts gauge element with all defaults', async () => {
			const result = await convertGauge(makeGaugeEl())
			const el = gaugeDrawEl(result)
			expect(el.type).toBe('gauge')
			expect(el.id).toBe('gauge1')
			expect(el.value).toBe(50)
			expect(el.min).toBe(0)
			expect(el.max).toBe(100)
			expect(el.origin).toBe(0)
			expect(el.symmetric).toBe(false)
			expect(el.orientation).toBe('horizontal')
			expect(el.reverse).toBe(false)
			expect(el.trackWidth).toBe(100)
			expect(el.startAngle).toBe(0)
			expect(el.endAngle).toBe(360)
			expect(el.ringWidth).toBe(20)
			expect(el.roundedEnds).toBe(true)
			expect(el.fillEnabled).toBe(true)
			expect(el.multiColour).toBe(true)
			expect(el.fillWidth).toBe(100)
			expect(el.markerEnabled).toBe(false)
			expect(el.markerValue).toBe(null)
			expect(el.markerColor).toBe(0xffffff)
			expect(el.markerWidth).toBe(15)
			expect(el.trackStyle).toBe('transparent')
			expect(el.trackAmount).toBe(70)
			expect(el.opacity).toBe(1)
		})

		test('value, min, max, origin pass through in the authored domain (no clamp/round)', async () => {
			// Values are now mapped by the renderer; the converter keeps them raw.
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(150) }))).value).toBe(150)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(-10) }))).value).toBe(-10)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(33.333) }))).value).toBe(33.333)
			const el = gaugeDrawEl(await convertGauge(makeGaugeEl({ min: val(-232), max: val(24), origin: val(-100) })))
			expect(el.min).toBe(-232)
			expect(el.max).toBe(24)
			expect(el.origin).toBe(-100)
		})

		test('legacy gauge marker keeps auto mode when markerValue is absent', async () => {
			const element = makeGaugeEl({ value: val(73) })
			delete (element as Partial<ButtonGraphicsGaugeElement>).markerValue

			const el = gaugeDrawEl(await convertGauge(element))
			expect(el.markerValue).toBe(null)
		})

		test('explicit marker value stays independent from the gauge value', async () => {
			const el = gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(73), markerValue: val(24) })))
			expect(el.markerValue).toBe(24)

			const zero = gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(73), markerValue: val(0) })))
			expect(zero.markerValue).toBe(0)
		})

		test('invalid marker expression falls back to auto mode', async () => {
			const el = gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(73), markerValue: expr('invalid') })))
			expect(el.markerValue).toBe(null)
		})

		test('origin resolves an empty/"auto" value to null (grow from minimum), keeping real numbers', async () => {
			// null (the new default) and an empty string both mean "auto" and pass through as null.
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ origin: val(null) }))).origin).toBe(null)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ origin: val('' as unknown as number) }))).origin).toBe(null)
			// A real number (including 0) is preserved.
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ origin: val(0) }))).origin).toBe(0)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ origin: val(50) }))).origin).toBe(50)
		})

		test('value resolved from expression', async () => {
			const el = gaugeDrawEl(
				await convertGauge(makeGaugeEl({ value: expr('$(counter:level)') }), { counter: { level: 75 } })
			)
			expect(el.value).toBe(75)
		})

		test('symmetric / fillEnabled / multiColour booleans pass through', async () => {
			const el = gaugeDrawEl(
				await convertGauge(makeGaugeEl({ symmetric: val(true), fillEnabled: val(false), multiColour: val(false) }))
			)
			expect(el.symmetric).toBe(true)
			expect(el.fillEnabled).toBe(false)
			expect(el.multiColour).toBe(false)
		})

		test('missing boolean field falls back to its schema default', async () => {
			// Regression: a boolean added to the schema after an element was saved must use the default,
			// not coerce undefined to false (which previously disabled the fill on existing gauges).
			const el = makeGaugeEl()
			delete (el as Partial<ButtonGraphicsGaugeElement>).fillEnabled
			expect(gaugeDrawEl(await convertGauge(el)).fillEnabled).toBe(true)
		})

		test('orientation tolerant matching: leading whitespace and prefix', async () => {
			// Deliberately out-of-spec raw strings exercising the tolerant parser — cast to bypass union check
			expect(
				gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val('  horizontal') as any }))).orientation
			).toBe('horizontal')
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val('v') as any }))).orientation).toBe(
				'vertical'
			)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val('r') as any }))).orientation).toBe('ring')
		})

		test('orientation: unknown value falls back to default', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val('diagonal') as any }))).orientation).toBe(
				'horizontal'
			)
		})

		test('orientation: empty string falls back to default', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val('   ') as any }))).orientation).toBe(
				'horizontal'
			)
		})

		test('all three orientations pass through', async () => {
			for (const o of ['horizontal', 'vertical', 'ring'] as const) {
				expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ orientation: val(o) }))).orientation).toBe(o)
			}
		})

		test('trackStyle tolerant matching', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackStyle: val('  transparent') as any }))).trackStyle).toBe(
				'transparent'
			)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackStyle: val('d') as any }))).trackStyle).toBe('dimmed')
		})

		test('ringWidth clamped to 1–50', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ ringWidth: val(80) }))).ringWidth).toBe(50)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ ringWidth: val(0) }))).ringWidth).toBe(1)
		})

		test('trackWidth clamped to 0–100', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackWidth: val(150) }))).trackWidth).toBe(100)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackWidth: val(-5) }))).trackWidth).toBe(0)
		})

		test('fillWidth clamped to 0–100', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ fillWidth: val(150) }))).fillWidth).toBe(100)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ fillWidth: val(-5) }))).fillWidth).toBe(0)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ fillWidth: val(40) }))).fillWidth).toBe(40)
		})

		test('trackAmount clamped to 0–100', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackAmount: val(200) }))).trackAmount).toBe(100)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ trackAmount: val(-5) }))).trackAmount).toBe(0)
		})

		test('markerWidth clamped to 1–100, marker fields pass through', async () => {
			const el = gaugeDrawEl(
				await convertGauge(makeGaugeEl({ markerEnabled: val(true), markerColor: val(0x123456), markerWidth: val(200) }))
			)
			expect(el.markerEnabled).toBe(true)
			expect(el.markerColor).toBe(0x123456)
			expect(el.markerWidth).toBe(100)
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ markerWidth: val(0) }))).markerWidth).toBe(1)
		})

		test('startAngle / endAngle pass through', async () => {
			const el = gaugeDrawEl(await convertGauge(makeGaugeEl({ startAngle: val(45), endAngle: val(315) })))
			expect(el.startAngle).toBe(45)
			expect(el.endAngle).toBe(315)
		})

		test('stops parsed from table rows including gradient flag', async () => {
			const el = gaugeDrawEl(await convertGauge(makeGaugeEl()))
			expect(el.stops).toEqual([
				{ value: 0, color: 0x00ff00, gradient: false },
				{ value: 66, color: 0xffff00, gradient: false },
				{ value: 85, color: 0xff0000, gradient: false },
			])
		})

		test('stop gradient flag passes through', async () => {
			const el = gaugeDrawEl(
				await convertGauge(
					makeGaugeEl({
						stops: val([
							{ value: 0, color: 0x00ff00, gradient: true },
							{ value: 100, color: 0xff0000, gradient: false },
						]),
					})
				)
			)
			expect(el.stops[0].gradient).toBe(true)
			expect(el.stops[1].gradient).toBe(false)
		})

		test('stop values are NOT clamped (authored domain, mapped by renderer)', async () => {
			const el = gaugeDrawEl(
				await convertGauge(
					makeGaugeEl({
						min: val(-100),
						max: val(100),
						stops: val([
							{ value: -100, color: 0xff0000, gradient: false },
							{ value: 100, color: 0x00ff00, gradient: false },
						]),
					})
				)
			)
			expect(el.stops[0].value).toBe(-100)
			expect(el.stops[1].value).toBe(100)
		})

		test('partial stop rows fall back to defaults without throwing', async () => {
			const el = gaugeDrawEl(
				await convertGauge(
					makeGaugeEl({
						// Rows missing some properties must not throw a TypeError
						stops: val([{ value: 50 }, { color: 0x0000ff }] as any),
					})
				)
			)
			expect(el.stops).toHaveLength(2)
			expect(el.stops[0]).toEqual({ value: 50, color: 0, gradient: false })
			expect(el.stops[1]).toEqual({ value: 0, color: 0x0000ff, gradient: false })
		})

		test('empty stops produce empty array', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ stops: val([]) }))).stops).toEqual([])
		})

		test('stop colors preserve alpha', async () => {
			// 0x8000ff00 is 50%-transparent green (alpha packed into the top byte, inverted).
			const el = gaugeDrawEl(
				await convertGauge(makeGaugeEl({ stops: val([{ value: 0, color: 0x8000ff00, gradient: false }]) }))
			)
			expect(el.stops[0].color).toBe(0x8000ff00)
		})

		test('enabled=false with onlyEnabled=true filters element out', async () => {
			const result = await convertGauge(makeGaugeEl({ enabled: val(false) }), {}, true)
			expect(result.elements).toHaveLength(0)
		})

		test('enabled=false with onlyEnabled=false produces disabled draw element', async () => {
			const result = await convertGauge(makeGaugeEl({ enabled: val(false) }), {}, false)
			expect(gaugeDrawEl(result).enabled).toBe(false)
		})

		test('opacity scaled from percentage to 0–1', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ opacity: val(50) }))).opacity).toBeCloseTo(0.5)
		})

		test('roundedEnds=false passes through', async () => {
			expect(gaugeDrawEl(await convertGauge(makeGaugeEl({ roundedEnds: val(false) }))).roundedEnds).toBe(false)
		})

		test('contentHash changes when value changes', async () => {
			const hash50 = gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(50) }))).contentHash
			const hash75 = gaugeDrawEl(await convertGauge(makeGaugeEl({ value: val(75) }))).contentHash
			expect(hash50).not.toBe(hash75)
		})

		test('contentHash is stable for identical inputs', async () => {
			const a = gaugeDrawEl(await convertGauge(makeGaugeEl())).contentHash
			const b = gaugeDrawEl(await convertGauge(makeGaugeEl())).contentHash
			expect(a).toBe(b)
		})
	})
})
