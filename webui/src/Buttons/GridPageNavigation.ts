import { useSyncExternalStore } from 'react'
import { isLocationOnGrid } from '@companion-app/shared/ControlId.js'
import type { UserConfigGridSize } from '@companion-app/shared/Model/UserConfigModel.js'
import { safeGetSessionStorage, safeSetSessionStorage } from '~/Helpers/SafeStorage.js'
import { parseButtonsSplat, type ButtonsPanel } from './ButtonsUrl.js'

const SESSION_STORAGE_LAST_BUTTONS_VIEW = 'lastButtonsView'
/** Where only the page was remembered, before the rest of the view was */
const SESSION_STORAGE_LAST_BUTTONS_PAGE = 'lastButtonsPage'

const listeners = new Set<() => void>()

/** The view, when session storage would not keep it, so this tab still follows it */
let unsavedView: string | null = null

/** Remember what the buttons page was showing, so opening /buttons again comes back to it */
export function rememberButtonsView(splat: string): void {
	if (getLastButtonsView() === splat) return
	safeSetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW, splat)
	unsavedView = safeGetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW) === splat ? null : splat
	for (const listener of listeners) listener()
}

/** What follows `/buttons/` when it is opened without anything, which is wherever it was left */
export function getLastButtonsView(): string {
	return (
		unsavedView ||
		safeGetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW) ||
		safeGetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_PAGE) ||
		'1'
	)
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

/** Where a link to "the buttons page" should go: straight to wherever it was left, so the URL never has to be corrected */
export function useLastButtonsPath(): string {
	return `/buttons/${useSyncExternalStore(subscribe, getLastButtonsView)}`
}

/**
 * Which page to show for what the URL says.
 *
 * The URL is the source of truth, but it can name a page that does not exist - a bookmark from
 * before some pages were deleted, or a hand-typed number - so it is resolved to a real page rather
 * than showing an empty grid.
 */
export function resolveViewedPage(rawPageNumber: number | null, pageCount: number): number {
	const highestPage = Math.max(1, pageCount)
	// Nothing in the URL means "carry on where I left off"
	const wanted = rawPageNumber ?? parseButtonsSplat(getLastButtonsView()).pageNumber ?? 1

	return Math.min(Math.max(wanted, 1), highestPage)
}

/**
 * Which panel to show for what the URL says: an empty cell can only be made on a page which exists, and
 * within `createGrid` when given one.
 */
export function resolveViewedPanel(
	panel: ButtonsPanel,
	pageCount: number,
	createGrid: UserConfigGridSize | null
): ButtonsPanel {
	if (panel.kind !== 'create') return panel
	if (panel.location.pageNumber > pageCount) return { kind: 'default' }
	if (createGrid && !isLocationOnGrid(createGrid, panel.location)) return { kind: 'default' }
	return panel
}
