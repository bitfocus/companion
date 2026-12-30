import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { observable, runInAction } from 'mobx'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreateBankControlId, formatLocation, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { ButtonGridView } from '../ButtonGridViewContext.js'

/**
 * What follows /buttons/ in the URL. Navigating changes it, as the router would, so the page sees the
 * results of its own corrections.
 */
let currentSplat: string | null = '2'
const urlListeners = new Set<() => void>()
function setUrl(splat: string | null) {
	currentSplat = splat
	for (const listener of urlListeners) listener()
}
const navigateMock = vi.fn((options: { to: string; params: { _splat: string }; replace?: boolean }) =>
	setUrl(options.params._splat)
)

/** Whether the last navigation left history behind for Back to return to */
function lastNavigationPushed(): boolean {
	return !navigateMock.mock.lastCall?.[0].replace
}

vi.mock('@tanstack/react-router', async (importOriginal) => {
	const original = await importOriginal<Record<string, unknown>>()
	const { useSyncExternalStore } = await import('react')
	return {
		...original,
		useParams: ({ select }: { select: (params: { _splat?: string }) => unknown }) => {
			const splat = useSyncExternalStore(
				(listener) => {
					urlListeners.add(listener)
					return () => urlListeners.delete(listener)
				},
				() => currentSplat
			)
			return select(splat === null ? {} : { _splat: splat })
		},
		useNavigate: () => navigateMock,
	}
})

/** Whether the layout has room for the grid and a panel side by side */
let isLargeScreen = true

vi.mock('@dnd-kit/react', () => ({
	DragOverlay: () => null,
	useDragDropMonitor: () => undefined,
	useDragOperation: () => ({ source: null }),
	useDraggable: () => ({ ref: () => undefined, isDragSource: false }),
	useDroppable: () => ({ ref: () => undefined, isDropTarget: false }),
}))

vi.mock('~/Resources/TRPC.js', async (importOriginal) => {
	const original = await importOriginal<Record<string, unknown>>()
	return { ...original, useMutationExt: () => ({ mutateAsync: async () => undefined }) }
})

/**
 * The grid, the editor and the other tabs are covered by their own tests. Standing in for them keeps
 * this about what the page itself decides: which page is being looked at, and which tab answers it.
 */
let panelProps: any = null
let view: ButtonGridView = null as any

vi.mock('../ButtonGridPanel.js', async () => {
	const { useButtonGridView } = await import('../ButtonGridViewContext.js')
	return {
		ButtonsGridPanel: (props: any) => {
			panelProps = props
			view = useButtonGridView()
			return <div data-testid="grid-panel" />
		},
	}
})

let editButtonProps: any = null
/** How many times the editor has been built, which a changed key resets */
let editButtonMounts = 0

vi.mock('../EditButton/EditButton.js', async () => {
	const { useEffect } = await import('react')
	return {
		EditButton: (props: any) => {
			editButtonProps = props
			useEffect(() => {
				editButtonMounts++
			}, [])
			return <div data-testid="edit-button" />
		},
	}
})

vi.mock('../Pages.js', () => ({ PagesList: () => <div data-testid="pages-list" /> }))
vi.mock('../PageVariablesPanel.js', () => ({ PageVariablesPanel: () => null }))
let presetsProps: any = null
vi.mock('../Presets/Presets.js', () => ({
	ConnectionPresets: (props: any) => {
		presetsProps = props
		return null
	},
}))

const { ButtonsPage } = await import('../index.js')
const { RootAppStoreContext } = await import('~/Stores/RootAppStore.js')
const { at } = await import('./gridViewTestHelpers.js')

const GRID_SIZE = { minRow: 0, maxRow: 3, minColumn: 0, maxColumn: 7 }

/** The id of the button a test starts with at a location */
function idAt(location: ControlLocation): BankControlId {
	return CreateBankControlId(`${location.pageNumber}-${location.row}-${location.column}`)
}

/** Which button is where, which a test can change as the server would */
let controls = observable.map<string, BankControlId>()

/** Put buttons in (or take them out of) cells, all in one update as the server sends them */
function placeControls(...changes: Array<[ControlLocation, BankControlId | null]>) {
	act(() => {
		runInAction(() => {
			for (const [location, controlId] of changes) {
				if (controlId) controls.set(formatLocation(location), controlId)
				else controls.delete(formatLocation(location))
			}
		})
	})
}

function placeControl(location: ControlLocation, controlId: BankControlId | null) {
	placeControls([location, controlId])
}

function setup(overrides: { pageCount?: number } = {}) {
	const pageCount = overrides.pageCount ?? 3

	// Only the first row holds buttons, so there is somewhere empty to move one to
	controls = observable.map<string, BankControlId>()
	for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
		for (let column = 0; column <= GRID_SIZE.maxColumn; column++) {
			placeControl(at(1, column, pageNumber), idAt(at(1, column, pageNumber)))
		}
	}

	// Deep partial of the root store - the page only reaches for these
	const rootStore: any = {
		userConfig: { properties: { gridSize: GRID_SIZE } },
		// No surfaces, so the page is showing the grid itself rather than viewing as one
		surfaces: { store: new Map() },
		pages: {
			pageCount,
			data: Array.from({ length: pageCount }, (_, index) => ({ name: `Page ${index + 1}` })),
			get: (pageNumber: number) => ({ name: `Page ${pageNumber}` }),
			getControlIdAtLocation: (location: ControlLocation) => controls.get(formatLocation(location)),
			getLocationOfControlId: (controlId: BankControlId) => {
				for (const [key, id] of controls) {
					if (id !== controlId) continue
					const [pageNumber, row, column] = key.split('/').map(Number)
					return { pageNumber, row, column }
				}
				return undefined
			},
		},
	}

	const queryClient = new QueryClient()
	return render(
		<QueryClientProvider client={queryClient}>
			<RootAppStoreContext.Provider value={rootStore}>
				<ButtonsPage />
			</RootAppStoreContext.Provider>
		</QueryClientProvider>
	)
}

const tab = (name: RegExp) => screen.queryByRole('tab', { name })

afterEach(() => {
	vi.useRealTimers()
})

beforeEach(() => {
	currentSplat = '2'
	isLargeScreen = true
	navigateMock.mockClear()
	panelProps = null
	presetsProps = null
	editButtonProps = null
	editButtonMounts = 0
	window.sessionStorage.clear()

	// The layout reads the breakpoints from the stylesheet, which jsdom never loads
	for (const [name, value] of Object.entries({
		sm: '576px',
		md: '768px',
		lg: '992px',
		xl: '1200px',
		'2xl': '1400px',
	})) {
		document.documentElement.style.setProperty(`--breakpoint-${name}`, value)
	}

	// The zoom control remembers its level, and this environment provides no local storage
	const stored = new Map<string, string>()
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
		removeItem: (key: string) => stored.delete(key),
	})

	vi.stubGlobal('matchMedia', (query: string) => ({
		matches: isLargeScreen,
		media: query,
		addEventListener: () => undefined,
		removeEventListener: () => undefined,
	}))
})

describe('which page is being looked at', () => {
	it('shows the page the URL names', () => {
		setup()

		expect(panelProps.pageNumber).toBe(2)
		expect(navigateMock).not.toHaveBeenCalled()
	})

	it('corrects a URL naming a page that does not exist, rather than showing an empty grid', () => {
		currentSplat = '99'

		setup()

		expect(panelProps.pageNumber).toBe(3)
		expect(navigateMock).toHaveBeenCalledWith({ to: '/buttons/$', params: { _splat: '3' }, replace: true })
	})

	it('carries on where it was left when the URL names no page', () => {
		window.sessionStorage.setItem('lastButtonsView', '3/pages')
		currentSplat = 'nonsense'

		setup()

		expect(panelProps.pageNumber).toBe(3)
		expect(currentSplat).toBe('3')
	})

	it('shows what it last showed until the router has settled on a URL, without touching it', () => {
		window.sessionStorage.setItem('lastButtonsView', '3/pages')
		currentSplat = null

		setup()

		expect(panelProps.pageNumber).toBe(3)
		expect(tab(/Pages/)).toHaveAttribute('aria-selected', 'true')
		expect(navigateMock).not.toHaveBeenCalled()
		expect(window.sessionStorage.getItem('lastButtonsView')).toBe('3/pages')
	})

	it('remembers what it shows, so coming back lands there', () => {
		setup()

		act(() => {
			panelProps.changePage(3)
		})

		expect(currentSplat).toBe('3')
		expect(window.sessionStorage.getItem('lastButtonsView')).toBe('3')
	})

	it('keeps the editor open on another page, to use while looking around', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		act(() => {
			panelProps.changePage(3)
		})

		expect(panelProps.pageNumber).toBe(3)
		expect(currentSplat).toBe('3/edit/2-1-1')
		expect(editButtonProps.location).toEqual(at(1, 1, 2))
	})
})

describe('where the grid goes', () => {
	it('gets a column of its own when there is room for one', () => {
		setup()

		expect(screen.getByTestId('grid-panel')).toBeInTheDocument()
		expect(tab(/Buttons/)).toBeNull()
	})

	it('becomes a tab when there is not', () => {
		isLargeScreen = false

		setup()

		expect(tab(/Buttons/)).toBeInTheDocument()
	})

	it('leaves the grid tab behind when the window grows, since the grid is now beside it', () => {
		isLargeScreen = false
		setup()
		expect(tab(/Buttons/)).toHaveAttribute('aria-selected', 'true')

		isLargeScreen = true
		act(() => {
			window.dispatchEvent(new Event('resize'))
		})

		expect(tab(/Pages/)).toBeInTheDocument()
	})
})

describe('the panel beside the grid', () => {
	it('offers nothing to edit until something is selected', () => {
		setup()

		expect(tab(/Edit Button/)).toBeNull()
		expect(screen.queryByTestId('edit-button')).toBeNull()
	})

	it('edits the button that was opened, by its id, naming it on the tab', () => {
		setup()

		act(() => view.actions.openEditor(at(1, 1, 2)))

		expect(currentSplat).toBe('2/edit/2-1-1')
		expect(tab(/Edit Button 2\/1\/1/)).toHaveAttribute('aria-selected', 'true')
		expect(editButtonProps.location).toEqual(at(1, 1, 2))
	})

	it('opens an empty cell by its location, there being no button to name', () => {
		setup()

		act(() => view.actions.openEditor(at(2, 1, 2)))

		expect(currentSplat).toBe('2/create/2/2/1')
		expect(editButtonProps.location).toEqual(at(2, 1, 2))
	})

	it('goes on to edit the button made in an empty cell', () => {
		setup()
		act(() => view.actions.openEditor(at(2, 1, 2)))

		placeControl(at(2, 1, 2), CreateBankControlId('made'))

		expect(currentSplat).toBe('2/edit/made')
		expect(editButtonProps.location).toEqual(at(2, 1, 2))
	})

	it('opens another button on the same tab and step', () => {
		currentSplat = '2/edit/2-1-1/actions/1'
		setup()

		act(() => view.actions.openEditor(at(1, 2, 2)))

		expect(currentSplat).toBe('2/edit/2-1-2/actions/1')
	})

	it('moves the editor to the tab and step it is told to, keeping its place in the URL', () => {
		currentSplat = '2/edit/2-1-1'
		setup()

		act(() => {
			editButtonProps.position.setPosition('actions', '1')
		})

		expect(currentSplat).toBe('2/edit/2-1-1/actions/1')
		expect(editButtonProps.position).toMatchObject({ tab: 'actions', stepId: '1' })
	})

	it('ignores a step chosen late for a button no longer being edited', () => {
		currentSplat = '2/edit/2-1-1/actions'
		setup()
		const { setStepId } = editButtonProps.position

		act(() => view.actions.openEditor(at(1, 2, 2)))
		act(() => {
			// As adding a step does, once the new step has arrived
			setStepId('2')
		})

		expect(currentSplat).toBe('2/edit/2-1-2/actions')
	})

	it('ignores a step chosen late once another tab is shown', () => {
		currentSplat = '2/edit/2-1-1/actions'
		setup()
		const { setStepId } = editButtonProps.position

		act(() => {
			editButtonProps.position.setPosition('style', null)
		})
		act(() => {
			setStepId('2')
		})

		expect(currentSplat).toBe('2/edit/2-1-1/style')
	})

	it('selects the button a link names, in place of several selected', () => {
		setup()
		act(() => view.store.setSelection([at(1, 1, 2), at(1, 2, 2)]))

		act(() => setUrl('2/edit/2-1-3'))

		expect(currentSplat).toBe('2/edit/2-1-3')
		expect(view.store.selectedLocations).toEqual([at(1, 3, 2)])
		expect(editButtonProps.location).toEqual(at(1, 3, 2))
	})

	it('shows nothing to make for an empty cell on a page which does not exist', () => {
		currentSplat = '99/create/99/0/0'
		setup()

		expect(currentSplat).toBe('3')
		expect(screen.queryByTestId('edit-button')).toBeNull()
	})

	it('shows nothing to make for an empty cell off the grid', () => {
		currentSplat = '2/create/2/99/99'
		setup()

		expect(currentSplat).toBe('2')
		expect(screen.queryByTestId('edit-button')).toBeNull()
	})

	it('follows a link to a button on another page over several selected', () => {
		setup()
		act(() => view.store.setSelection([at(1, 1, 2), at(1, 2, 2)]))

		act(() => setUrl('3/edit/3-1-3'))

		expect(currentSplat).toBe('3/edit/3-1-3')
		expect(view.store.selectedLocations).toEqual([at(1, 3, 3)])
		expect(editButtonProps.location).toEqual(at(1, 3, 3))
	})

	it('comes back to the editor of a button on another page over several selected', () => {
		currentSplat = '3/edit/2-1-1'
		setup()
		act(() => tab(/Presets/)?.click())
		act(() => view.store.setSelection([at(1, 1, 3), at(1, 2, 3)]))

		// As Back does
		act(() => setUrl('3/edit/2-1-1'))

		expect(currentSplat).toBe('3/edit/2-1-1')
		expect(editButtonProps.location).toEqual(at(1, 1, 2))
		expect(screen.queryByTestId('edit-button')).toBeInTheDocument()
	})

	it('follows a link to a button on another page, selecting it as a click would', () => {
		setup()

		act(() => setUrl('3/edit/3-1-3/feedbacks'))

		expect(panelProps.pageNumber).toBe(3)
		expect(editButtonProps.location).toEqual(at(1, 3, 3))
		expect(editButtonProps.position.tab).toBe('feedbacks')
		expect(view.store.selectedLocations).toEqual([at(1, 3, 3)])
	})

	it('shows the page for a link to a button which has since gone', () => {
		vi.useFakeTimers()
		currentSplat = '2/edit/gone'

		setup()
		act(() => {
			// Long enough to be sure it isn't part way through being moved
			vi.runOnlyPendingTimers()
		})

		expect(currentSplat).toBe('2')
		expect(screen.queryByTestId('edit-button')).toBeNull()
	})

	it('stays on the cell of a button deleted while it was being edited', () => {
		vi.useFakeTimers()
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		placeControl(at(1, 1, 2), null)
		act(() => {
			// Long enough to be sure it isn't part way through being moved
			vi.runOnlyPendingTimers()
		})

		expect(currentSplat).toBe('2/create/2/1/1')
		expect(editButtonProps.location).toEqual(at(1, 1, 2))
	})

	it('keeps editing a button moved by another client, which empties its cell before filling the new one', () => {
		vi.useFakeTimers()
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		placeControl(at(1, 1, 2), null)
		// Still shown where it was, rather than taken away for a moment
		expect(editButtonProps.location).toEqual(at(1, 1, 2))

		placeControl(at(3, 3, 2), idAt(at(1, 1, 2)))
		act(() => {
			// Long enough to be sure it isn't part way through being moved
			vi.runOnlyPendingTimers()
		})

		expect(currentSplat).toBe('2/edit/2-1-1')
		expect(editButtonProps.location).toEqual(at(3, 3, 2))
	})

	it('keeps the editor as a tab to come back to while another panel is shown', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		act(() => tab(/Presets/)?.click())
		expect(currentSplat).toBe('2/presets')
		expect(tab(/Edit Button 2\/1\/1/)).toBeInTheDocument()

		act(() => tab(/Edit Button/)?.click())
		expect(currentSplat).toBe('2/edit/2-1-1')
	})

	it('shows the presets of the source the URL names, and comes back to it', () => {
		currentSplat = '2/presets/connection/conn1'
		setup()

		expect(presetsProps.source).toEqual({ kind: 'connection', connectionId: 'conn1' })

		act(() => tab(/Pages/)?.click())
		act(() => tab(/Presets/)?.click())

		expect(currentSplat).toBe('2/presets/connection/conn1')
	})

	it('puts the source of the presets chosen in the URL', () => {
		currentSplat = '2/presets'
		setup()

		act(() => {
			presetsProps.setSource({ kind: 'installation', peerId: 'peer1' }, 'push')
		})

		expect(currentSplat).toBe('2/presets/link/peer1')
	})

	it('takes the editor away while several buttons are selected', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		act(() => view.store.setSelection([at(1, 1, 2), at(1, 2, 2)]))

		// Editing one button beside a highlighted block reads as editing all of them
		expect(tab(/Edit Button/)).toBeNull()
		expect(screen.queryByTestId('edit-button')).toBeNull()
		expect(tab(/Pages/)).toHaveAttribute('aria-selected', 'true')
	})

	it('gives the same button back once the selection is down to one again', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))
		act(() => view.store.setSelection([at(1, 1, 2), at(1, 2, 2)]))

		act(() => view.store.clearSelection())

		// Passing through a selection on the way should not cost you the button you were editing
		expect(tab(/Edit Button 2\/1\/1/)).toBeInTheDocument()
		expect(editButtonProps.location).toEqual(at(1, 1, 2))
	})

	it('leaves the grid tab alone on a narrow screen, where the panel would replace the grid', () => {
		isLargeScreen = false
		setup()

		act(() => view.store.setSelection([at(1, 1, 2), at(1, 2, 2)]))

		// Switching the panel mid-gesture is exactly what a narrow screen cannot afford
		expect(tab(/Buttons/)).toHaveAttribute('aria-selected', 'true')
	})
})

describe('what Back returns to', () => {
	it('comes back from opening another button', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		expect(currentSplat).toBe('2/edit/2-1-1')
		expect(lastNavigationPushed()).toBe(true)
	})

	it('adds nothing for opening the button already open', () => {
		currentSplat = '2/edit/2-1-1'
		setup()
		navigateMock.mockClear()

		act(() => view.actions.openEditor(at(1, 1, 2)))

		expect(navigateMock).not.toHaveBeenCalled()
	})

	it('comes back from another panel', () => {
		setup()

		act(() => tab(/Presets/)?.click())

		expect(currentSplat).toBe('2/presets')
		expect(lastNavigationPushed()).toBe(true)
	})

	it('comes back from the presets of a source', () => {
		currentSplat = '2/presets'
		setup()

		act(() => {
			presetsProps.setSource({ kind: 'connection', connectionId: 'conn1' }, 'push')
		})

		expect(currentSplat).toBe('2/presets/connection/conn1')
		expect(lastNavigationPushed()).toBe(true)
	})

	it('comes back from another page chosen in the grid', () => {
		setup()

		act(() => {
			panelProps.changePage(3)
		})

		expect(currentSplat).toBe('3')
		expect(lastNavigationPushed()).toBe(true)
	})

	it('keeps no history of the pages flipped through by key', () => {
		setup()
		act(() => view.store.setSelection([at(1, 1, 2)]))

		act(() => {
			panelProps.onKeyDown({ key: 'PageUp', target: document.body, preventDefault: () => undefined })
		})

		expect(currentSplat).toBe('3')
		expect(lastNavigationPushed()).toBe(false)
	})

	it("keeps no history of the editor's tab", () => {
		currentSplat = '2/edit/2-1-1/style'
		setup()

		act(() => {
			editButtonProps.position.setPosition('actions', null)
		})

		expect(currentSplat).toBe('2/edit/2-1-1/actions')
		expect(lastNavigationPushed()).toBe(false)
	})
})

describe('what the tools are told about the grid', () => {
	it('answers which cells hold a button from the pages store', () => {
		setup()

		expect(view.actions.isOccupied(at(1, 1, 2))).toBe(true)
		expect(view.actions.isOccupied(at(2, 1, 2))).toBe(false)
	})

	it('rebuilds the editor once the button under it has been moved out', () => {
		setup()
		act(() => {
			view.actions.openEditor(at(1, 1, 2))
		})
		expect(editButtonMounts).toBe(1)

		act(() => {
			view.actions.transfer(
				'move',
				[{ fromLocation: at(1, 1, 2), toLocation: at(2, 2, 2) }],
				() => undefined,
				() => undefined
			)
		})

		// Editing a button that has just been moved away would be editing nothing
		expect(editButtonMounts).toBe(2)
	})

	it('moves the editor along with the button it was showing', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		act(() => {
			view.actions.transfer(
				'move',
				[{ fromLocation: at(1, 1, 2), toLocation: at(2, 2, 2) }],
				() => undefined,
				() => undefined
			)
		})
		// The server moves it
		placeControls([at(1, 1, 2), null], [at(2, 2, 2), idAt(at(1, 1, 2))])

		// Left behind, it would show the empty cell while the selection sits on the button
		expect(currentSplat).toBe('2/edit/2-1-1')
		expect(editButtonProps.location).toEqual(at(2, 2, 2))
		expect(tab(/Edit Button 2\/2\/2/)).toBeInTheDocument()
	})

	it('moves the editor to the copy, where the selection goes', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 1, 2)))

		act(() => {
			view.actions.transfer(
				'copy',
				[{ fromLocation: at(1, 1, 2), toLocation: at(2, 2, 2) }],
				() => undefined,
				() => undefined
			)
		})
		// The server makes the copy
		placeControl(at(2, 2, 2), CreateBankControlId('copy'))

		// Left on the original, edits would land on a button that is no longer highlighted
		expect(currentSplat).toBe('2/edit/copy')
		expect(editButtonProps.location).toEqual(at(2, 2, 2))
		expect(tab(/Edit Button 2\/2\/2/)).toBeInTheDocument()
	})

	it('leaves the editor where it is when the button it shows was not carried', () => {
		setup()
		act(() => view.actions.openEditor(at(1, 3, 2)))

		act(() => {
			view.actions.transfer(
				'copy',
				[{ fromLocation: at(1, 1, 2), toLocation: at(2, 2, 2) }],
				() => undefined,
				() => undefined
			)
		})

		expect(currentSplat).toBe('2/edit/2-1-3')
		expect(editButtonProps.location).toEqual(at(1, 3, 2))
	})
})

describe('the grid panel', () => {
	it('is given the same key handler as the editor, so a key means the same in both', () => {
		setup()
		act(() => {
			view.actions.openEditor(at(1, 1, 2))
		})

		expect(typeof panelProps.onKeyDown).toBe('function')
		expect(panelProps.onKeyDown).toBe(editButtonProps.onKeyUp)
	})

	it('is told which button has a menu open on it, and only while it is', () => {
		setup()

		expect(panelProps.contextMenuButton).toBeNull()

		act(() => {
			view.onContextMenu(at(1, 1, 2), 10, 20)
		})

		expect(panelProps.contextMenuButton).toEqual(at(1, 1, 2))
	})
})
