import type { TRPCClientError, TRPCLink } from '@trpc/client'
import type { AnyRouter } from '@trpc/server'
import { observable } from '@trpc/server/observable'
import { WEBUI_BUILD_DEV, WEBUI_BUILD_PARAM, WEBUI_OUTDATED_MESSAGE } from '@companion-app/shared/WebuiBuildCheck.js'

const LAST_RELOAD_KEY = 'webuiOutdatedReloadAt'
/** Don't reload again this soon after the last one, in case the server keeps handing out an outdated webui */
const RELOAD_COOLDOWN_MS = 60_000

/** The tRPC `connectionParams`, telling the server which build this webui is */
export function webuiBuildConnectionParams(): Record<string, string> {
	return { [WEBUI_BUILD_PARAM]: import.meta.env.DEV ? WEBUI_BUILD_DEV : __COMPANION_BUILD__ }
}

export function isWebuiOutdatedError(err: TRPCClientError<AnyRouter>): boolean {
	return err.data?.code === 'PRECONDITION_FAILED' && err.message === WEBUI_OUTDATED_MESSAGE
}

/** Whether to reload for an outdated webui, recording the reload in `storage` when it should */
export function shouldReloadOutdatedWebui(storage: Storage, now: number): boolean {
	const lastReloadAt = Number(storage.getItem(LAST_RELOAD_KEY))
	if (lastReloadAt && now - lastReloadAt < RELOAD_COOLDOWN_MS) return false

	storage.setItem(LAST_RELOAD_KEY, String(now))
	return true
}

function reloadOutdatedWebui(): void {
	let reload = true
	try {
		reload = shouldReloadOutdatedWebui(window.sessionStorage, Date.now())
	} catch (_e) {
		// No sessionStorage, so reload without the loop guard
	}

	if (reload) {
		console.warn('Reloading page, the server is running a different version of Companion')
		window.location.reload()
	} else {
		console.error('The server is running a different version of Companion, but reloading did not fix it')
	}
}

/** Reloads the page when the server rejects a call because this webui is for a different version of Companion */
export function webuiOutdatedLink<TRouter extends AnyRouter>(): TRPCLink<TRouter> {
	return () =>
		({ op, next }) =>
			observable((observer) =>
				next(op).subscribe({
					next: (value) => observer.next(value),
					error: (err) => {
						if (isWebuiOutdatedError(err)) reloadOutdatedWebui()
						observer.error(err)
					},
					complete: () => observer.complete(),
				})
			)
}
