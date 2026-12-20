import { faHome, faTableCells } from '@fortawesome/free-solid-svg-icons'
import './ButtonGridPanel.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import { observer } from 'mobx-react-lite'
import type React from 'react'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { UserConfigGridSize } from '@companion-app/shared/Model/UserConfigModel.js'
import type { ResolvedSurfaceView } from '@companion-app/shared/SurfaceLayout.js'
import { Button } from '~/Components/Button.js'
import { Grid } from '~/Components/Grid'
import { useHasBeenRendered } from '~/Hooks/useHasBeenRendered.js'
import { useResizeObserver } from '~/Hooks/useResizeObserver.js'
import { PageHeader } from '~/Layout/PageHeader.js'
import { KeyReceiver } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { ButtonGridHeader } from './ButtonGridHeader.js'
import { ButtonGridPageMenu } from './ButtonGridPageMenu.js'
import { ButtonGridResizePrompt } from './ButtonGridResizePrompt.js'
import { ButtonGridToolbar } from './ButtonGridToolbar.js'
import {
	useButtonGridView,
	useGridFocus,
	useGridPendingChangesJoin,
	useGridPressMode,
} from './ButtonGridViewContext.js'
import { ButtonGridZoomControl } from './ButtonGridZoomControl.js'
import { ButtonInfiniteGrid, PrimaryButtonGridIcon, type ButtonInfiniteGridRef } from './ButtonInfiniteGrid.js'
import { GridButtonDragOverlay } from './GridButtonDragOverlay.js'
import type { GridButtonModifiers } from './GridButtonPreview.js'
import { locationsInRectangle } from './GridGeometry.js'
import { GridHint } from './GridHint.js'
import { GridViewAsBanner } from './GridViewAsBanner.js'
import { GridViewAsControl } from './GridViewAsControl.js'
import type { GridZoomController, ZoomFit } from './GridZoom.js'
import { SurfaceCanvas, type SurfaceCanvasRef } from './SurfaceView/SurfaceCanvas.js'
import type { GridViewAsController } from './useGridViewAs.js'

interface ButtonsGridPanelProps {
	pageNumber: number
	onKeyDown: (event: React.KeyboardEvent) => void
	changePage: (pageNumber: number) => void
	gridZoomValue: number
	gridZoomController: GridZoomController
	/** The zoom's fit mode, while viewing as a surface; null for the grid */
	zoomFit: ZoomFit | null
	/** Told how wide the panel is, so the zoom can fit a surface to it */
	setAvailableWidth: (width: number) => void
	contextMenuButton: ControlLocation | null
	onButtonContextMenu: (location: ControlLocation, x: number, y: number) => void
	viewAs: GridViewAsController
	/** The bounds the grid is showing, which the surface being viewed as narrows */
	gridSize: UserConfigGridSize | undefined
	/** What the grid is being viewed as, or null when it is showing itself */
	/** The surface being viewed as, drawn in place of the grid itself */
	surfaceView: ResolvedSurfaceView | null
}

export const ButtonsGridPanel = observer(function ButtonsPage({
	pageNumber,
	onKeyDown,
	changePage,
	gridZoomValue,
	gridZoomController,
	zoomFit,
	setAvailableWidth,
	contextMenuButton,
	onButtonContextMenu,
	viewAs,
	gridSize,
	surfaceView,
}: ButtonsGridPanelProps) {
	const { pages } = useContext(RootAppStoreContext)
	const { store, actions } = useButtonGridView()

	const setPage = useCallback(
		(newPage: number) => {
			if (newPage >= 1 && newPage <= pages.data.length) {
				changePage(newPage)
			}
		},
		[changePage, pages]
	)

	const changePage2 = useCallback(
		(delta: number) => {
			const pageCount = pages.data.length

			let newPage = pageNumber + delta
			if (newPage < 1) newPage += pageCount
			if (newPage > pageCount) newPage -= pageCount

			if (!isNaN(newPage)) {
				changePage(newPage)
			}
		},
		[changePage, pageNumber, pages]
	)

	const pageInfo = pages.get(pageNumber)

	const gridRef = useRef<ButtonInfiniteGridRef>(null)
	const surfaceRef = useRef<SurfaceCanvasRef>(null)

	const resetPosition = useCallback(() => {
		gridRef.current?.resetPosition()
	}, [gridRef])

	const [hasBeenInView, isInViewRef] = useHasBeenRendered()

	// Held here rather than inside the control, so that the banner can open the same popover: the
	// states the banner reports need something choosing, and the chooser is otherwise out of reach
	const [configureOpen, setConfigureOpen] = useState(false)
	const openConfigure = useCallback(() => setConfigureOpen(true), [])
	const [viewportMinHeight, setViewportMinHeight] = useState(250) // arbitrary initial min-height
	const [viewportPreferredHeight, setViewportPreferredHeight] = useState(250)

	// Ctrl/cmd + wheel zooms, the way every canvas does. React attaches wheel passively at the root,
	// where preventDefault is a no-op, so this has to be a native listener to stop the browser
	// zooming the whole page instead.
	const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null)
	useEffect(() => {
		if (!contentElement) return

		const handleWheel = (e: WheelEvent) => {
			if (!e.ctrlKey && !e.metaKey) return // A plain wheel must still scroll the grid

			e.preventDefault()
			if (e.deltaY < 0) gridZoomController.zoomIn(true)
			else if (e.deltaY > 0) gridZoomController.zoomOut(true)
		}

		contentElement.addEventListener('wheel', handleWheel, { passive: false })
		return () => contentElement.removeEventListener('wheel', handleWheel)
	}, [contentElement, gridZoomController])

	// The panel is the space a surface has to fit in. Observed rather than read on window resize, as dragging the
	// split between the panels changes it too.
	const panelRef = useMemo(() => ({ current: contentElement?.parentElement ?? null }), [contentElement])
	const { width: panelWidth = 0 } = useResizeObserver({ ref: panelRef })
	useEffect(() => setAvailableWidth(panelWidth), [setAvailableWidth, panelWidth])

	const pressMode = useGridPressMode()
	const pendingChangesJoin = useGridPendingChangesJoin()

	// Inherited by every cell, so a dashed "about to change" outline is drawn in the colour of the set
	// it would join - matching the solid outline already on the buttons that are in it
	const contentStyle = useMemo(
		() => ({
			minHeight: viewportMinHeight,
			// A surface sizes the panel to its face instead, as it is rarely the shape of the grid
			height: surfaceView ? undefined : viewportPreferredHeight,
			'--pending-change-color':
				pendingChangesJoin === 'held-buttons' ? 'var(--color-copy-source)' : 'var(--color-grid-selection)',
		}),
		[viewportMinHeight, viewportPreferredHeight, surfaceView, pendingChangesJoin]
	)
	const focus = useGridFocus()

	// What a dragged box picks is the active tool's business: a region to select, the buttons a
	// transfer should take, or the ones to clear - and whether it is worth drawing one at all
	const marquee = useMemo(
		() => ({
			canStart: store.allowsMarquee,
			onSelect: (from: ControlLocation, to: ControlLocation, additive: boolean) =>
				store.handleMarquee(locationsInRectangle(from, to), from, additive, actions),
		}),
		[store, actions]
	)

	// A tool that is holding buttons ghosts them under the cursor, so it knows before the click lands
	const handleHover = useCallback(
		(location: ControlLocation | null, modifiers: GridButtonModifiers) =>
			store.handleHover(location, modifiers, actions),
		[store, actions]
	)

	// Keyboard navigation is useless if it walks the focus off the edge of what you can see
	useEffect(() => {
		if (focus && focus.pageNumber === pageNumber) {
			gridRef.current?.revealLocation(focus)
			surfaceRef.current?.revealLocation(focus)
		}
	}, [focus, pageNumber])

	return (
		<KeyReceiver onKeyDown={onKeyDown} tabIndex={0} className="button-grid-panel">
			<div className="button-grid-panel-header" ref={isInViewRef}>
				<PageHeader icon={faTableCells} title="Buttons" helpAction="/user-guide/config/buttons/" />

				<ButtonGridResizePrompt />

				<Grid.Row>
					<Grid.Col sm={12}>
						<ButtonGridHeader pageNumber={pageNumber} changePage={changePage2} setPage={setPage}>
							<ButtonGridZoomControl
								useCompactButtons={true}
								gridZoomValue={gridZoomValue}
								gridZoomController={gridZoomController}
								fit={zoomFit}
							/>
							<Button color="secondary" variant="ghost" onClick={resetPosition} title="Home Position" className="ms-1">
								<FontAwesomeIcon icon={faHome} />
							</Button>
							<GridViewAsControl
								controller={viewAs}
								configureOpen={configureOpen}
								setConfigureOpen={setConfigureOpen}
							/>
							<ButtonGridPageMenu pageNumber={pageNumber} pageInfo={pageInfo} />
						</ButtonGridHeader>
					</Grid.Col>
				</Grid.Row>

				<ButtonGridToolbar />
				<GridHint />

				<GridViewAsBanner
					resolution={viewAs.resolution}
					onConfigure={openConfigure}
					onExit={() => viewAs.setEnabled(false)}
				/>
			</div>
			{/* Rendered inside the grid's own styles, so the ghost is drawn the way the grid draws buttons */}
			<GridButtonDragOverlay />

			<div
				className={classNames('button-grid-panel-content', {
					'button-grid-panel-content-fit': !!surfaceView,
				})}
				style={contentStyle}
				ref={setContentElement}
			>
				{hasBeenInView &&
					gridSize &&
					(surfaceView ? (
						<SurfaceCanvas
							ref={surfaceRef}
							isHot={pressMode}
							pageNumber={pageNumber}
							contextMenuButton={contextMenuButton}
							view={surfaceView}
							gridSize={gridSize}
							drawScale={gridZoomValue / 100}
							setViewportMinHeight={setViewportMinHeight}
						/>
					) : (
						<ButtonInfiniteGrid
							ref={gridRef}
							isHot={pressMode}
							pageNumber={pageNumber}
							contextMenuButton={contextMenuButton}
							onButtonContextMenu={onButtonContextMenu}
							gridSize={gridSize}
							ButtonIconFactory={PrimaryButtonGridIcon}
							marquee={marquee}
							onHoverLocation={handleHover}
							drawScale={gridZoomValue / 100}
							setViewportMinHeight={setViewportMinHeight}
							setViewportPreferredHeight={setViewportPreferredHeight}
							fillViewportWidth={true}
						/>
					))}
			</div>
		</KeyReceiver>
	)
})
