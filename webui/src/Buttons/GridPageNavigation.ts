import { useSyncExternalStore } from 'react'
import { safeGetSessionStorage, safeSetSessionStorage } from '~/Helpers/SafeStorage.js'
import { parseButtonsSplat } from './ButtonsUrl.js'

const SESSION_STORAGE_LAST_BUTTONS_VIEW = 'lastButtonsView'

const listeners = new Set<() => void>()

/** Remember what the buttons page was showing, so opening /buttons again comes back to it */
export function rememberButtonsView(splat: string): void {
	if (safeGetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW) === splat) return
	safeSetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW, splat)
	for (const listener of listeners) listener()
}

/** What follows `/buttons/` when it is opened without anything, which is wherever it was left */
export function getLastButtonsView(): string {
	return safeGetSessionStorage(SESSION_STORAGE_LAST_BUTTONS_VIEW) || '1'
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
