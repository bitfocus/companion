import { faCalculator, faDollarSign, faGift, faLayerGroup, faThLarge } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate, useParams } from '@tanstack/react-router'
import { observer } from 'mobx-react-lite'
import { nanoid } from 'nanoid'
import {
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import { useMediaQuery } from 'usehooks-ts'
import { formatLocation, isLocationOnGrid, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { ContextMenu } from '~/Components/ContextMenu.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { TabArea } from '~/Components/TabArea.js'
import { SplitPanels } from '~/Layout/SplitPanels.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { assertNever, useComputed } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { ButtonsGridPanel } from './ButtonGridPanel.js'
import { ButtonGridStore } from './ButtonGridStore.js'
import { ButtonGridViewProvider, type ButtonGridView } from './ButtonGridViewContext.js'
import {
	buildButtonsSplat,
	buttonsRoute,
	editorPanelAt,
	parseButtonsSplat,
	type ButtonEditorPanel,
	type ButtonsHistory,
	type ButtonsPanel,
} from './ButtonsUrl.js'
import { EditButton } from './EditButton/EditButton.js'
import type { ButtonEditorPosition } from './EditButton/useButtonEditorMainTab.js'
import { getLastButtonsView, rememberButtonsView, resolveViewedPage, resolveViewedPanel } from './GridPageNavigation.js'
import type { GridTransferOperation, GridTransferPair } from './GridTools/index.js'
import { locationAfterTransfer } from './GridTransferRequest.js'
import { unionGridBounds } from './GridViewAs.js'
import { GridViewGrowPanel } from './GridViewGrowPanel.js'
import { useGridZoom, useSurfaceZoom } from './GridZoom.js'
import { PagesList } from './Pages.js'
import { PageVariablesPanel } from './PageVariablesPanel.js'
import { ConnectionPresets } from './Presets/Presets.js'
import type { PresetsSource } from './Presets/PresetsSource.js'
import { controlLocation, stepToNearestControl, surfaceFitZoom } from './SurfaceView/surfaceGeometry.js'
import { useButtonContextMenu } from './useButtonContextMenu.js'
import { useGridDropMonitor } from './useGridDropMonitor.js'
import { useGridKeyboard } from './useGridKeyboard.js'
import { useGridToolActions } from './useGridToolActions.js'
import { useGridViewAs } from './useGridViewAs.js'

/** What follows `/buttons/` in the URL */
/**
 * What follows `/buttons/` in the URL, or null before the router has settled on it. Read from the matched
 * route rather than matched against the location, which is still the old one on the way in from another page.
 */
function useButtonsSplat(): string | null {
	return useParams({ strict: false, select: (params) => params._splat ?? null })
}

/** The panel tabs, as the tab bar names them */
type PanelTab = 'grid' | 'edit' | 'pages' | 'page-variables' | 'presets'

function panelTab(panel: ButtonsPanel, isLargeScreen: boolean): PanelTab {
	switch (panel.kind) {
		case 'default':
			// The grid is a tab of its own only when there isn't room for it beside the panel
			return isLargeScreen ? 'pages' : 'grid'
		case 'pages':
		case 'page-variables':
		case 'presets':
			return panel.kind
		case 'edit':
		case 'create':
			return 'edit'
		default:
			assertNever(panel)
			return 'pages'
	}
}

/** How long the button being edited can be off the grid before it counts as deleted, rather than part way through a move */
const MISSING_CONTROL_GRACE_MS = 500

function isEditorPanel(panel: ButtonsPanel): panel is ButtonEditorPanel {
	return panel.kind === 'edit' || panel.kind === 'create'
}

export const ButtonsPage = observer(function ButtonsPage() {
	const { userConfig, pages } = useContext(RootAppStoreContext)

	const confirmModalRef = useRef<GenericConfirmModalRef>(null)
	const [gridZoomController, gridZoomValue] = useGridZoom('grid')

	const isLargeScreen = useMediaQuery('(min-width: 1200px)')

	const [tabResetToken, setTabResetToken] = useState(nanoid())

	// Selection and the active tool live here rather than in component state, so the grid cells can
	// each subscribe to just the part that concerns them
	const [gridStore] = useState(() => new ButtonGridStore())

	const navigate = useNavigate()
	const splat = useButtonsSplat()
	const latestSplat = useRef(splat)
	useLayoutEffect(() => {
		latestSplat.current = splat
	}, [splat])
	// Until the URL is known, show what was last shown, without writing anything back
	const urlState = useMemo(() => parseButtonsSplat(splat ?? getLastButtonsView()), [splat])
	const gridSize = userConfig.properties?.gridSize

	// A viewed surface draws its own face over the grid, but the configured grid stays the coordinate
	// space: controls it has beyond the grid are shown unconfigurable rather than placed off-grid.
	const viewAs = useGridViewAs()

	const pageCount = pages.pageCount
	// Only a viewed surface reaches cells off the grid, to offer growing it to them
	const createGrid = viewAs.resolution.status === 'off' ? (gridSize ?? null) : null
	const urlPanel = useMemo(
		() => resolveViewedPanel(urlState.panel, pageCount, createGrid),
		[urlState.panel, pageCount, createGrid]
	)

	// Resolved for this render, and the URL corrected afterwards, rather than mutating as we go
	const pageNumber = useMemo(() => resolveViewedPage(urlState.pageNumber, pageCount), [urlState.pageNumber, pageCount])

	const goTo = useCallback(
		(pageNumber: number, panel: ButtonsPanel, history: ButtonsHistory) => {
			// Going nowhere leaves nothing to go back to
			if (buildButtonsSplat(pageNumber, panel) === latestSplat.current) return
			void navigate({ ...buttonsRoute(pageNumber, panel), replace: history === 'replace' })
		},
		[navigate]
	)

	// The URL says what is shown, which is not always what it was asked to show
	const shownSplat = buildButtonsSplat(pageNumber, urlPanel)
	useEffect(() => {
		if (splat !== null && shownSplat !== splat) goTo(pageNumber, urlPanel, 'replace')
	}, [shownSplat, splat, goTo, pageNumber, urlPanel])

	useEffect(() => {
		if (splat !== null) rememberButtonsView(shownSplat)
	}, [splat, shownSplat])

	const setPageNumber = useCallback(
		(pageNumber: number, history: ButtonsHistory) => {
			// The panel stays as it is, so an open editor can be used while looking at another page
			goTo(pageNumber, urlPanel, history)
		},
		[goTo, urlPanel]
	)
	const goToPage = useCallback((pageNumber: number) => setPageNumber(pageNumber, 'push'), [setPageNumber])
	// Holding a key would otherwise leave a page of history for every page flipped past
	const flipToPage = useCallback((pageNumber: number) => setPageNumber(pageNumber, 'replace'), [setPageNumber])

	// The editor and the presets keep their place while another panel is shown, so their tabs go back to it
	const urlEditor = isEditorPanel(urlPanel) ? urlPanel : null
	const [lastEditor, setLastEditor] = useState<ButtonEditorPanel | null>(null)
	useEffect(() => {
		if (urlEditor) setLastEditor(urlEditor)
	}, [urlEditor])
	const editorPanel = urlEditor ?? lastEditor

	const urlPresetsSource = urlPanel.kind === 'presets' ? urlPanel.source : undefined
	const [lastPresetsSource, setLastPresetsSource] = useState<PresetsSource | null>(null)
	useEffect(() => {
		if (urlPresetsSource !== undefined) setLastPresetsSource(urlPresetsSource)
	}, [urlPresetsSource])

	/** Change what the editor shows, wherever it is being kept */
	const setEditorPanel = useCallback(
		(panel: ButtonEditorPanel | null) => {
			if (urlEditor) {
				goTo(pageNumber, panel ?? { kind: 'default' }, 'replace')
			} else {
				setLastEditor(panel)
			}
		},
		[urlEditor, goTo, pageNumber]
	)

	// A button is found by its id, so the editor follows it wherever it is moved
	const editorControlLocation = useComputed(
		() => (editorPanel?.kind === 'edit' ? (pages.getLocationOfControlId(editorPanel.controlId) ?? null) : null),
		[pages, editorPanel]
	)

	// Where the button being edited was last seen. A move empties its cell before filling the new one, so
	// for a moment it is nowhere, and if it stays that way it was deleted and the editor stays on its cell.
	const [lastSeenControl, setLastSeenControl] = useState<{
		controlId: BankControlId
		location: ControlLocation
	} | null>(null)
	const editorControlId = editorPanel?.kind === 'edit' ? editorPanel.controlId : null
	useEffect(() => {
		if (editorControlId && editorControlLocation) {
			setLastSeenControl({ controlId: editorControlId, location: editorControlLocation })
		}
	}, [editorControlId, editorControlLocation])
	const lastSeenLocation =
		editorControlId && lastSeenControl?.controlId === editorControlId ? lastSeenControl.location : null

	const editorLocation =
		editorPanel?.kind === 'create' ? editorPanel.location : (editorControlLocation ?? lastSeenLocation)

	// An empty cell stops being one once a button is made (or copied, or moved) into it
	const createdControlId = useComputed(
		() => (editorPanel?.kind === 'create' ? (pages.getControlIdAtLocation(editorPanel.location) ?? null) : null),
		[pages, editorPanel]
	)
	useEffect(() => {
		if (createdControlId) setEditorPanel({ kind: 'edit', controlId: createdControlId, tab: null, stepId: null })
	}, [createdControlId, setEditorPanel])

	const editorControlMissing = editorPanel?.kind === 'edit' && !editorControlLocation
	useEffect(() => {
		if (!editorControlMissing) return

		const timer = setTimeout(() => {
			// Without having seen it (a stale link) there is nothing to show
			setEditorPanel(lastSeenLocation ? { kind: 'create', location: lastSeenLocation } : null)
		}, MISSING_CONTROL_GRACE_MS)
		return () => clearTimeout(timer)
	}, [editorControlMissing, lastSeenLocation, setEditorPanel])

	// What the grid's callbacks need, without rebuilding them (and the tools, and every cell) as it changes.
	// Kept in a layout effect, so it is up to date before any effect could call one.
	const latest = useRef({ urlEditor, editorPanel, editorLocation, setEditorPanel })
	useLayoutEffect(() => {
		latest.current = { urlEditor, editorPanel, editorLocation, setEditorPanel }
	}, [urlEditor, editorPanel, editorLocation, setEditorPanel])

	const surfaceView = viewAs.resolution.status === 'ready' ? viewAs.resolution.view : null

	// A surface has a zoom of its own, remembered for its kind, which until set by hand fits it to the panel
	const [panelWidth, setPanelWidth] = useState(0)
	const surfaceZoom = useSurfaceZoom(
		viewAs.resolution.status === 'ready' ? viewAs.resolution.zoomKey : null,
		surfaceView ? surfaceFitZoom(surfaceView, panelWidth) : 100
	)
	const zoomController = surfaceZoom?.controller ?? gridZoomController
	const zoomValue = surfaceZoom?.value ?? gridZoomValue

	// Growing to fit keeps the whole current grid, so nothing already placed is lost
	const growGridBounds =
		gridSize && viewAs.resolution.status === 'ready'
			? unionGridBounds(gridSize, viewAs.resolution.view.gridBounds)
			: null
	const viewingName = viewAs.resolution.status === 'ready' ? viewAs.resolution.displayName : null

	// The surface answers for itself which buttons it shows and which one is next to which, because its
	// controls are wherever the device puts them rather than on a lattice the store could walk
	useEffect(() => {
		gridStore.setViewShape(
			surfaceView
				? {
						locations: surfaceView.controls.map((control) => controlLocation(control, pageNumber)),
						stepFocus: (from, rowDelta, columnDelta) => {
							const current = surfaceView.controls.find(
								(control) => control.cell.row === from.row && control.cell.column === from.column
							)
							if (!current) return null

							const next = stepToNearestControl(surfaceView, current, rowDelta, columnDelta)
							return next ? controlLocation(next, pageNumber) : null
						},
					}
				: null
		)
	}, [gridStore, surfaceView, pageNumber])

	const openEditor = useCallback(
		(location: ControlLocation) => {
			// Another button opens on the same tab, and the same step where it has one
			const current = latest.current.editorPanel
			const tab = current?.kind === 'edit' ? current.tab : null
			const stepId = current?.kind === 'edit' ? current.stepId : null
			goTo(location.pageNumber, editorPanelAt(pages.getControlIdAtLocation(location), location, tab, stepId), 'push')
			setTabResetToken(nanoid())
		},
		[goTo, pages]
	)

	const isOccupied = useCallback(
		(location: ControlLocation) => Boolean(pages.getControlIdAtLocation(location)),
		[pages]
	)

	const onGridChanged = useCallback((operation: GridTransferOperation, pairs: GridTransferPair[]) => {
		setTabResetToken(nanoid())

		// The editor follows the button it was showing, like the selection does, rather than staying on the cell.
		// A moved button keeps its id and so is followed already; a copy is a new button, not yet known.
		const { editorPanel, editorLocation, setEditorPanel } = latest.current
		if (!editorPanel || !editorLocation || (editorPanel.kind === 'edit' && operation !== 'copy')) return

		const landed = locationAfterTransfer(editorLocation, pairs)
		if (formatLocation(landed) !== formatLocation(editorLocation)) {
			setEditorPanel({ kind: 'create', location: landed })
		}
	}, [])

	const actions = useGridToolActions({
		store: gridStore,
		gridSize,
		isOccupied,
		openEditor,
		confirmRef: confirmModalRef,
		onGridChanged,
	})

	// A selection belongs to one page, while a half-finished copy deliberately outlives the change
	useEffect(() => {
		gridStore.setViewPage(pageNumber, actions)
	}, [pageNumber, gridStore, actions])

	// Arriving at a button from elsewhere (a link, a reference) selects it, as clicking it would have
	const urlEditorLocationKey = urlEditor && editorLocation ? formatLocation(editorLocation) : null
	useEffect(() => {
		const { editorLocation } = latest.current
		if (!urlEditorLocationKey || !editorLocation) return
		if (editorLocation.pageNumber !== pageNumber) {
			// Its button is not here to select, but a multiple selection would still hide it
			if (gridStore.selectionCount > 1) gridStore.clearSelection()
			return
		}
		// Including over a multiple selection, since the link asks for this one button
		if (gridStore.isSelected(urlEditorLocationKey) && gridStore.selectionCount === 1) return
		gridStore.setSelection([editorLocation])
	}, [urlEditorLocationKey, pageNumber, gridStore])

	useGridDropMonitor({ store: gridStore, gridSize, isOccupied, actions })

	const {
		contextMenuOpen,
		setContextMenuOpen,
		contextMenuPosition,
		contextMenuLocation,
		contextMenuItems,
		doButtonContextMenu,
	} = useButtonContextMenu({
		store: gridStore,
		actions,
		setTabResetToken,
	})

	const selectionCount = useSyncExternalStore(
		gridStore.subscribe,
		useCallback(() => gridStore.selectionCount, [gridStore])
	)

	// The editor edits one button. With several selected there is no one button it could mean - the
	// last one opened is not necessarily even in the selection - and showing it beside a highlighted
	// block invites the idea that what you type there lands on all of them.
	const editingButton = editorLocation && selectionCount <= 1 ? editorLocation : null

	// A viewed surface can have a control the grid does not reach; that location is not configurable
	const editingOffGrid = !!editingButton && !!gridSize && !isLocationOnGrid(gridSize, editingButton)

	// The tab exists only while there is a button for it to show, so it goes away for the length of a
	// multiple selection, and would leave the panel blank if it was the tab you were on
	// Only a selection growing does this: a link to an editor replaces the selection instead
	const multipleSelected = selectionCount > 1
	useEffect(() => {
		// Checked as it is now, since a link arriving with it replaces the selection first
		if (multipleSelected && gridStore.selectionCount > 1 && latest.current.urlEditor) {
			goTo(pageNumber, { kind: 'pages' }, 'replace')
		}
	}, [multipleSelected, gridStore, goTo, pageNumber])

	const editorPosition = useMemo<ButtonEditorPosition>(
		() => ({
			tab: editorPanel?.kind === 'edit' ? editorPanel.tab : null,
			stepId: editorPanel?.kind === 'edit' ? editorPanel.stepId : null,
			// These can arrive late (a step selected once it has been added), so they only change the button
			// they were for, and only as it is now
			setPosition: (tab, stepId) => {
				const { editorPanel: current, setEditorPanel } = latest.current
				if (current?.kind === 'edit' && current.controlId === editorControlId) {
					setEditorPanel({ ...current, tab, stepId })
				}
			},
			setStepId: (stepId) => {
				const { editorPanel: current, setEditorPanel } = latest.current
				if (current?.kind !== 'edit' || current.controlId !== editorControlId) return
				if (current.tab !== null && current.tab !== 'actions') return
				setEditorPanel({ ...current, tab: 'actions', stepId })
			},
		}),
		[editorPanel, editorControlId]
	)

	const setPresetsSource = useCallback(
		(source: PresetsSource | null, history: ButtonsHistory) => goTo(pageNumber, { kind: 'presets', source }, history),
		[goTo, pageNumber]
	)

	const setActiveTab = (tab: string) => {
		// The tab bar names its tabs as plain strings
		switch (tab) {
			case 'grid':
				goTo(pageNumber, { kind: 'default' }, 'push')
				break
			case 'edit':
				if (lastEditor) goTo(pageNumber, lastEditor, 'push')
				break
			case 'pages':
			case 'page-variables':
				goTo(pageNumber, { kind: tab }, 'push')
				break
			case 'presets':
				goTo(pageNumber, { kind: 'presets', source: lastPresetsSource }, 'push')
				break
			default:
				break
		}
	}

	const gridView = useMemo<ButtonGridView>(
		() => ({ store: gridStore, actions, onContextMenu: doButtonContextMenu }),
		[gridStore, actions, doButtonContextMenu]
	)

	const handleKeyDownInButtons = useGridKeyboard({
		store: gridStore,
		actions,
		gridSize,
		pageNumber,
		pageCount,
		setPageNumber: flipToPage,
		zoom: zoomController,
	})

	const gridPanel = (
		<MyErrorBoundary>
			<ButtonsGridPanel
				pageNumber={pageNumber}
				changePage={goToPage}
				onKeyDown={handleKeyDownInButtons}
				contextMenuButton={contextMenuOpen ? contextMenuLocation : null}
				onButtonContextMenu={doButtonContextMenu}
				gridZoomController={zoomController}
				gridZoomValue={zoomValue}
				zoomFit={surfaceZoom?.fit ?? null}
				setAvailableWidth={setPanelWidth}
				viewAs={viewAs}
				gridSize={gridSize}
				surfaceView={surfaceView}
			/>
		</MyErrorBoundary>
	)

	return (
		<ButtonGridViewProvider value={gridView}>
			<SplitPanels.Root empty={null} showing={null} className="buttons-page" resize={{ storageKey: 'buttons' }}>
				<GenericConfirmModal ref={confirmModalRef} />
				<ContextMenu
					open={contextMenuOpen}
					onOpenChange={setContextMenuOpen}
					position={contextMenuPosition}
					menuItems={contextMenuItems}
				/>

				{/* On large screens, show the grid in its own column */}
				{isLargeScreen && <SplitPanels.Primary>{gridPanel}</SplitPanels.Primary>}

				<SplitPanels.Secondary>
					<div className="secondary-panel-simple">
						<div className="secondary-panel-inner">
							<TabArea.Root variant="compact" value={panelTab(urlPanel, isLargeScreen)} onValueChange={setActiveTab}>
								<TabArea.List>
									{!isLargeScreen && (
										<TabArea.Tab value="grid">
											<FontAwesomeIcon icon={faThLarge} /> Buttons
										</TabArea.Tab>
									)}
									{editingButton && (
										<TabArea.Tab value="edit">
											<FontAwesomeIcon icon={faCalculator} /> Edit Button {formatLocation(editingButton)}
										</TabArea.Tab>
									)}
									<TabArea.Tab value="pages">
										<FontAwesomeIcon icon={faLayerGroup} /> Pages
									</TabArea.Tab>
									<TabArea.Tab value="page-variables">
										<FontAwesomeIcon icon={faDollarSign} /> Page Variables
									</TabArea.Tab>
									<TabArea.Tab value="presets">
										<FontAwesomeIcon icon={faGift} /> Presets
									</TabArea.Tab>
								</TabArea.List>

								{/* On small screens, show the grid in its own tab */}
								{!isLargeScreen && <TabArea.Panel value="grid">{gridPanel}</TabArea.Panel>}
								<TabArea.Panel value="edit">
									<MyErrorBoundary>
										{editingButton &&
											(editingOffGrid && growGridBounds ? (
												<GridViewGrowPanel displayName={viewingName ?? 'This surface'} neededBounds={growGridBounds} />
											) : (
												<EditButton
													key={`${formatLocation(editingButton)}-${tabResetToken}`}
													location={editingButton}
													onKeyUp={handleKeyDownInButtons}
													position={editorPosition}
												/>
											))}
									</MyErrorBoundary>
								</TabArea.Panel>
								<TabArea.Panel value="pages">
									<MyErrorBoundary>
										<PagesList pageNumber={pageNumber} setPageNumber={goToPage} />
									</MyErrorBoundary>
								</TabArea.Panel>
								<TabArea.Panel value="page-variables">
									<MyErrorBoundary>
										<PageVariablesPanel pageNumber={pageNumber} />
									</MyErrorBoundary>
								</TabArea.Panel>
								<TabArea.Panel value="presets">
									<MyErrorBoundary>
										<ConnectionPresets source={urlPresetsSource ?? null} setSource={setPresetsSource} />
									</MyErrorBoundary>
								</TabArea.Panel>
							</TabArea.Root>
						</div>
					</div>
				</SplitPanels.Secondary>
			</SplitPanels.Root>
		</ButtonGridViewProvider>
	)
})
