import { on, type EventEmitter } from 'node:events'
import os from 'node:os'
import { setTimeout as setTimeoutPromise } from 'node:timers/promises'
import { captureException, withIsolationScope } from '@sentry/node'
import {
	initTRPC,
	TRPCError,
	type inferRouterInputs,
	type inferRouterOutputs,
	type TRPC_ERROR_CODE_KEY,
} from '@trpc/server'
import type * as trpcWs from '@trpc/server/adapters/ws'
import { nanoid } from 'nanoid'
import proxyaddr from 'proxy-addr'
import type { ExportFull, ExportPageModel } from '@companion-app/shared/Model/Export/Latest.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { WEBUI_BUILD_DEV, WEBUI_BUILD_PARAM, WEBUI_OUTDATED_MESSAGE } from '@companion-app/shared/WebuiBuildCheck.js'
import LogController from '../Log/Controller.js'
import type { Registry } from '../Registry.js'
import { UserError, type UserErrorKind } from '../Resources/UserError.js'
import { isPackaged } from '../Resources/Util.js'

export interface TrpcContext {
	clientId: string
	clientIp: string | undefined

	/**
	 * Whether this client is connecting from the same machine as Companion.
	 * Lazily evaluated and cached for the lifetime of the context.
	 * Note: This is not guaranteed to be 100% accurate at all times.
	 */
	isLocalClient: () => boolean

	/** Whether the client is a webui built for a different version of Companion, whose calls are rejected */
	webuiOutdated: boolean

	pendingImport?: {
		object: ExportFull | ExportPageModel
		timeout: null
	}
}
/**
 * Parse the `trustedProxies` config string (comma or semicolon separated) into the list form used
 * by both express ("trust proxy") and proxy-addr.
 */
export function parseTrustedProxies(trustedProxies: string | undefined): string[] {
	return (trustedProxies ?? '')
		.split(/[,;]/)
		.map((v) => v.trim())
		.filter((v) => !!v)
}

/**
 * Build a predicate for "is this peer address one of the configured trusted proxies", using the same
 * proxy-addr matching (and config) that express's "trust proxy" uses. When no trusted proxies are
 * configured the predicate is always false, so nothing is treated as a proxy.
 */
export function makeIsTrustedProxyAddress(
	trustedProxies: string | undefined
): (address: string | undefined) => boolean {
	const parts = parseTrustedProxies(trustedProxies)
	if (parts.length === 0) return () => false

	const trust = proxyaddr.compile(parts)
	return (address) => {
		if (!address) return false
		try {
			return trust(address, 0)
		} catch (_e) {
			return false
		}
	}
}

/**
 * Build the websocket context creator.
 *
 * Unlike http requests, a websocket upgrade does not pass through express, so express's "trust proxy"
 * setting does not apply to it. To determine the real client ip behind a reverse proxy we have to
 * resolve X-Forwarded-For ourselves, using the same proxy-addr module (and trust config) that express
 * uses. When no trusted proxies are configured, X-Forwarded-For is ignored and the socket address is
 * used (so it can't be spoofed by untrusted clients).
 */
export function createTrpcWsContextFactory(trustedProxies: string | undefined, expectedWebuiBuild: string | null) {
	const trustedParts = parseTrustedProxies(trustedProxies)
	const trust = trustedParts.length > 0 ? proxyaddr.compile(trustedParts) : undefined
	const logger = LogController.createLogger('UI/TRPC')

	return ({ req, res: _res, info }: trpcWs.CreateWSSContextFnOptions): TrpcContext => {
		const clientId = nanoid()
		const clientIp = trust ? proxyaddr(req, trust) : req.socket.remoteAddress

		const webuiBuild = info.connectionParams?.[WEBUI_BUILD_PARAM] ?? null
		const webuiOutdated = isWebuiOutdated(expectedWebuiBuild, webuiBuild)
		if (webuiOutdated) {
			logger.warn(
				`Rejecting calls from ${clientIp ?? ''} - ${clientId}, its webui build ${webuiBuild ?? '(unknown)'} does not match`
			)
		}

		return {
			clientId,
			clientIp,
			isLocalClient: makeIsLocalClient(clientIp),
			webuiOutdated,
		}
	}
}

/**
 * Whether a client's webui build is for a different version of Companion.
 * @param expectedWebuiBuild The build to accept, or null to accept any (when running from source)
 * @param webuiBuild The build the client sent, or null if it sent none (a webui from before the check)
 */
export function isWebuiOutdated(expectedWebuiBuild: string | null, webuiBuild: string | null): boolean {
	if (expectedWebuiBuild === null || webuiBuild === WEBUI_BUILD_DEV) return false
	return webuiBuild !== expectedWebuiBuild
}

/**
 * Build a lazily-cached predicate for whether `clientIp` is on the same machine as Companion.
 * Returns true for loopback addresses and for any address belonging to one of this machine's own
 * network interfaces (so opening the UI on the host's LAN address still counts as local).
 */
function makeIsLocalClient(clientIp: string | undefined): () => boolean {
	let cached: boolean | undefined
	return () => {
		if (cached === undefined) cached = computeIsLocalClient(clientIp)
		return cached
	}
}
export function computeIsLocalClient(clientIp: string | undefined): boolean {
	if (!clientIp) return false

	try {
		const normalize = (ip: string) => ip.replace(/^::ffff:/, '').replace(/%.*$/, '')
		const normalized = normalize(clientIp)
		if (normalized === '127.0.0.1' || normalized === '::1') return true

		const interfaces = os.networkInterfaces()
		for (const addresses of Object.values(interfaces)) {
			if (!addresses) continue
			for (const addr of addresses) {
				if (normalize(addr.address) === normalized) return true
			}
		}
		return false
	} catch {
		// If we fail to get the network interfaces for some reason, assume it's not local.
		return false
	}
}

/**
 * Add `userError` to what the client receives for an error, as it can't check for a UserError itself
 */
export function formatTrpcError<TShape extends { data: object }>(
	shape: TShape,
	error: TRPCError
): TShape & { data: { userError: boolean } } {
	return {
		...shape,
		data: {
			...shape.data,
			userError: error.cause instanceof UserError,
		},
	}
}

/**
 * Initialization of tRPC backend
 * Should be done only once per backend!
 */
const t = initTRPC.context<TrpcContext>().create({
	errorFormatter: ({ shape, error }) => formatTrpcError(shape, error),
})

// Ahead of the others, so the rejected calls of an outdated webui don't reach sentry
const webuiOutdatedMiddleware = t.middleware(async ({ ctx, next }) => {
	if (ctx.webuiOutdated) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: WEBUI_OUTDATED_MESSAGE })
	return next()
})

const loggerMiddleware = t.middleware(async ({ ctx, next, path, type }) => {
	const start = Date.now()

	const result = await next()

	const end = Date.now()

	// TODO - putting this outside results in a 'before initialization' loop
	const trpcCallLogger = LogController.createLogger('TRPC/Call')

	// Log the request at varying levels depending on whether companion is packaged or not
	const logLine = `${ctx.clientIp ?? ''} - ${ctx.clientId ?? '-'} "${path}/${type}" ${result.ok ? 200 : result.error.code} in ${end - start}ms`
	if (isPackaged()) {
		trpcCallLogger.silly(logLine)
	} else {
		trpcCallLogger.debug(logLine)
	}

	return result
})

/** Input which didn't match a procedure's schema, which is a bug in (or an old version of) the ui */
class InvalidInputError extends Error {}

const tidyZodMiddleware = t.middleware(async ({ next, path, type }) => {
	const result = await next()

	if (!result.ok && result.error instanceof TRPCError && result.error.code === 'BAD_REQUEST') {
		throw new InvalidInputError(`Invalid or malformed input provided for "${path}/${type}"`, {
			cause: result.error.cause,
		})
	}

	return result
})

function userErrorKindToTrpcCode(kind: UserErrorKind): TRPC_ERROR_CODE_KEY {
	switch (kind) {
		case 'bad_request':
			return 'BAD_REQUEST'
		case 'unprocessable':
			return 'UNPROCESSABLE_CONTENT'
		case 'forbidden':
			return 'FORBIDDEN'
		case 'not_found':
			return 'NOT_FOUND'
		case 'conflict':
			return 'CONFLICT'
		case 'precondition_failed':
			return 'PRECONDITION_FAILED'
		case 'unavailable':
			return 'SERVICE_UNAVAILABLE'
		default:
			assertNever(kind)
			return 'INTERNAL_SERVER_ERROR'
	}
}

/**
 * tRPC reports anything thrown by a procedure as an INTERNAL_SERVER_ERROR. Give a UserError its own code, so the client
 * can tell it apart from a bug
 */
/**
 * Give a UserError its own code and message for the client.
 * The middleware does this for procedures; a subscription's generator must throw this itself, as it runs after them
 */
export function userErrorToTrpcError(e: UserError): TRPCError {
	return new TRPCError({ code: userErrorKindToTrpcCode(e.kind), message: e.message, cause: e })
}

const userErrorMiddleware = t.middleware(async ({ next }) => {
	const result = await next()

	if (!result.ok && result.error.cause instanceof UserError) {
		throw userErrorToTrpcError(result.error.cause)
	}

	return result
})

/**
 * Report failed procedures to Sentry, except for UserErrors which are an expected part of using Companion.
 * Replaces the trpcMiddleware from @sentry/node, which reports every failure
 */
const sentryMiddleware = t.middleware(async ({ next, path, type, getRawInput }) => {
	return withIsolationScope(async (scope) => {
		const trpcContext = {
			procedure_path: path,
			procedure_type: type,
			input: await getRawInput().catch(() => undefined),
		}
		// For any report made while the procedure runs, not only the one below
		scope.setContext('trpc', trpcContext)

		const result = await next()

		if (!result.ok && !(result.error.cause instanceof UserError)) {
			captureException(result.error, {
				mechanism: { handled: false, type: 'auto.rpc.trpc.middleware' },
				captureContext: {
					contexts: { trpc: trpcContext },
					// These are all thrown from the same place, so would otherwise be grouped as one issue
					fingerprint: result.error.cause instanceof InvalidInputError ? ['trpc-invalid-input', path] : undefined,
				},
			})
		}

		return result
	})
})

/**
 * Export reusable router and procedure helpers
 * that can be used throughout the router
 */
export const router = t.router

export const createCallerFactory = t.createCallerFactory

export const publicProcedure = t.procedure
	.use(webuiOutdatedMiddleware)
	.use(sentryMiddleware)
	.use(loggerMiddleware)
	// Outside of tidyZodMiddleware, which would otherwise mistake a 'bad_request' UserError for invalid input
	.use(userErrorMiddleware)
	.use(tidyZodMiddleware)
// export const protectedProcedure = t.procedure

/**
 * Create the root TRPC router
 * @param registry
 * @returns
 */
export function createTrpcRouter(registry: Registry) {
	return router({
		appInfo: registry.ui.update.createTrpcRouter(),

		bonjour: registry.services.bonjourDiscovery.createTrpcRouter(),
		restApiKeys: registry.services.restApi.createTrpcRouter(),
		satellites: registry.services.satelliteApi.createTrpcRouter(),

		actionRecorder: registry.instance.actionRecorder.createTrpcRouter(),
		surfaces: registry.surfaces.createTrpcRouter(),

		controls: registry.controls.createTrpcRouter(),

		variables: registry.variables.createTrpcRouter(),
		customVariables: registry.variables.custom.createTrpcRouter(),
		pages: registry.page.createTrpcRouter(),
		importExport: registry.importExport.createTrpcRouter(),
		logs: LogController.createTrpcRouter(),

		userConfig: registry.userconfig.createTrpcRouter(),
		instances: registry.instance.createTrpcRouter(),
		cloud: registry.cloud.createTrpcRouter(),
		link: registry.link.createTrpcRouter(),
		usageStatistics: registry.usageStatistics.createTrpcRouter(),

		preview: registry.preview.createTrpcRouter(),
		imageLibrary: registry.graphics.imageLibrary.createTrpcRouter(),
		renderStalls: registry.renderStalls.createTrpcRouter(),
	})
}

// Export type router type signature,
// NOT the router itself.
export type AppRouter = ReturnType<typeof createTrpcRouter>

type TEventMap<TEmitter extends EventEmitter> = TEmitter extends EventEmitter<infer E> ? E : never

export function toIterable<TEmitter extends EventEmitter, TKey extends string & keyof TEventMap<TEmitter>>(
	ee: TEmitter,
	key: TKey,
	signal: AbortSignal | undefined
): NodeJS.AsyncIterator<TEventMap<TEmitter>[TKey]> {
	return on(ee, key, { signal }) as NodeJS.AsyncIterator<TEventMap<TEmitter>[TKey]>
}

/**
 * Pass on the values of an iterator at most once every `intervalMs`, dropping all but the latest of those which
 * arrive in between. A value after a quiet interval is passed on straight away.
 */
export async function* throttleIterator<T>(
	source: AsyncIterator<T>,
	intervalMs: number
): AsyncGenerator<T, void, undefined> {
	try {
		let pending = source.next()
		while (true) {
			const first = await pending
			if (first.done) return
			pending = source.next()

			let latest: IteratorYieldResult<T> | null = first
			while (latest) {
				yield latest.value
				latest = null

				const intervalUp = setTimeoutPromise(intervalMs, null)
				while (true) {
					const next = await Promise.race([pending, intervalUp])
					if (next === null) break
					if (next.done) {
						if (latest) yield latest.value
						return
					}
					latest = next
					pending = source.next()
				}
			}
		}
	} finally {
		await source.return?.()
	}
}

/**
 * A single event source to merge, as an emitter+key with an optional predicate on the event args.
 */
export interface EventTriggerSource {
	ee: EventEmitter<any>
	key: string
	/** Only forward the event as a trigger when this returns true. If omitted, every event triggers. */
	filter?: (...args: any[]) => boolean
}

/**
 * Merge several EventEmitter event streams into a single async iterator that yields once whenever any
 * source fires (optionally filtered). Useful for subscriptions that must react to multiple unrelated
 * events without duplicating the wiring. The listeners are removed automatically when `signal` aborts.
 *
 * Triggers which arrive while the consumer is busy are collapsed into one, so a burst of events causes a single
 * recompute rather than a queue of them. The iterator ends when `signal` aborts.
 */
export function mergeEventTriggers(signal: AbortSignal, sources: EventTriggerSource[]): AsyncGenerator<[]> {
	let pending = false
	let wake: (() => void) | null = null
	const notify = () => {
		const resolve = wake
		wake = null
		resolve?.()
	}

	for (const { ee, key, filter } of sources) {
		const listener = (...args: any[]) => {
			if (filter && !filter(...args)) return
			pending = true
			notify()
		}
		ee.on(key, listener)
		signal.addEventListener('abort', () => ee.off(key, listener), { once: true })
	}
	signal.addEventListener('abort', notify, { once: true })

	return (async function* () {
		while (!signal.aborted) {
			if (!pending) {
				await new Promise<void>((resolve) => {
					wake = resolve
				})
				if (signal.aborted) return
			}
			pending = false
			yield []
		}
	})()
}

export type RouterInput = inferRouterInputs<AppRouter>
export type RouterOutput = inferRouterOutputs<AppRouter>
