import { EventEmitter } from 'node:events'
import os from 'node:os'
import isEqual from 'fast-deep-equal'
import { nanoid } from 'nanoid'
import z from 'zod'
import type { BonjourQuery, ControlLocation } from '@companion-app/shared/Model/Common.js'
import {
	formatLinkIdFingerprint,
	type ClientLinkTransportType,
	type LinkButtonStatus,
	type LinkPeerInfo,
	type LinkPeerUsage,
	type LinkPermission,
	type LinkRemotePagesResult,
	type LinkSelfInfo,
} from '@companion-app/shared/Model/Link.js'
import { JsonObjectSchema } from '@companion-app/shared/Model/Options.js'
import { ButtonGraphicsDecorationType } from '@companion-app/shared/Model/StyleModel.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { IControlStore } from '../Controls/IControlStore.js'
import type { DataDatabase } from '../Data/Database.js'
import type { DataStoreKeyedSchemaTableView } from '../Data/Tables/KeyedSchemaTableView.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { GraphicsController } from '../Graphics/Controller.js'
import type { ImageResult } from '../Graphics/ImageResult.js'
import LogController from '../Log/Controller.js'
import type { IPageStore } from '../Page/Store.js'
import { zodLocation } from '../Preview/Graphics.js'
import type { AppInfo } from '../Registry.js'
import { UserError } from '../Resources/UserError.js'
import { mergeEventTriggers, publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { LinkButtonClient } from './ButtonClient.js'
import { LinkButtonServer } from './ButtonServer.js'
import { LinkIdentity } from './Identity.js'
import { describeLinkPages, LinkPagesClient } from './Pages.js'
import { LinkPeerRegistry, StoredPeerSchema } from './PeerRegistry.js'
import { LinkPinger } from './Pinger.js'
import {
	decodeLinkAnnouncement,
	encodeLinkAnnouncement,
	LINK_ANNOUNCE_INTERVAL_MS,
	LINK_ANNOUNCE_MISSED_LIMIT,
	LINK_NAME_MAX_LENGTH,
} from './Protocol/Announcement.js'
import { decodeLinkMessage, encodeLinkMessage } from './Protocol/v1/Schemas.js'
import { LINK_PROTOCOL_VERSIONS } from './Protocol/Versions.js'
import type { LinkRemoteImageStore } from './RemoteImageStore.js'
import { LinkTransportManager } from './TransportManager.js'
import { DIRECT_MDNS_LINK_ID_TXT } from './Transports/Direct/Constants.js'
import type { LinkMessageOrigin, SomeLinkBuiltinTransport, SomeLinkTransportDefinition } from './Transports/Types.js'

const LinkTableSchemas = {
	/** Empty until one is generated */
	identity: z.string().default(''),
}

/** The parts of Companion that Link uses, to show buttons of peers and serve buttons to them */
export interface LinkDependencies {
	readonly pageStore: IPageStore
	readonly controls: IControlStore
	readonly graphics: GraphicsController
	/** Where the images of the remote buttons shown are kept, for drawing them */
	readonly remoteImages: LinkRemoteImageStore
}

interface LinkControllerEvents {
	self: [info: LinkSelfInfo]
	peers: [peers: LinkPeerInfo[]]
	transportStates: []
}

/** The size a remote button is previewed at, to choose it by */
const REMOTE_PREVIEW_SIZE = { width: 72, height: 72 }

/**
 * Companion Link: linking Companion installations together, so that one can show and press the buttons of
 * another. See Transports/README.md for an overview of how the pieces fit together.
 */
export class LinkController extends EventEmitter<LinkControllerEvents> {
	readonly #logger = LogController.createLogger('Link/Controller')

	readonly #appInfo: AppInfo
	readonly #userconfig: DataUserConfig
	readonly #pageStore: IPageStore
	readonly #table: DataStoreKeyedSchemaTableView<typeof LinkTableSchemas>

	readonly #transports: LinkTransportManager
	readonly #peers: LinkPeerRegistry
	readonly #pinger: LinkPinger
	readonly #pagesClient: LinkPagesClient
	readonly #remoteImages: LinkRemoteImageStore
	readonly #buttonServer: LinkButtonServer
	/** Used by link buttons to subscribe to remote buttons */
	readonly buttonClient: LinkButtonClient

	#started = false
	#identity: LinkIdentity
	#selfId: string
	/** Chosen each time Companion starts, so that another installation with our Link id can be told apart */
	readonly #instanceId = nanoid()
	/** When another installation was last seen with our Link id, eg one cloned from this one */
	#sharesLinkIdSeenAt: number | null = null
	#announceTimer: NodeJS.Timeout | null = null
	/** The id regeneration in progress, which the next one waits for, so that they don't interleave */
	#regenerating: Promise<void> = Promise.resolve()

	readonly #transportDefinitions: readonly SomeLinkTransportDefinition[]
	readonly #builtinTransports: readonly SomeLinkBuiltinTransport[]

	constructor(
		appInfo: AppInfo,
		db: DataDatabase,
		userconfig: DataUserConfig,
		deps: LinkDependencies,
		transportDefinitions: readonly SomeLinkTransportDefinition[],
		builtinTransports: readonly SomeLinkBuiltinTransport[]
	) {
		super()
		this.setMaxListeners(0)

		this.#appInfo = appInfo
		this.#userconfig = userconfig
		this.#pageStore = deps.pageStore
		this.#table = db.getKeyedSchemaTableView('link', LinkTableSchemas)
		this.#transportDefinitions = transportDefinitions
		this.#builtinTransports = builtinTransports

		this.#identity = this.#loadIdentity()
		this.#selfId = this.#identity.id

		this.#transports = new LinkTransportManager(
			db,
			[...transportDefinitions, ...builtinTransports.map((builtin) => builtin.definition)],
			() => this.#identity,
			() => this.#getSelfInfo().name
		)
		this.#peers = new LinkPeerRegistry(this.#selfId, db.getSchemaTableView('link_peers', StoredPeerSchema))
		this.#pinger = new LinkPinger(
			this.#peers,
			(peerId, transportId, nonce) =>
				this.#transports.sendTo(transportId, peerId, encodeLinkMessage('ping', { nonce })),
			() => performance.now()
		)
		this.#pagesClient = new LinkPagesClient(this.#peers, (transportId, peerId, payload) =>
			this.#transports.sendTo(transportId, peerId, payload)
		)
		this.#remoteImages = deps.remoteImages
		this.buttonClient = new LinkButtonClient(
			() => this.#selfId,
			this.#peers,
			(transportId, peerId, payload) => this.#transports.sendTo(transportId, peerId, payload),
			(size, decoration) => deps.graphics.getContentSize(size, decoration),
			deps.remoteImages
		)
		this.#buttonServer = new LinkButtonServer(
			{
				getCachedRenderOrGeneratePlaceholder: (location) =>
					deps.graphics.getCachedRenderOrGeneratePlaceholder(location),
				getControlIdAt: (location) => deps.pageStore.getControlIdAt(location),
				pressControl: (controlId, pressed, surfaceId) =>
					deps.controls.pressControl(controlId, pressed, { surfaceId, pressEvents: null }),
				rotateControl: (controlId, delta, surfaceId) => deps.controls.rotateControl(controlId, delta, surfaceId),
				abortControl: (controlId, unlatch, hops) =>
					deps.controls.getControl(controlId)?.abortDelayedActions(unlatch, null, hops),
				// Served as its content alone, for the subscriber to decorate
				acquireDisplayedLocation: (location, contentSize) =>
					deps.graphics.displayedLocations.acquire(location, { ...contentSize, contentOnly: true }),
				getUndecoratedRender: (render) => deps.graphics.getUndecoratedRender(render),
				getSourceChain: (location) => this.#getSourceChain(location),
				getClockOffset: (peerId) => this.#peers.getClockOffset(peerId),
				// Images only go to leaseholders, which are only allowed peers, and are dropped when that changes (see revoke)
				send: (transportId, peerId, payload) => this.#transports.sendTo(transportId, peerId, payload),
			},
			() => this.#selfId
		)

		// Link buttons are subscribed to at the sizes they are shown at: when those change, and when a button is placed
		// somewhere (it is created before it is placed, so can't tell itself)
		deps.graphics.displayedLocations.on('changed', (location) => {
			const controlId = deps.pageStore.getControlIdAt(location)
			if (controlId) this.buttonClient.setDisplayedSizes(controlId, deps.graphics.displayedLocations.getSizes(location))
		})
		deps.pageStore.on('controlLocationChanged', (controlId, location) => {
			this.buttonClient.setDisplayedSizes(
				controlId,
				location ? deps.graphics.displayedLocations.getSizes(location) : []
			)
		})

		this.#transports.events.on('announcement', (transportId, peerId, payload) =>
			this.#handleAnnouncement(transportId, peerId, payload)
		)
		this.#transports.events.on('message', (transportId, payload, origin) =>
			this.#handleMessage(transportId, payload, origin)
		)
		this.#peers.on('sharedByUsChanged', (peerId, permissions) => {
			// Not to a peer we can't talk to: it is told once it announces a version in common (see peerReachable)
			if (this.#peers.isCompatible(peerId)) {
				for (const transportId of this.#peers.getReachableTransports(peerId, null))
					this.#sendAccess(peerId, transportId)
			}
			// Stop serving anything it is no longer allowed straight away, rather than when its lease runs out
			if (!permissions.buttons) this.#buttonServer.revoke(peerId)
		})
		this.#transports.events.on('transportConnected', (transportId) => this.#announce(transportId))
		this.#transports.events.on('states', () => this.emit('transportStates'))
		this.#transports.events.on('transportDisconnected', (transportId) =>
			this.#peers.handleTransportDisconnected(transportId)
		)
		this.#peers.on('changed', () => this.emit('peers', this.#peers.getPeers()))
		this.#peers.on('latencyChanged', () => this.emit('peers', this.#peers.getPeers()))
		this.#peers.on('peerReachable', (peerId, transportId) => {
			this.#sendAccess(peerId, transportId)
			this.#pinger.ping(peerId, transportId)
		})

		for (const builtin of builtinTransports) this.#applyBuiltin(builtin)

		this.#userconfig.on('keyChanged', ({ key }) => {
			if (key === 'installName') {
				this.emit('self', this.#getSelfInfo())
				this.#announce(null)
			}
			// The content of a remote button, which is the size it is drawn at, changes with the decoration around it
			if (key === 'buttons_decoration') this.buttonClient.refreshDisplayedSizes()
			for (const builtin of builtinTransports) {
				if (builtin.userConfigKeys.includes(key)) this.#applyBuiltin(builtin)
			}
		})
	}

	/** Configure a built-in transport from the user config */
	#applyBuiltin(builtin: SomeLinkBuiltinTransport): void {
		this.#transports
			.setBuiltin(builtin.id, builtin.definition.type, builtin.definition.name, builtin.getConfig(this.#userconfig))
			.catch((e) => this.#logger.error(`Failed to configure ${builtin.definition.name}: ${stringifyError(e)}`))
	}

	/** Start linking. Called once the rest of Companion is ready to serve buttons */
	start(): void {
		this.#started = true

		this.#peers.start()
		this.buttonClient.start()
		this.#transports.start()

		this.#announceTimer = setInterval(() => {
			// No longer seen, eg it was given a new Link id
			if (
				this.#sharesLinkIdSeenAt !== null &&
				performance.now() - this.#sharesLinkIdSeenAt > LINK_ANNOUNCE_INTERVAL_MS * LINK_ANNOUNCE_MISSED_LIMIT
			) {
				this.#sharesLinkIdSeenAt = null
				this.emit('self', this.#getSelfInfo())
			}
			this.#announce(null)
			this.#pinger.pingAll()
			// Again, in case it was lost, or arrived before our announcement and so was dropped
			for (const peer of this.#peers.getPeers()) {
				if (!peer.compatible) continue
				for (const route of peer.routes) this.#sendAccess(peer.id, route.transportId)
			}
			this.#buttonServer.expireLeases(performance.now())
		}, LINK_ANNOUNCE_INTERVAL_MS)
	}

	/** Say goodbye to peers and stop all transports */
	async stop(): Promise<void> {
		// So that an id regeneration still in progress doesn't start the transports again
		this.#started = false
		if (this.#announceTimer) clearInterval(this.#announceTimer)
		this.#announceTimer = null
		this.#pinger.clear()
		this.#pagesClient.clear()

		this.buttonClient.stop()
		this.#peers.stop()
		this.#buttonServer.clear()

		await this.#transports.stopAll()
		// An id regeneration in progress saves the new identity, which must happen before the database is closed
		await this.#regenerating.catch(() => {})
	}

	onButtonDrawn(location: ControlLocation, render: ImageResult): void {
		this.#buttonServer.onButtonDrawn(location, render)
	}

	#getSelfInfo(): LinkSelfInfo {
		const installName = String(this.#userconfig.getKey('installName') || '').trim()
		return {
			id: this.#selfId,
			fingerprint: formatLinkIdFingerprint(this.#selfId),
			// Longer would be rejected by the other installations
			name: (installName || os.hostname()).slice(0, LINK_NAME_MAX_LENGTH),
			protocolVersions: [...LINK_PROTOCOL_VERSIONS],
			sharesLinkId: this.#sharesLinkIdSeenAt !== null,
		}
	}

	/**
	 * Make our announcement known
	 * @param transportId - the transport to announce on, or null for all of them
	 */
	#announce(transportId: string | null): void {
		const self = this.#getSelfInfo()

		const payload = encodeLinkAnnouncement({
			name: self.name,
			companionVersion: this.#appInfo.appVersion,
			protocolVersions: self.protocolVersions,
			instanceId: this.#instanceId,
			announceIntervalMs: LINK_ANNOUNCE_INTERVAL_MS,
		})

		if (transportId) {
			this.#transports.announceOn(transportId, payload)
		} else {
			this.#transports.announceAll(payload)
		}
	}

	#getSourceChain(location: ControlLocation): string[] {
		const controlId = this.#pageStore.getControlIdAt(location)
		return (controlId && this.buttonClient.getState(controlId)?.sourceChain) || []
	}

	/** Tell a peer what it may use of this installation, over a transport it is reachable on */
	#sendAccess(peerId: string, transportId: string): void {
		const permissions = this.#peers.getSharedByUs(peerId)
		this.#transports.sendTo(transportId, peerId, encodeLinkMessage('access', { permissions }))
	}

	#handleAnnouncement(transportId: string, peerId: string, raw: string | null): void {
		if (raw === null) {
			this.#peers.handleGoodbye(transportId, peerId)
			return
		}

		const decoded = decodeLinkAnnouncement(raw)
		if (decoded.ok && peerId === this.#selfId) {
			// Another installation with our Link id, eg one cloned from this one
			if (decoded.announcement.instanceId === this.#instanceId) return
			const wasSeen = this.#sharesLinkIdSeenAt !== null
			// By the monotonic clock, as when it was seen is only compared, never shown
			this.#sharesLinkIdSeenAt = performance.now()
			if (!wasSeen) {
				this.#logger.warn(`Another installation has the same Link id as this one, eg one cloned from this one`)
				this.emit('self', this.#getSelfInfo())
			}
		} else if (decoded.ok) {
			this.#peers.handleAnnouncement(transportId, peerId, decoded.announcement, performance.now())
		} else {
			this.#logger.debug(`Ignoring invalid announcement from ${peerId}: ${decoded.error}`)
		}
	}

	#handleMessage(transportId: string, raw: string, origin: LinkMessageOrigin): void {
		// Who sent it is decided by the transport, not the message
		const senderId = origin.peerId

		// A message is in the major version negotiated with its sender, so it can only be read once the sender has
		// announced itself. There is only version 1 so far
		if (!this.#peers.isCompatible(senderId)) {
			this.#logger.debug(`Ignoring a message from ${senderId}, as it has no protocol version in common with us`)
			return
		}

		const decoded = decodeLinkMessage(raw)
		if (!decoded.ok) {
			this.#logger.debug(`Ignoring invalid message from ${senderId}: ${decoded.error}`)
			return
		}

		const message = decoded.message
		switch (message.type) {
			case 'access':
				this.#peers.handleAccess(senderId, message.payload.permissions)
				if (!message.payload.permissions.buttons) this.#pagesClient.handleDenied(senderId)
				break
			case 'ping':
				// Answered over the transport it came on, so that the round trip is measured over it
				this.#transports.sendTo(
					transportId,
					senderId,
					encodeLinkMessage('pong', { nonce: message.payload.nonce, time: Date.now() })
				)
				break
			case 'pong':
				this.#pinger.handlePong(senderId, transportId, message.payload.nonce, message.payload.time, Date.now())
				break
			case 'subscribe':
				if (this.#isAllowed(senderId, 'buttons', message.type)) {
					this.#buttonServer.handleSubscribe(senderId, transportId, message.payload, performance.now())
				} else {
					this.#buttonServer.refuseSubscribe(senderId, transportId, message.payload, 'denied')
				}
				break
			case 'unsubscribe':
				this.#buttonServer.handleUnsubscribe(senderId, message.payload)
				break
			case 'button.press':
				if (this.#isAllowed(senderId, 'buttons', message.type)) {
					this.#buttonServer.handlePress(senderId, message.payload, Date.now())
				}
				break
			case 'button.rotate':
				if (this.#isAllowed(senderId, 'buttons', message.type)) {
					this.#buttonServer.handleRotate(senderId, message.payload, Date.now())
				}
				break
			case 'button.abort':
				if (this.#isAllowed(senderId, 'buttons', message.type)) {
					this.#buttonServer.handleAbort(senderId, message.payload, Date.now())
				}
				break
			case 'pages.request':
				if (this.#isAllowed(senderId, 'buttons', message.type)) {
					this.#transports.sendTo(
						transportId,
						senderId,
						encodeLinkMessage(
							'pages',
							describeLinkPages(this.#pageStore, this.#userconfig.getKey('gridSize'), message.payload.id)
						)
					)
				} else {
					// So that it says why, rather than waiting for an answer
					this.#sendAccess(senderId, transportId)
				}
				break
			case 'pages':
				this.#pagesClient.handlePages(senderId, message.payload)
				break
			case 'subscribe.refused':
				this.buttonClient.handleRefused(senderId, message.payload)
				break
			case 'button.update':
				// Only accepted for a button we are subscribed to with its sender
				this.buttonClient.handleUpdate(senderId, message.payload)
				break
			default:
				assertNever(message)
				break
		}
	}

	/** Whether the installation a message came from may use something, as chosen by the user */
	#isAllowed(peerId: string, permission: LinkPermission, type: string): boolean {
		if (this.#peers.getSharedByUs(peerId)[permission]) return true
		this.#logger.debug(`Ignoring ${type} from ${peerId}, it is not allowed ${permission}`)
		return false
	}

	/** The identity of this installation, generated the first time */
	#loadIdentity(): LinkIdentity {
		const stored = LinkIdentity.fromStored(this.#table.get('identity'))
		if (stored) return stored

		const identity = LinkIdentity.generate()
		this.#table.set('identity', identity.toStored())
		return identity
	}

	async #regenerateId(): Promise<void> {
		const regeneration = this.#regenerating.catch(() => {}).then(async () => this.#doRegenerateId())
		this.#regenerating = regeneration
		return regeneration
	}

	async #doRegenerateId(): Promise<void> {
		// Say goodbye as the old id. Peers expire the subscriptions held for it, and we subscribe again under the
		// new id once they are rediscovered
		await this.#transports.stopAll()

		this.#identity = LinkIdentity.generate()
		this.#table.set('identity', this.#identity.toStored())
		this.#selfId = this.#identity.id
		this.#sharesLinkIdSeenAt = null
		this.#peers.setSelfId(this.#selfId)
		this.#buttonServer.clear()

		if (this.#started) this.#transports.start()

		this.emit('self', this.#getSelfInfo())
	}

	/** What needs the user's attention: the entries transports report as such, eg pairing requests, and shared Link ids */
	#getAttention(): string[] {
		const attention = Object.values(this.#transports.getStates()).flatMap((state) =>
			state.sections
				.filter((section) => section.attention)
				.flatMap((section) => section.entries.map((entry) => `${section.title}: ${entry.title}`))
		)
		if (this.#sharesLinkIdSeenAt !== null) attention.push('This installation: Link id shared with another')
		for (const peer of this.#peers.getPeers()) {
			if (peer.sharesLinkId) attention.push(`${peer.name}: Link id shared with another`)
		}
		return attention
	}

	/** The services a `bonjour-device` field of a transport type discovers, or null if it isn't one */
	getBonjourQueries(transportType: string, fieldId: string): BonjourQuery[] | null {
		const query = this.#transports.definitions.get(transportType)?.bonjourQueries?.[fieldId]
		// Not this installation's own announcement
		return query ? [{ ...query, excludeTxt: { ...query.excludeTxt, [DIRECT_MDNS_LINK_ID_TXT]: this.#selfId } }] : null
	}

	/** Whether a transport is working, eg the one accepting direct connections is listening */
	isTransportConnected(transportId: string): boolean {
		return this.#transports.getStates()[transportId]?.status === 'connected'
	}

	/** The Link id of this installation */
	get id(): string {
		return this.#selfId
	}

	createTrpcRouter() {
		const self = this
		const selfEmitter: EventEmitter<LinkControllerEvents> = this
		return router({
			transportTypes: publicProcedure.query((): ClientLinkTransportType[] => [
				...self.#transportDefinitions.map((def) => ({
					type: def.type,
					name: def.name,
					description: def.description,
					configFields: def.configFields,
					builtin: false,
				})),
				...self.#builtinTransports.map(({ definition }) => ({
					type: definition.type,
					name: definition.name,
					description: definition.description,
					configFields: definition.configFields,
					builtin: true,
				})),
			]),

			watchSelf: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEmitter, 'self', signal)
				yield self.#getSelfInfo()
				for await (const [info] of changes) yield info
			}),

			watchPeers: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEmitter, 'peers', signal)
				yield self.#peers.getPeers()
				for await (const [peers] of changes) yield peers
			}),

			watchTransports: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(self.#transports.events, 'configs', signal)
				yield { type: 'init', items: self.#transports.getConfigs() } as const
				for await (const [update] of changes) yield update
			}),

			/** What needs the user's attention (eg pairing requests), for the navigation to show a count of */
			watchAttention: publicProcedure.subscription(async function* ({ signal }) {
				if (!signal) throw new Error('No signal in watchAttention subscription')
				const changes = mergeEventTriggers(signal, [
					{ ee: self.#transports.events, key: 'states' },
					{ ee: selfEmitter, key: 'self' },
					{ ee: selfEmitter, key: 'peers' },
				])
				let last = self.#getAttention()
				yield last
				for await (const _change of changes) {
					const attention = self.#getAttention()
					if (isEqual(attention, last)) continue
					last = attention
					yield attention
				}
			}),

			watchTransportStates: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(self.#transports.events, 'states', signal)
				yield { type: 'init', items: self.#transports.getStates() } as const
				for await (const [update] of changes) yield update
			}),

			addTransport: publicProcedure
				.input(z.object({ type: z.string(), label: z.string().trim().min(1).max(100), config: JsonObjectSchema }))
				.mutation(({ input }) => this.#transports.add(input.type, input.label, input.config)),

			updateTransport: publicProcedure
				.input(z.object({ id: z.string(), label: z.string().trim().min(1).max(100), config: JsonObjectSchema }))
				.mutation(async ({ input }) => this.#transports.update(input.id, input.label, input.config)),

			setTransportEnabled: publicProcedure
				.input(z.object({ id: z.string(), enabled: z.boolean() }))
				.mutation(async ({ input }) => this.#transports.setEnabled(input.id, input.enabled)),

			transportSectionAction: publicProcedure
				.input(
					z.object({
						transportId: z.string(),
						entryId: z.string(),
						actionId: z.string(),
						input: z.string().max(1000).nullable(),
					})
				)
				.mutation(async ({ input }) => {
					const error = await this.#transports.handleSectionAction(
						input.transportId,
						input.entryId,
						input.actionId,
						input.input
					)
					if (error) throw new UserError('bad_request', error)
				}),

			removeTransport: publicProcedure
				.input(z.object({ id: z.string() }))
				.mutation(async ({ input }) => this.#transports.remove(input.id)),

			peerUsage: publicProcedure.input(z.object({ peerId: z.string() })).query(({ input }): LinkPeerUsage => ({
				buttons: {
					oursUsedThere: this.#buttonServer.countSubscribedBy(input.peerId),
					theirsUsedHere: this.buttonClient.countSubscribedTo(input.peerId),
				},
			})),

			forgetPeer: publicProcedure
				.input(z.object({ peerId: z.string() }))
				.mutation(({ input }) => this.#peers.forget(input.peerId)),

			/** The pages of buttons of another installation, to choose a remote button from */
			remotePages: publicProcedure
				.input(z.object({ peerId: z.string() }))
				.query(async ({ input }): Promise<LinkRemotePagesResult> => self.#pagesClient.request(input.peerId)),

			/**
			 * The content of a button of another installation, as a preview to choose it by. Subscribed to as a remote
			 * button is, for as long as it is watched
			 */
			watchRemoteButton: publicProcedure
				.input(z.object({ peerId: z.string(), location: zodLocation }))
				.subscription(async function* ({ signal, input }) {
					const previewId = `preview:${nanoid()}`
					const changes = new EventEmitter<{ changed: [] }>()
					const iterator = toIterable(changes, 'changed', signal)

					self.buttonClient.setTarget(previewId, { peerId: input.peerId, location: input.location }, () =>
						changes.emit('changed')
					)
					// Drawn without decoration, as only its content is shown
					self.buttonClient.setDecoration(previewId, ButtonGraphicsDecorationType.None)
					self.buttonClient.setDisplayedSizes(previewId, [REMOTE_PREVIEW_SIZE])
					try {
						const current = async (): Promise<{ status: LinkButtonStatus; dataUrl: string | null }> => {
							const state = self.buttonClient.getState(previewId)
							const status = state?.status ?? 'loading'
							if (status !== 'ok' || !state?.remoteKey) return { status, dataUrl: null }
							const image = await self.#remoteImages.getImage(state.remoteKey, REMOTE_PREVIEW_SIZE, false)
							return { status, dataUrl: image?.dataUrl ?? null }
						}

						let last = await current()
						yield last
						for await (const _change of iterator) {
							const next = await current()
							if (next.status === last.status && next.dataUrl === last.dataUrl) continue
							last = next
							yield next
						}
					} finally {
						self.buttonClient.removeTarget(previewId)
					}
				}),

			setPeerAlias: publicProcedure
				.input(z.object({ peerId: z.string(), alias: z.string().max(100).nullable() }))
				.mutation(({ input }) => this.#peers.setAlias(input.peerId, input.alias)),

			setPeerPermissions: publicProcedure
				.input(z.object({ peerId: z.string(), permissions: z.object({ buttons: z.boolean() }) }))
				.mutation(({ input }) => this.#peers.setSharedByUs(input.peerId, input.permissions)),

			regenerateId: publicProcedure.mutation(async () => {
				await this.#regenerateId().catch((e) => {
					this.#logger.error(`Failed to regenerate id: ${stringifyError(e)}`)
					throw e
				})
			}),
		})
	}
}
