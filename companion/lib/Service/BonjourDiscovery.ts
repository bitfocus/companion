import EventEmitter from 'node:events'
import { isIPv4, isIPv6 } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { Bonjour, type Browser, type DiscoveredService } from '@julusian/bonjour-service'
import z from 'zod'
import type {
	BonjourQuery,
	BonjourQuerySource,
	ClientBonjourEvent,
	ClientBonjourService,
} from '@companion-app/shared/Model/Common.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { InstanceController } from '../Instance/Controller.js'
import type { LinkController } from '../Link/Controller.js'
import { DISABLE_MDNS } from '../Resources/Constants.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { ServiceBase } from './Base.js'

/**
 * Class providing Bonjour discovery for modules.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 3.1.0
 * @copyright 2023 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ServiceBonjourDiscovery extends ServiceBase {
	readonly #instanceController: InstanceController
	readonly #linkController: LinkController

	readonly #serviceEvents = new EventEmitter<{ [id: string]: [ClientBonjourEvent] }>()

	/**
	 * Active browsers running
	 */
	#browsers = new Map<string, BonjourBrowserSession>()

	#server: Bonjour | undefined

	constructor(userconfig: DataUserConfig, instanceController: InstanceController, linkController: LinkController) {
		super(userconfig, 'Service/BonjourDiscovery', null, null)

		this.#instanceController = instanceController
		this.#linkController = linkController
		// The Link id a Link session leaves out changes when it is regenerated
		linkController.on('self', () => {
			for (const session of this.#browsers.values()) {
				if (session.source.type !== 'link-transport') continue
				const queries = this.#getQueries(session.source)
				session.queries.forEach((query, i) => (query.filter.excludeTxt = queries?.[i]?.excludeTxt))
			}
		})

		this.init()
	}

	/**
	 * Start the service if it is not already running
	 */
	protected listen(): void {
		if (DISABLE_MDNS) return

		if (this.#server === undefined) {
			try {
				this.#server = new Bonjour({}, (err: unknown) => this.logger.warn(`mDNS error: ${stringifyError(err)}`))

				this.logger.info('Listening for Bonjour messages')
			} catch (e) {
				this.logger.error(`Could not launch: ${stringifyError(e)}`)
			}
		}
	}

	/**
	 * Close the socket before deleting it
	 * @access protected
	 */
	protected close(): void {
		if (this.#server) {
			this.#server.destroy()
			this.#server = undefined
		}
	}

	createTrpcRouter() {
		const self = this
		return router({
			watchQuery: publicProcedure
				.input(
					z.discriminatedUnion('type', [
						z.object({ type: z.literal('connection'), connectionId: z.string(), queryId: z.string() }),
						z.object({ type: z.literal('link-transport'), transportType: z.string(), fieldId: z.string() }),
					]) satisfies z.ZodType<BonjourQuerySource>
				)
				.subscription(async function* (opts) {
					let session: BonjourBrowserSession | undefined
					try {
						// Join the session
						session = self.#joinOrCreateSession(opts.input)

						// Start the changes listener
						const changes = toIterable(self.#serviceEvents, session.id, opts.signal)

						// Send the initial data
						for (const query of session.queries) {
							for (const svc of query.browser.services) {
								const uiSvc = self.#convertService(session.id, svc, query.filter, query.queryIndex)
								if (uiSvc) yield { type: 'up', service: uiSvc } satisfies ClientBonjourEvent
							}
						}

						// Stream any changes
						for await (const [data] of changes) {
							yield data
						}
					} finally {
						// Make sure we clean up the session when there are no more listeners
						if (session) self.#leaveSession(session.id)
					}
				}),
		})
	}

	/**
	 * Handle a service appearing or being updated (up/txt-update/srv-update).
	 * The UI keys services by fqdn, so re-emitting `up` updates an existing entry.
	 */
	#handleServiceUpOrUpdate(
		id: string,
		svc: DiscoveredService,
		filter: BonjourBrowserFilter,
		queryIndex: number,
		oldSvc?: DiscoveredService
	): void {
		const uiSvc = this.#convertService(id, svc, filter, queryIndex)
		const oldUiSvc = oldSvc ? this.#convertService(id, oldSvc, filter, queryIndex) : null

		// Skip emitting if nothing the client cares about changed, or the service matched the filter neither
		// before nor after (both null).
		// Not fast-deep-equal, which calls a txt key named valueOf
		if (oldSvc && isDeepStrictEqual(oldUiSvc, uiSvc)) return

		if (uiSvc) {
			this.#serviceEvents.emit(id, { type: 'up', service: uiSvc })
		} else if (oldUiSvc) {
			// It previously matched the filter and now doesn't, so remove it. A service that never
			// matched is ignored, so we don't emit a phantom `down` for an fqdn the client never saw.
			this.#serviceEvents.emit(id, { type: 'down', fqdn: svc.fqdn })
		}
	}

	#convertService(
		id: string,
		svc: DiscoveredService,
		filter: BonjourBrowserFilter,
		queryIndex: number
	): ClientBonjourService | null {
		// Future: whether to include ipv4, ipv6 should be configurable, but this is fine for now
		let addresses = svc.addresses
		switch (filter.addressFamily) {
			case 'ipv4+6':
				// No need to filter, include both ipv4 and ipv6
				break
			case 'ipv6':
				addresses = addresses.filter(isIPv6)
				break
			case 'ipv4':
			case undefined: // Default
				addresses = addresses.filter(isIPv4)
				break
			default:
				assertNever(filter.addressFamily)
				break
		}

		if (addresses.length === 0) {
			this.logger.debug(
				`Ignoring ${svc.fqdn}: no ${filter.addressFamily ?? 'ipv4'} address ` +
					`(advertised addresses: ${JSON.stringify(svc.addresses)})`
			)
			return null
		}
		if (filter.excludeTxt && Object.entries(filter.excludeTxt).every(([key, value]) => svc.txt?.[key] === value)) {
			this.logger.silly(`Ignoring ${svc.fqdn}: its txt record matches the exclusion`)
			return null
		}
		if (filter.port && svc.port !== filter.port) {
			this.logger.debug(`Ignoring ${svc.fqdn}: port ${svc.port} does not match filter port ${filter.port}`)
			return null
		}
		return {
			subId: id,
			fqdn: svc.fqdn,
			name: svc.name,
			hostname: svc.host,
			type: filter.type,
			protocol: filter.protocol,
			queryIndex,
			port: svc.port,
			addresses: addresses,
			txt: normaliseTxt(svc.txt),
		}
	}

	/**
	 * Client is starting or joining a session
	 */
	#joinOrCreateSession(source: BonjourQuerySource): BonjourBrowserSession {
		if (!this.#server) throw new Error('Bonjour not running')

		const id =
			source.type === 'connection'
				? `${source.connectionId}::${source.queryId}`
				: `link:${source.transportType}::${source.fieldId}`
		const existingSession = this.#browsers.get(id)
		if (existingSession) {
			// If the session already exists, just return it
			this.logger.info(`Client joined ${id}`)
			return existingSession
		}

		const bonjourQueries = this.#getQueries(source)
		if (!bonjourQueries) throw new Error('Missing bonjour query')

		const filters: BonjourBrowserFilter[] = []
		for (const query of bonjourQueries) {
			const filter: BonjourBrowserFilter = {
				type: query.type,
				protocol: query.protocol,
				port: query.port,
				txt: query.txt,
				addressFamily: 'addressFamily' in query ? query.addressFamily : undefined,
				excludeTxt: 'excludeTxt' in query ? query.excludeTxt : undefined,
			}
			if (typeof filter.type !== 'string' || !filter.type) throw new Error('Invalid type for bonjour query')
			if (typeof filter.protocol !== 'string' || !filter.protocol) throw new Error('Invalid protocol for bonjour query')

			filters.push(filter)
		}

		const session: BonjourBrowserSession = {
			id,
			source,
			queries: [],
		}
		for (const [queryIndex, filter] of filters.entries()) {
			// Create new browser
			this.logger.info(`Starting discovery of: ${JSON.stringify(filter)}`)
			const browser = this.#server.find(filter)
			session.queries.push({
				browser,
				filter,
				queryIndex,
			})

			// Setup event handlers
			browser.on('up', (svc) => {
				this.#handleServiceUpOrUpdate(id, svc, filter, queryIndex)
			})
			browser.on('down', (svc) => {
				this.#serviceEvents.emit(id, { type: 'down', fqdn: svc.fqdn })
			})
			browser.on('txt-update', (svc, oldSvc) => {
				this.#handleServiceUpOrUpdate(id, svc, filter, queryIndex, oldSvc)
			})
			browser.on('srv-update', (svc, oldSvc) => {
				this.#handleServiceUpOrUpdate(id, svc, filter, queryIndex, oldSvc)
			})
		}

		// Report to client
		this.logger.info(`Client started ${id}`)
		this.#browsers.set(id, session)

		return session
	}

	#getQueries(source: BonjourQuerySource): readonly BonjourQuery[] | null {
		switch (source.type) {
			case 'connection': {
				const queries = this.#instanceController.getManifestForConnection(source.connectionId)?.bonjourQueries?.[
					source.queryId
				]
				if (!queries) return null
				return Array.isArray(queries) ? queries : [queries]
			}
			case 'link-transport':
				return this.#linkController.getBonjourQueries(source.transportType, source.fieldId)
			default:
				assertNever(source)
				return null
		}
	}

	/**
	 * Client is leaving a session
	 */
	#leaveSession(subId: string): void {
		this.logger.info(`Client left ${subId}`)

		// Cleanup after a timeout, as restarting the same query immediately causes it to fail
		setTimeout(() => {
			const session = this.#browsers.get(subId)
			if (session && this.#serviceEvents.listenerCount(subId) === 0) {
				this.#browsers.delete(subId)

				for (const query of session.queries) {
					this.logger.info(`Stopping discovery of: ${JSON.stringify(query.filter)}`)

					query.browser.stop()
				}
			}
		}, 500)
	}
}

interface BonjourBrowserSession {
	readonly id: string
	readonly source: BonjourQuerySource
	queries: Array<{
		browser: Browser
		filter: BonjourBrowserFilter
		/** Its position in the queries, where the first is preferred */
		queryIndex: number
	}>
}

interface BonjourBrowserFilter {
	type: string
	protocol: 'tcp' | 'udp'
	port: number | undefined
	txt: Record<string, string> | undefined
	addressFamily: 'ipv4' | 'ipv6' | 'ipv4+6' | undefined
	excludeTxt: Record<string, string> | undefined
}

/** The txt record, with a key without a value (decoded as undefined) as '' */
function normaliseTxt(txt: Record<string, string | undefined> | undefined): Record<string, string> {
	const result: Record<string, string> = {}
	for (const [key, value] of Object.entries(txt ?? {})) {
		result[key] = value ?? ''
	}
	return result
}
