import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CreateBankControlId, formatLocation } from '@companion-app/shared/ControlId.js'
import { elementSchemas } from '@companion-app/shared/Graphics/ElementPropertiesSchemas.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { LayeredButtonDrawer } from '../../lib/Controls/ControlTypes/Button/LayeredButtonDrawer.js'
import { ReferencedLocationsIndex } from '../../lib/Controls/ReferencedLocationsIndex.js'
import type { CompositeElementIdString } from '../../lib/Instance/Definitions.js'
import { VariableDependencyRegistry } from '../../lib/Variables/DependencyRegistry.js'

// Control the (heavy) element conversion so we can shape its result and open/close the async draw window.
const convertMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/Graphics/ConvertGraphicsElements.js', () => ({
	ConvertSomeButtonGraphicsElementForDrawing: (...args: any[]) => convertMock(...args),
}))

const CONTROL_ID = CreateBankControlId('1-0-0')
const LOCATION: ControlLocation = { pageNumber: 1, row: 0, column: 0 }
const OTHER_LOCATION: ControlLocation = { pageNumber: 2, row: 0, column: 0 }

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((r) => (resolve = r))
	return { promise, resolve }
}

const sleep = async (ms: number): Promise<void> => {
	await new Promise((resolve) => setTimeout(resolve, ms))
}

/** A minimal conversion result; each set defaults to empty and `clockCycleMs` to 0. */
function conversionResult(
	opts: {
		elements?: any[]
		usedVariables?: Set<string>
		usedCompositeElements?: Set<string>
		referencedLocations?: Set<string>
		cyclicLocations?: Set<string>
		clockCycleMs?: number
		hiddenVariables?: Set<string>
		hiddenCompositeElements?: Set<string>
		hiddenReferencedLocations?: Set<string>
	} = {}
) {
	return {
		elements: opts.elements ?? [],
		variables: { drawn: opts.usedVariables ?? new Set<string>(), hidden: opts.hiddenVariables ?? new Set<string>() },
		compositeElements: {
			drawn: opts.usedCompositeElements ?? new Set<string>(),
			hidden: opts.hiddenCompositeElements ?? new Set<string>(),
		},
		referencedLocations: {
			drawn: opts.referencedLocations ?? new Set<string>(),
			hidden: opts.hiddenReferencedLocations ?? new Set<string>(),
		},
		cyclicLocations: opts.cyclicLocations ?? new Set<string>(),
		clockCycleMs: opts.clockCycleMs ?? 0,
	}
}

describe('LayeredButtonDrawer', () => {
	let events: EventEmitter
	let deps: any
	let host: any
	let currentLocation: ControlLocation | undefined
	let drawer: LayeredButtonDrawer
	let invalidateSpy: ReturnType<typeof vi.fn>

	/** Spy on the drawer's (protected) element-conversion cache. */
	function cacheOf(d: LayeredButtonDrawer) {
		return (d as any).elementConversionCache
	}

	beforeEach(() => {
		convertMock.mockReset()
		currentLocation = LOCATION

		events = new EventEmitter()
		deps = {
			events,
			variableDependencies: new VariableDependencyRegistry(),
			pageStore: { getLocationOfControlId: vi.fn(() => currentLocation) },
			variableValues: { createVariablesAndExpressionParser: vi.fn(() => ({ marker: 'parser' })) },
			getPageVariableEntities: vi.fn(() => ({ marker: 'page-entities' })),
			instance: { definitions: { marker: 'definitions' } },
			graphics: {
				renderPixelBuffers: vi.fn(),
				getCachedRender: vi.fn(() => undefined),
			},
			userconfig: { getKey: vi.fn() },
			referencedLocations: new ReferencedLocationsIndex(),
		}
		host = {
			getButtonStateProps: () => ({
				pushed: false,
				stepCurrent: 0,
				stepCount: 0,
				button_status: undefined,
				action_running: undefined,
			}),
			entities: null,
		}

		drawer = new LayeredButtonDrawer(deps, CONTROL_ID, host)

		invalidateSpy = vi.fn()
		events.on('invalidateControlRender', invalidateSpy as (...args: any[]) => void)
	})

	describe('getDrawStyle', () => {
		it('produces a layered button style, defaulting drawType to "button"', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ elements: [{ id: 'text0', type: 'text' }] }))

			const style = await drawer.getDrawStyle()

			expect(style).toMatchObject({
				style: 'button-layered',
				drawType: 'button',
				pushed: false,
				stepCurrent: 0,
				stepCount: 0,
				elements: [{ id: 'text0', type: 'text' }],
			})
		})

		it('reports the drawType passed to the constructor', async () => {
			const pageDrawer = new LayeredButtonDrawer(deps, CreateBankControlId('1-0-0'), host, 'pageup')
			convertMock.mockResolvedValueOnce(conversionResult())

			const style = await pageDrawer.getDrawStyle()

			expect(style.drawType).toBe('pageup')
		})

		it('maps no clock cycle to undefined and passes one through', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ clockCycleMs: 0 }))
			expect((await drawer.getDrawStyle()).clockCycleMs).toBeUndefined()

			convertMock.mockResolvedValueOnce(conversionResult({ clockCycleMs: 1000 }))
			expect((await drawer.getDrawStyle()).clockCycleMs).toBe(1000)
		})

		it('passes referencedLocations through to the style', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ referencedLocations: new Set(['2/0/0']) }))

			const style = await drawer.getDrawStyle()

			expect(style.referencedLocations).toEqual(new Set(['2/0/0']))
		})

		it('reports drawn and hidden referenced locations to the index, replacing the previous draw', async () => {
			const index: ReferencedLocationsIndex = deps.referencedLocations
			convertMock.mockResolvedValueOnce(
				conversionResult({
					referencedLocations: new Set(['2/0/0']),
					hiddenReferencedLocations: new Set(['3/0/0']),
				})
			)
			await drawer.getDrawStyle()

			expect(index.getControlsReferencing(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toEqual(
				new Set([CONTROL_ID])
			)
			expect(index.getControlsReferencing(formatLocation({ pageNumber: 3, row: 0, column: 0 }))).toEqual(
				new Set([CONTROL_ID])
			)

			convertMock.mockResolvedValueOnce(conversionResult({ referencedLocations: new Set(['4/0/0']) }))
			await drawer.getDrawStyle()

			expect(index.getControlsReferencing(formatLocation({ pageNumber: 2, row: 0, column: 0 }))).toBeUndefined()
			expect(index.getControlsReferencing(formatLocation({ pageNumber: 3, row: 0, column: 0 }))).toBeUndefined()
			expect(index.getControlsReferencing(formatLocation({ pageNumber: 4, row: 0, column: 0 }))).toEqual(
				new Set([CONTROL_ID])
			)
		})

		it('builds the parser and conversion call from the control location', async () => {
			convertMock.mockResolvedValueOnce(conversionResult())

			await drawer.getDrawStyle()

			expect(deps.variableValues.createVariablesAndExpressionParser).toHaveBeenCalledWith(
				LOCATION,
				null, // no entities host
				expect.any(Object), // injected variable values
				{ marker: 'page-entities' }
			)
			expect(deps.getPageVariableEntities).toHaveBeenCalledWith(LOCATION.pageNumber)

			const args = convertMock.mock.calls[0]
			expect(args[0]).toBe(deps.instance.definitions) // composite element store
			expect(args[3]).toBe((drawer as any).drawElementsList) // elements to draw
			expect(args[5]).toBe(true) // onlyEnabled
			expect(args[6]).toBe(cacheOf(drawer)) // conversion cache
			expect(args[7]).toBe('1/0/0') // location string
		})

		it('handles a control with no location (no page entities, null location string)', async () => {
			currentLocation = undefined
			convertMock.mockResolvedValueOnce(conversionResult())

			await drawer.getDrawStyle()

			expect(deps.getPageVariableEntities).not.toHaveBeenCalled()
			const args = convertMock.mock.calls[0]
			expect(args[7]).toBeNull() // location string
			expect(deps.variableValues.createVariablesAndExpressionParser).toHaveBeenCalledWith(
				undefined,
				null,
				expect.any(Object),
				null
			)
		})

		it('wires the getRenderAtLocation callback to the graphics cache', async () => {
			convertMock.mockResolvedValueOnce(conversionResult())
			await drawer.getDrawStyle()

			const getRenderAtLocation = convertMock.mock.calls[0][8] as (loc: ControlLocation) => unknown

			// Returns null when nothing is cached
			expect(getRenderAtLocation(OTHER_LOCATION)).toBeNull()
			expect(deps.graphics.getCachedRender).toHaveBeenCalledWith(OTHER_LOCATION)

			// Returns the cached render when present
			const cached = { marker: 'render' }
			deps.graphics.getCachedRender.mockReturnValueOnce(cached)
			expect(getRenderAtLocation(OTHER_LOCATION)).toBe(cached)
		})

		it('uses the entity host for local variables and feedback overrides when present', async () => {
			const localEntities = [{ id: 'lv' }]
			const overrides = new Map()
			host.entities = {
				getLocalVariableEntities: vi.fn(() => localEntities),
				getFeedbackStyleOverrides: vi.fn(() => overrides),
				getInputVariables: vi.fn(() => null),
			}
			convertMock.mockResolvedValueOnce(conversionResult())

			await drawer.getDrawStyle()

			expect(deps.variableValues.createVariablesAndExpressionParser).toHaveBeenCalledWith(
				LOCATION,
				localEntities,
				expect.any(Object),
				{ marker: 'page-entities' }
			)
			expect(convertMock.mock.calls[0][4]).toBe(overrides) // feedbackOverrides
		})

		it('records the last draw style, exposed via getLastDrawStyle', async () => {
			expect(drawer.getLastDrawStyle()).toBeNull()

			convertMock.mockResolvedValueOnce(conversionResult())
			const style = await drawer.getDrawStyle()

			expect(drawer.getLastDrawStyle()).toBe(style)
		})
	})

	describe('variable changes', () => {
		it('does nothing before any draw has happened', async () => {
			deps.variableDependencies.dispatch(new Set(['local:x']), new Set([CONTROL_ID]))

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws and evicts affected cache entries when a used variable changes', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['local:preset_name']) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			const changed = new Set(['local:preset_name', 'internal:other'])
			deps.variableDependencies.dispatch(changed, new Set([CONTROL_ID]))

			expect(queueSpy).toHaveBeenCalledWith(changed)
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('does not redraw when the change is disjoint from the last draw', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['local:preset_name']) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			deps.variableDependencies.dispatch(new Set(['internal:unrelated']), new Set([CONTROL_ID]))

			expect(queueSpy).not.toHaveBeenCalled()
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('does not redraw when the last draw used no variables', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set() }))
			await drawer.getDrawStyle()

			deps.variableDependencies.dispatch(new Set(['local:anything']), new Set([CONTROL_ID]))

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws when a used variable changes while the draw is in flight (mid-draw race)', async () => {
			// The draw suspends mid-flight, having already read the (stale) variable value.
			const pending = deferred<ReturnType<typeof conversionResult>>()
			convertMock.mockReturnValueOnce(pending.promise)

			const drawPromise = drawer.getDrawStyle()

			// The variable it depends on changes before #lastDrawVariables is committed. Previously this was
			// tested against a null/stale #lastDrawVariables and silently dropped.
			deps.variableDependencies.dispatch(new Set(['local:preset_name']), new Set([CONTROL_ID]))

			pending.resolve(conversionResult({ usedVariables: new Set(['local:preset_name']) }))
			await drawPromise

			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('does not redraw when an unrelated variable changes during the draw', async () => {
			const pending = deferred<ReturnType<typeof conversionResult>>()
			convertMock.mockReturnValueOnce(pending.promise)

			const drawPromise = drawer.getDrawStyle()
			deps.variableDependencies.dispatch(new Set(['internal:unrelated']), new Set([CONTROL_ID]))
			pending.resolve(conversionResult({ usedVariables: new Set(['local:preset_name']) }))
			await drawPromise

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('evicts a hidden child cache entry without redrawing when its variable changes', async () => {
			// The last draw did not draw this variable, but preserved a cached (hidden) child that uses it.
			convertMock.mockResolvedValueOnce(
				conversionResult({
					usedVariables: new Set(['local:this_step']),
					hiddenVariables: new Set(['connection:cam']),
				})
			)
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			deps.variableDependencies.dispatch(new Set(['connection:cam']), new Set([CONTROL_ID]))

			// The stale cache entry must be evicted...
			expect(queueSpy).toHaveBeenCalledWith(new Set(['connection:cam']))
			// ...but nothing visible changed, so no redraw is triggered.
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws when a change affects both drawn and hidden variables', async () => {
			convertMock.mockResolvedValueOnce(
				conversionResult({
					usedVariables: new Set(['local:this_step']),
					hiddenVariables: new Set(['connection:cam']),
				})
			)
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			const changed = new Set(['local:this_step', 'connection:cam'])
			deps.variableDependencies.dispatch(changed, new Set([CONTROL_ID]))

			expect(queueSpy).toHaveBeenCalledWith(changed)
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('evicts a hidden child cache entry when its variable changes mid-draw', async () => {
			const pending = deferred<ReturnType<typeof conversionResult>>()
			convertMock.mockReturnValueOnce(pending.promise)

			const drawPromise = drawer.getDrawStyle()
			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			deps.variableDependencies.dispatch(new Set(['connection:cam']), new Set([CONTROL_ID]))
			pending.resolve(conversionResult({ hiddenVariables: new Set(['connection:cam']) }))
			await drawPromise

			// Stale entry evicted, but a hidden-only change does not force a redraw.
			expect(queueSpy).toHaveBeenCalledWith(new Set(['connection:cam']))
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('does not leak a change accumulated during a finished draw into a later window', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['local:preset_name']) }))
			await drawer.getDrawStyle()

			// A later draw uses a different variable; a change to the first draw's variable now (no draw in
			// flight, disjoint from the last-draw set) must not schedule a redraw.
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['local:other']) }))
			await drawer.getDrawStyle()

			invalidateSpy.mockClear()
			deps.variableDependencies.dispatch(new Set(['local:preset_name']), new Set([CONTROL_ID]))

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})
	})

	describe('variable dependency registration', () => {
		const registry = (): VariableDependencyRegistry => deps.variableDependencies

		it('is told about a change to a drawn variable, and not about others', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['conn:a']) }))
			await drawer.getDrawStyle()

			registry().dispatch(new Set(['conn:b']), null)
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()

			registry().dispatch(new Set(['conn:a']), null)
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('only hears about its own local variables', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['local:x']) }))
			await drawer.getDrawStyle()

			registry().dispatch(new Set(['local:x']), new Set([CreateBankControlId('other')]))
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()

			registry().dispatch(new Set(['local:x']), new Set([CONTROL_ID]))
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('evicts a hidden variable change without redrawing', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ hiddenVariables: new Set(['conn:hidden']) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateVariables')
			registry().dispatch(new Set(['conn:hidden']), null)

			expect(queueSpy).toHaveBeenCalled()
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('catches a change mid-draw to a variable the previous draw did not read', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedVariables: new Set(['conn:old']) }))
			await drawer.getDrawStyle()

			const pending = deferred<ReturnType<typeof conversionResult>>()
			convertMock.mockReturnValueOnce(pending.promise)
			const drawPromise = drawer.getDrawStyle()

			// Not registered yet, so only seen because the in-flight draw is armed
			registry().dispatch(new Set(['conn:new']), null)

			pending.resolve(conversionResult({ usedVariables: new Set(['conn:new']) }))
			await drawPromise

			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
			expect(registry().stats().armed).toBe(0)
		})

		it('stops hearing about every change once the draw completes, even if it failed', async () => {
			convertMock.mockRejectedValueOnce(new Error('boom'))
			await expect(drawer.getDrawStyle()).rejects.toThrow('boom')

			expect(registry().stats().armed).toBe(0)
		})

		it('stops tracking when disposed', async () => {
			convertMock.mockResolvedValueOnce(
				conversionResult({ usedVariables: new Set(['conn:a']), hiddenVariables: new Set(['conn:b']) })
			)
			await drawer.getDrawStyle()
			expect(registry().stats().keys).toBe(2)

			drawer.dispose()
			expect(registry().stats()).toEqual({ keys: 0, controls: 0, dependencies: 0, armed: 0 })
		})
	})

	describe('onCompositeElementsChanged', () => {
		it('does nothing before any draw', async () => {
			drawer.onCompositeElementsChanged(new Set<CompositeElementIdString>(['conn:elem']))
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws and evicts when a used composite type changes', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedCompositeElements: new Set(['conn:elem']) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateCompositeType')
			const changed = new Set<CompositeElementIdString>(['conn:elem'])
			drawer.onCompositeElementsChanged(changed)

			expect(queueSpy).toHaveBeenCalledWith(changed)
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('does not redraw for an unrelated composite type', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ usedCompositeElements: new Set(['conn:elem']) }))
			await drawer.getDrawStyle()

			drawer.onCompositeElementsChanged(new Set<CompositeElementIdString>(['conn:other']))

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('evicts a hidden composite cache entry without redrawing when its type changes', async () => {
			convertMock.mockResolvedValueOnce(conversionResult({ hiddenCompositeElements: new Set(['conn:elem']) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateCompositeType')
			const changed = new Set<CompositeElementIdString>(['conn:elem'])
			drawer.onCompositeElementsChanged(changed)

			expect(queueSpy).toHaveBeenCalledWith(changed)
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})
	})

	describe('onButtonDrawn', () => {
		async function drawReferencing(referenced: string[], cyclic: string[] = []) {
			convertMock.mockResolvedValueOnce(
				conversionResult({
					referencedLocations: new Set(referenced),
					cyclicLocations: new Set(cyclic),
				})
			)
			await drawer.getDrawStyle()
		}

		it('ignores a render for a location we do not reference', async () => {
			await drawReferencing(['3/0/0'])

			drawer.onButtonDrawn(OTHER_LOCATION, { referencedLocations: new Set() } as any)

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws and evicts when a referenced location is drawn', async () => {
			await drawReferencing([formatLocation(OTHER_LOCATION)])

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateReferencedLocation')
			drawer.onButtonDrawn(OTHER_LOCATION, { referencedLocations: new Set() } as any)

			expect(queueSpy).toHaveBeenCalledWith(formatLocation(OTHER_LOCATION))
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('suppresses the redraw for an established cycle (target still references us back)', async () => {
			const otherStr = formatLocation(OTHER_LOCATION)
			await drawReferencing([otherStr], [otherStr])

			// The re-rendered target still points back at us -> no visible change, so suppress.
			drawer.onButtonDrawn(OTHER_LOCATION, { referencedLocations: new Set([formatLocation(LOCATION)]) } as any)

			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})

		it('redraws for a previously-cyclic location once the target no longer references us', async () => {
			const otherStr = formatLocation(OTHER_LOCATION)
			await drawReferencing([otherStr], [otherStr])

			// The target no longer references us -> the cycle is broken, we must redraw.
			drawer.onButtonDrawn(OTHER_LOCATION, { referencedLocations: new Set() } as any)

			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('evicts a hidden reference cache entry without redrawing when its target is drawn', async () => {
			// The reference is inside a disabled group: its target is tracked as hidden, not drawn.
			const otherStr = formatLocation(OTHER_LOCATION)
			convertMock.mockResolvedValueOnce(conversionResult({ hiddenReferencedLocations: new Set([otherStr]) }))
			await drawer.getDrawStyle()

			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidateReferencedLocation')
			drawer.onButtonDrawn(OTHER_LOCATION, { referencedLocations: new Set() } as any)

			// The stale embedded snapshot is evicted so re-showing re-fetches, but nothing visible changed.
			expect(queueSpy).toHaveBeenCalledWith(otherStr)
			await sleep(30)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})
	})

	describe('locationChanged / cache hooks', () => {
		it('clears the conversion cache and redraws on locationChanged', async () => {
			const clearSpy = vi.spyOn(cacheOf(drawer), 'clear')

			drawer.locationChanged()

			expect(clearSpy).toHaveBeenCalled()
			await vi.waitFor(() => expect(invalidateSpy).toHaveBeenCalledWith(CONTROL_ID))
		})

		it('queues a single element for invalidation via invalidateElement', () => {
			const queueSpy = vi.spyOn(cacheOf(drawer), 'queueInvalidate')

			drawer.invalidateElement('text0')

			expect(queueSpy).toHaveBeenCalledWith('text0')
		})

		it('clears the whole cache via clearCache', () => {
			const clearSpy = vi.spyOn(cacheOf(drawer), 'clear')

			drawer.clearCache()

			expect(clearSpy).toHaveBeenCalled()
		})
	})

	describe('loadElements / drawElements / visit', () => {
		function fieldDefault(type: keyof typeof elementSchemas, fieldId: string): unknown {
			const field = elementSchemas[type].flatMap((section) => section.fields).find((field) => field.id === fieldId)
			return field && 'default' in field ? field.default : undefined
		}

		it('exposes loaded elements and normalises them', () => {
			const clearSpy = vi.spyOn(cacheOf(drawer), 'clear')

			drawer.loadElements([{ id: 'c', type: 'canvas' } as any])

			expect(clearSpy).toHaveBeenCalled()
			expect(drawer.drawElements).toHaveLength(1)
			// Canvas gains its defaulted showStatusIcons during normalisation
			expect((drawer.drawElements[0] as any).showStatusIcons).toBeDefined()
		})

		it('fills in the missing properties of an existing element with the defaults that keep its drawing', () => {
			drawer.loadElements([{ id: 'b', type: 'box', x: { isExpression: false, value: 10 } } as any])

			const box = drawer.drawElements[0] as any
			expect(box.x).toEqual({ isExpression: false, value: 10 })
			// Not the red a new box is created with
			expect(box.color).toEqual({ isExpression: false, value: fieldDefault('box', 'color') })
			expect(box.cornerRadius).toEqual({ isExpression: false, value: 0 })
		})

		it('normalises nested group children', () => {
			drawer.loadElements([{ id: 'g', type: 'group', children: [{ id: 'c2', type: 'canvas' }] } as any])

			const group = drawer.drawElements[0] as any
			expect(group.children[0].showStatusIcons).toBeDefined()
		})

		it('treats undefined elements as an empty list', () => {
			drawer.loadElements(undefined)
			expect(drawer.drawElements).toEqual([])
		})

		it('passes the draw elements to a visitor', () => {
			drawer.loadElements([{ id: 'c', type: 'canvas' } as any])
			const visitor = { visitDrawElements: vi.fn() }

			drawer.visit(visitor)

			expect(visitor.visitDrawElements).toHaveBeenCalledWith(drawer.drawElements)
		})
	})

	describe('dispose', () => {
		it('clears the cache and cancels a pending redraw', async () => {
			const clearSpy = vi.spyOn(cacheOf(drawer), 'clear')

			// Schedule a redraw, then dispose before the debounce fires
			drawer.locationChanged()
			drawer.dispose()

			expect(clearSpy).toHaveBeenCalled()
			await sleep(40)
			expect(invalidateSpy).not.toHaveBeenCalled()
		})
	})
})
