import { observer } from 'mobx-react-lite'
import QuickLRU from 'quick-lru'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import { RENDER_CLOCK_INTERVAL_MS } from '@companion-app/shared/Graphics/AnimationTiming.js'
import type { ElementGeometry } from '@companion-app/shared/Graphics/Geometry.js'
import type { TextLayoutCache } from '@companion-app/shared/Graphics/ImageBase.js'
import { GraphicsLayeredButtonRenderer } from '@companion-app/shared/Graphics/LayeredRenderer.js'
import { DrawBounds, type ResolveButtonStylePropertiesConfig } from '@companion-app/shared/Graphics/Util.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { RendererButtonStyle } from '@companion-app/shared/Model/Render.js'
import { ButtonGraphicsDecorationType } from '@companion-app/shared/Model/StyleModel.js'
import { PromiseDebounce } from '@companion-app/shared/PromiseDebounce.js'
import { useLocalStorage } from '~/Hooks/useLocalStorage.js'
import { useResizeObserver } from '~/Hooks/useResizeObserver.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { useComputed } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import type { LayeredStyleStore } from '../StyleStore.js'
import { AspectRatioPicker } from './AspectRatioPicker.js'
import {
	buildOptionValues,
	getDraggableBoundsFields,
	getDraggableLineFields,
	type BoundsFractions,
	type BoundsKey,
} from './boundsFields.js'
import { fitCanvasSize, PAD_X, PAD_Y } from './canvasSize.js'
import { useLayeredButtonDrawStyleParser } from './DrawStyleParser.js'
import { filterElementRects, findElementRect, hitTestElements } from './elementHitTest.js'
import FontLoader from './FontLoader.js'
import { GraphicsImage } from './Image.js'
import { LineSelectionOverlay } from './LineSelectionOverlay.js'
import { QuickActionsToolbar } from './QuickActionsToolbar.js'
import { SelectionOverlay } from './SelectionOverlay.js'

interface LayeredButtonPreviewRendererProps {
	controlId: SomeControlId
	/** The location of the button, or null if the elements aren't those of a button */
	location: ControlLocation | null
	/**
	 * Draw the elements on their own, without the status icons of a button, and with its top bar only when asked to,
	 * dimmed as it isn't one of the elements. For elements which are drawn inside another, such as those of a custom
	 * element
	 */
	bare: boolean
	styleStore: LayeredStyleStore
}
export const LayeredButtonPreviewRenderer = observer(function LayeredButtonPreviewRenderer({
	controlId,
	location,
	bare,
	styleStore,
}: LayeredButtonPreviewRendererProps) {
	const { userConfig } = useContext(RootAppStoreContext)

	// Shows the room a use which fills a button with a top bar gets
	const [showTopBar, setShowTopBar] = useLocalStorage('custom-element-preview-top-bar', false)

	const drawConfig = useComputed<ResolveButtonStylePropertiesConfig>(
		() =>
			bare
				? {
						buttons_decoration: showTopBar ? ButtonGraphicsDecorationType.TopBar : ButtonGraphicsDecorationType.None,
						buttons_status_icons: 'none',
					}
				: {
						buttons_decoration: userConfig.properties?.buttons_decoration ?? ButtonGraphicsDecorationType.TopBar,
						buttons_status_icons: userConfig.properties?.buttons_status_icons ?? 'show',
					},
		[userConfig, bare, showTopBar]
	)

	// Remembered apart for elements drawn on their own, which are often a different shape from the buttons
	const [aspectRatio, setAspectRatio] = useLocalStorage(
		bare ? 'custom-element-preview-aspect-ratio' : 'layered-button-preview-aspect-ratio',
		'1:1'
	)

	// The canvas is sized in JS to fit the measured container. It can't be done in CSS: the wrapper has to
	// shrink-wrap the canvas exactly (the selection overlay positions itself as a percentage of that box),
	// which leaves the canvas's own `max-height: 100%` resolving against an auto-height parent, so it would
	// never scale down and would overflow the panel instead.
	const containerRef = useRef<HTMLDivElement>(null)
	const { width: containerWidth = 0, height: containerHeight = 0 } = useResizeObserver({ ref: containerRef })

	const { width, height } = useMemo(
		() => fitCanvasSize(aspectRatio, containerWidth, containerHeight),
		[aspectRatio, containerWidth, containerHeight]
	)

	// Text is drawn by the backend for exactly this canvas, so that it matches the real button
	const previewCanvas = useMemo(
		() => ({
			width: width + PAD_X * 2,
			height: height + PAD_Y * 2,
			paddingX: PAD_X,
			paddingY: PAD_Y,
			defaultDecoration: drawConfig.buttons_decoration,
		}),
		[width, height, drawConfig.buttons_decoration]
	)
	const drawStyle = useLayeredButtonDrawStyleParser(
		controlId,
		location ?? undefined,
		drawConfig,
		styleStore,
		previewCanvas
	)

	// Owned here rather than in the overlay: the toolbar toggles them and the overlay's drag math reads
	// them. Refs are what the drag listeners read, since they're registered once per drag.
	const [linked, setLinked] = useState(false)
	const linkedRef = useRef(false)
	const toggleLinked = useCallback(() => {
		linkedRef.current = !linkedRef.current
		setLinked(linkedRef.current)
	}, [])

	const [snapEnabled, setSnapEnabled] = useState(true)
	const snapEnabledRef = useRef(true)
	const toggleSnapEnabled = useCallback(() => {
		snapEnabledRef.current = !snapEnabledRef.current
		setSnapEnabled(snapEnabledRef.current)
	}, [])

	return (
		<div className="button-layer-preview-main">
			<ElementQuickActions
				controlId={controlId}
				styleStore={styleStore}
				linked={linked}
				onToggleLinked={toggleLinked}
				snapEnabled={snapEnabled}
				onToggleSnapEnabled={toggleSnapEnabled}
			/>
			<div className="button-layer-canvas-section">
				<div className="button-layer-canvas-container" ref={containerRef}>
					<LayeredButtonCanvas
						className="button-layer-canvas"
						width={width}
						height={height}
						location={location}
						drawStyle={drawStyle}
						hiddenElements={styleStore.hiddenElements}
						selectedElementId={styleStore.selectedElementId}
						controlId={controlId}
						styleStore={styleStore}
						linkedRef={linkedRef}
						snapEnabledRef={snapEnabledRef}
						dimTopBar={bare}
					/>
				</div>
				<AspectRatioPicker
					value={aspectRatio}
					setValue={setAspectRatio}
					topBar={bare ? { shown: showTopBar, setShown: setShowTopBar } : null}
				/>
			</div>
		</div>
	)
})

/**
 * The command half of the editor (centre / fill / aspect-lock / z-order), as opposed to the direct
 * manipulation the SelectionOverlay provides.
 */
const ElementQuickActions = observer(function ElementQuickActions({
	controlId,
	styleStore,
	linked,
	onToggleLinked,
	snapEnabled,
	onToggleSnapEnabled,
}: {
	controlId: SomeControlId
	styleStore: LayeredStyleStore
	linked: boolean
	onToggleLinked: () => void
	snapEnabled: boolean
	onToggleSnapEnabled: () => void
}) {
	const updateOptionsMutation = useMutationExt(trpc.controls.styles.updateOptions.mutationOptions())
	const moveElementMutation = useMutationExt(trpc.controls.styles.moveElement.mutationOptions())

	const selectedElement = styleStore.getSelectedElement()
	const elementId = selectedElement?.id
	const boundsFields = selectedElement ? getDraggableBoundsFields(selectedElement) : null

	// Only top-level elements with plain bounds can be repositioned from here
	const indexInParent = styleStore.elements.findIndex((el) => el.id === elementId)
	const isTopLevel = indexInParent >= 0
	const boundsDisabled = !elementId || !boundsFields || !isTopLevel

	// The only place these explanations reach the user: the outline the overlays draw over a selection they
	// can't edit is `pointer-events: none`, so a `title` on it would never be hovered.
	const boundsDisabledReason = !elementId
		? 'Select an element to edit it on the canvas'
		: selectedElement?.type === 'canvas'
			? 'The Canvas layer has no position or scale to edit'
			: !isTopLevel
				? 'Elements inside a group are not yet editable in the preview'
				: selectedElement?.type === 'line'
					? getDraggableLineFields(selectedElement)
						? 'Lines have no position or scale - drag their endpoints on the canvas instead'
						: 'The line endpoints are set by an expression - edit them in the properties below'
					: !boundsFields
						? 'Preview editing is disabled because this element uses an expression to control its position or scale.'
						: null

	const commit = useCallback(
		(fields: BoundsFractions, changedKeys: readonly BoundsKey[]) => {
			if (!elementId) return
			updateOptionsMutation
				.mutateAsync({ controlId, elementId, values: buildOptionValues(fields, changedKeys) })
				.catch((e) => console.error('Failed to update element bounds', e))
		},
		[updateOptionsMutation, controlId, elementId]
	)

	const centerHorizontal = useCallback(() => {
		if (boundsFields) commit({ ...boundsFields, x: (1 - boundsFields.width) / 2 }, ['x'])
	}, [boundsFields, commit])

	const centerVertical = useCallback(() => {
		if (boundsFields) commit({ ...boundsFields, y: (1 - boundsFields.height) / 2 }, ['y'])
	}, [boundsFields, commit])

	const fillBounds = useCallback(() => {
		commit({ x: 0, y: 0, width: 1, height: 1 }, ['x', 'y', 'width', 'height'])
	}, [commit])

	const moveToZ = useCallback(
		(newIndex: number) => {
			if (!elementId) return
			moveElementMutation
				.mutateAsync({ controlId, elementId, parentElementId: null, newIndex })
				.catch((e) => console.error('Failed to reorder element', e))
		},
		[moveElementMutation, controlId, elementId]
	)

	const siblingCount = styleStore.elements.length
	// `newIndex` is applied after the element is spliced out, so the top slot is length-1. Data index 0 is
	// the locked canvas background, so the lowest a real element can sit is 1.
	const bringToFront = useCallback(() => moveToZ(siblingCount - 1), [moveToZ, siblingCount])
	const sendToBack = useCallback(() => moveToZ(1), [moveToZ])

	// The canvas is pinned to the bottom of the stack and isn't a drawable layer, so it has no z-order to change
	const canReorder = isTopLevel && selectedElement?.type !== 'canvas'

	return (
		<QuickActionsToolbar
			onCenterHorizontal={centerHorizontal}
			onCenterVertical={centerVertical}
			onFill={fillBounds}
			linked={linked}
			onToggleLinked={onToggleLinked}
			snapEnabled={snapEnabled}
			onToggleSnapEnabled={onToggleSnapEnabled}
			onBringToFront={bringToFront}
			onSendToBack={sendToBack}
			canBringToFront={canReorder && indexInParent < siblingCount - 1}
			canSendToBack={canReorder && indexInParent > 1}
			boundsDisabled={boundsDisabled}
			boundsDisabledReason={boundsDisabledReason}
		/>
	)
})

interface LayeredButtonCanvasProps {
	width: number
	height: number
	location: ControlLocation | null
	drawStyle: RendererButtonStyle | null
	hiddenElements: ReadonlySet<string>
	selectedElementId: string | null
	className?: string
	controlId: SomeControlId
	styleStore: LayeredStyleStore
	linkedRef: React.RefObject<boolean>
	snapEnabledRef: React.RefObject<boolean>
	/** Dim any top bar, as it is drawn only to show the room a button leaves the elements */
	dimTopBar: boolean
}
const LayeredButtonCanvas = observer(function LayeredButtonCanvas({
	width,
	height,
	location,
	drawStyle,
	hiddenElements,
	selectedElementId,
	className,
	controlId,
	styleStore,
	linkedRef,
	snapEnabledRef,
	dimTopBar,
}: LayeredButtonCanvasProps) {
	const drawContext = useRef<RendererDrawContext | null>(null)

	// Element geometry as resolved by the renderer itself, so the editor never has to recompute the layout
	const [geometry, setGeometry] = useState<readonly ElementGeometry[]>([])

	const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
	useEffect(() => {
		if (!canvas || !drawStyle) return

		// Setup the context on the first run, or when something changes
		if (!drawContext.current || drawContext.current.canvas !== canvas) {
			// Drop the previous canvas' geometry rather than hit-testing against a stale layout
			setGeometry([])
			drawContext.current?.dispose()
			drawContext.current = new RendererDrawContext(canvas, setGeometry)
		}

		// Update any cached properties
		drawContext.current.setHiddenElements(hiddenElements)
		drawContext.current.setSelectedElementId(selectedElementId)

		// Pass the new draw style to the context
		drawContext.current.draw(drawStyle)
	}, [canvas, location, drawStyle, hiddenElements, selectedElementId])

	// Stop any animation from drawing once the canvas is gone. A disposed context can't be reused, so a remount
	// (as StrictMode does) creates a new one
	useEffect(
		() => () => {
			drawContext.current?.dispose()
			drawContext.current = null
		},
		[]
	)

	// The first paint can happen before the custom fonts finish loading, so text gets measured against the
	// fallback font. Once the fonts are ready, drop the stale measurements and redraw at the correct size.
	useEffect(() => {
		const unsub = FontLoader.listenForFontLoad(() => {
			if (drawContext.current) drawContext.current.invalidateFontMetrics()
		})

		return () => {
			if (unsub !== 'loaded') {
				// Stop listening for font load events
				return unsub()
			}
		}
	}, [])

	const canvasWidthPx = width + PAD_X * 2
	const canvasHeightPx = height + PAD_Y * 2

	const selectedElement = selectedElementId ? styleStore.getSelectedElement() : undefined

	// Use the fully-resolved per-button decoration (drawStyle.decoration), not the global default - a button's
	// own canvas element can override it (eg to "None"), which changes whether top-bar space is reserved and
	// would otherwise throw off the overlay's alignment with what's actually drawn.
	const contentBoundsPx = useMemo(
		() =>
			drawStyle
				? GraphicsLayeredButtonRenderer.computeContentBounds(
						new DrawBounds(PAD_X, PAD_Y, width, height),
						drawStyle.decoration
					)
				: null,
		[drawStyle, width, height]
	)

	// Rects for every selectable element, used for click-to-select and for outlining an unselectable section
	const selectableIds = styleStore.selectableElementIds
	const elementRects = useMemo(
		() => (drawStyle ? filterElementRects(geometry, drawStyle.elements, hiddenElements, selectableIds) : []),
		[drawStyle, geometry, hiddenElements, selectableIds]
	)

	const selectElementById = useCallback((id: string) => styleStore.setSelectedEntryId(id), [styleStore])

	const onCanvasPointerDown = useCallback(
		(e: React.PointerEvent<HTMLCanvasElement>) => {
			if (!canvas) return

			const rect = canvas.getBoundingClientRect()
			const x = ((e.clientX - rect.left) * canvas.width) / rect.width
			const y = ((e.clientY - rect.top) * canvas.height) / rect.height

			styleStore.setSelectedEntryId(hitTestElements(elementRects, x, y)?.id ?? null)
		},
		[canvas, elementRects, styleStore]
	)

	const canvasEl = (
		<canvas
			// Use the dimensions as a key to force a redraw when they change
			key={`${width}x${height}`}
			className={className}
			ref={setCanvas}
			width={canvasWidthPx}
			height={canvasHeightPx}
			onPointerDown={onCanvasPointerDown}
		/>
	)

	// The decoration above the content area, as a percentage of the canvas like the selection overlay
	const topBarHeightPx = contentBoundsPx ? contentBoundsPx.y - PAD_Y : 0

	return (
		<div className="button-layer-canvas-wrapper">
			{canvasEl}
			{dimTopBar && topBarHeightPx > 0 && (
				<div
					className="button-layer-canvas-top-bar-dim"
					style={{
						left: `${(PAD_X / canvasWidthPx) * 100}%`,
						top: `${(PAD_Y / canvasHeightPx) * 100}%`,
						width: `${(width / canvasWidthPx) * 100}%`,
						height: `${(topBarHeightPx / canvasHeightPx) * 100}%`,
					}}
				/>
			)}
			{canvas &&
				drawStyle &&
				contentBoundsPx &&
				selectedElement &&
				// Lines are defined by two endpoints rather than bounds, so they get their own overlay
				(selectedElement.type === 'line' ? (
					<LineSelectionOverlay
						controlId={controlId}
						canvas={canvas}
						selectedElement={selectedElement}
						selectedElementRect={findElementRect(elementRects, selectedElement.id) ?? null}
						isTopLevelSelection={styleStore.elements.some((el) => el.id === selectedElement.id)}
						elementRects={elementRects}
						contentBoundsPx={contentBoundsPx}
						canvasSizePx={{ width: canvasWidthPx, height: canvasHeightPx }}
						snapEnabledRef={snapEnabledRef}
					/>
				) : (
					<SelectionOverlay
						controlId={controlId}
						canvas={canvas}
						selectedElement={selectedElement}
						selectedElementRect={findElementRect(elementRects, selectedElement.id) ?? null}
						isTopLevelSelection={styleStore.elements.some((el) => el.id === selectedElement.id)}
						elementRects={elementRects}
						contentBoundsPx={contentBoundsPx}
						canvasSizePx={{ width: canvasWidthPx, height: canvasHeightPx }}
						linkedRef={linkedRef}
						snapEnabledRef={snapEnabledRef}
						onSelectElement={selectElementById}
					/>
				))}
		</div>
	)
})

class RendererDrawContext {
	/**
	 * Drawn offscreen, then copied to the canvas once complete: a draw waits on images to decode (eg each new raster of
	 * an element), and the browser would otherwise paint the canvas while it is cleared and only partly drawn
	 */
	readonly #image: GraphicsImage
	readonly #offscreen: HTMLCanvasElement
	readonly #context2d: CanvasRenderingContext2D
	readonly #textLayoutCache: TextLayoutCache
	readonly #debounce: PromiseDebounce
	readonly #onGeometry: (geometry: readonly ElementGeometry[]) => void
	readonly canvas: HTMLCanvasElement

	#hiddenElements: ReadonlySet<string> = new Set()
	#selectedElementId: string | null = null

	/** Redraws an animated image on the next tick of the render clock */
	#animationTimer: ReturnType<typeof setTimeout> | null = null
	/** Set once the canvas is no longer shown, so a draw still in flight doesn't schedule another */
	#disposed = false

	constructor(canvas: HTMLCanvasElement, onGeometry: (geometry: readonly ElementGeometry[]) => void) {
		const context2d = canvas.getContext('2d')
		if (!context2d) throw new Error('Failed to get 2d context')

		const offscreen = document.createElement('canvas')
		offscreen.width = canvas.width
		offscreen.height = canvas.height

		const textLayoutCache: TextLayoutCache = new QuickLRU({ maxSize: 200 })
		const image = GraphicsImage.create(offscreen, textLayoutCache)
		if (!image) throw new Error('Failed to create image')

		this.#image = image
		this.#offscreen = offscreen
		this.#context2d = context2d
		this.#textLayoutCache = textLayoutCache
		this.#debounce = new PromiseDebounce(this.#debounceDraw, 1, 10)
		this.#onGeometry = onGeometry
		this.canvas = canvas
	}

	#lastDrawStyle: RendererButtonStyle | null = null
	#debounceDraw = async () => {
		if (this.#disposed) return
		try {
			if (!this.#lastDrawStyle) throw new Error('No draw style!')

			this.#image.clear()

			// draw checkerboard
			const box_size = 10
			const max_x = this.#image.width - PAD_X * 2
			const max_y = this.#image.height - PAD_Y * 2
			for (let x = 0; x < Math.ceil(max_x / box_size); x++) {
				for (let y = 0; y < Math.ceil(max_y / box_size); y++) {
					if (x % 2 === y % 2) continue

					const x2 = Math.min(PAD_X + (x + 1) * box_size, max_x + PAD_X)
					const y2 = Math.min(PAD_Y + (y + 1) * box_size, max_y + PAD_Y)

					this.#image.box(PAD_X + x * box_size, PAD_Y + y * box_size, x2, y2, 'rgba(0,0,0,0.1)')
				}
			}

			const geometry = await GraphicsLayeredButtonRenderer.draw(
				this.#image,
				this.#lastDrawStyle,
				this.#hiddenElements,
				this.#selectedElementId,
				{ x: PAD_X, y: PAD_Y }
			)

			this.#image.drawComplete()
			if (this.#disposed) return

			this.#context2d.clearRect(0, 0, this.canvas.width, this.canvas.height)
			this.#context2d.drawImage(this.#offscreen, 0, 0)
			this.#onGeometry(geometry)

			if (!this.#disposed && this.#image.lastDrawWasAnimated && !this.#animationTimer) {
				this.#animationTimer = setTimeout(() => {
					this.#animationTimer = null
					this.#debounce.trigger()
				}, RENDER_CLOCK_INTERVAL_MS)
			}
		} catch (e) {
			console.error('draw failed!', e)
		}
	}

	setHiddenElements(hiddenElements: ReadonlySet<string>) {
		this.#hiddenElements = hiddenElements
		this.#debounce.trigger()
	}

	setSelectedElementId(selectedElementId: string | null) {
		this.#selectedElementId = selectedElementId
		this.#debounce.trigger()
	}

	/** Stop drawing, as the canvas is no longer shown */
	dispose() {
		this.#disposed = true
		if (this.#animationTimer) clearTimeout(this.#animationTimer)
		this.#animationTimer = null
	}

	draw(drawStyleFull: RendererButtonStyle) {
		this.#lastDrawStyle = drawStyleFull
		this.#debounce.trigger()
	}

	/**
	 * Discard cached text measurements and redraw. The text-layout cache keys font line-box ratios and fitted
	 * layouts by font spec only, so any measured before `companion-sans` finished loading (the first paint
	 * happens before the fonts are ready) would otherwise stick until the context is recreated - leaving text
	 * sized against the fallback font's metrics. Call this once the fonts load so they are re-measured.
	 */
	invalidateFontMetrics() {
		this.#textLayoutCache.clear()
		this.#debounce.trigger()
	}
}
