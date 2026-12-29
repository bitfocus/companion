import crypto from 'node:crypto'
import EventEmitter from 'node:events'
import { generateKeyPair, type KeyPair as NoiseKeyPair } from 'noise-handshake/dh.js'
import { z } from 'zod'
import type { SatelliteKnownClient } from '@companion-app/shared/Model/Satellite.js'
import { formatCertificateFingerprint } from '@companion-app/shared/TlsTrust.js'
import type { DataDatabase } from '../../Data/Database.js'
import type { DataStoreKeyedSchemaTableView } from '../../Data/Tables/KeyedSchemaTableView.js'
import type { DataStoreSchemaTableView } from '../../Data/Tables/SchemaTableView.js'

const KEY_HEX = /^[0-9a-f]{64}$/

const SatelliteTableSchemas = {
	serverKey: z
		.object({ secretKey: z.string().regex(KEY_HEX) })
		.nullable()
		.default(null),
}

const StoredSatelliteClientSchema = z.object({
	state: z.enum(['approved', 'blocked']),
	firstSeen: z.number(),
	lastSeen: z.number(),
	lastAddress: z.string().nullable(),
	surfaces: z.array(z.string()),
})
type StoredSatelliteClient = z.infer<typeof StoredSatelliteClientSchema>

/** `key:<public key hex>` for an encrypted client, or `address:<ip>` for a plaintext one */
export const SatelliteClientIdSchema = z.string().regex(/^(key:[0-9a-f]{64}|address:[^\s]{1,64})$/)

/** Each row is keyed by the client id. Shared, as the database caches the view by it */
const ClientIdOption = { schema: SatelliteClientIdSchema, matchesRow: () => null }

export function satelliteKeyClientId(publicKey: Uint8Array): string {
	return `key:${Buffer.from(publicKey).toString('hex')}`
}

/** The id of a plaintext client, or null when its address is unknown */
export function satelliteAddressClientId(address: string | undefined): string | null {
	if (!address) return null
	// An IPv4 client of a dual stack socket is reported as an IPv4-mapped IPv6 address
	return `address:${address.startsWith('::ffff:') && address.includes('.') ? address.slice(7) : address}`
}

/** The public key of a `key:` client id, or null for an address */
function clientIdPublicKey(clientId: string): Buffer | null {
	return clientId.startsWith('key:') ? Buffer.from(clientId.slice(4), 'hex') : null
}

export interface SatelliteTrustStoreEvents {
	changed: []
	serverKey: []
}

/** The fingerprint of a static public key, as satellite clients show it (see formatSatelliteKeyFingerprint) */
export function formatSatelliteKeyFingerprintSync(publicKey: Uint8Array): string {
	return formatCertificateFingerprint(crypto.createHash('sha256').update(publicKey).digest('hex'))
}

/**
 * Companion's Satellite key pair, and the clients the user has approved or blocked, with the surfaces each approved
 * key has claimed
 */
export class SatelliteTrustStore extends EventEmitter<SatelliteTrustStoreEvents> {
	readonly #table: DataStoreKeyedSchemaTableView<typeof SatelliteTableSchemas>
	readonly #clients: DataStoreSchemaTableView<typeof StoredSatelliteClientSchema, string>

	#serverKeyPair: NoiseKeyPair

	constructor(db: DataDatabase) {
		super()
		this.setMaxListeners(0)

		this.#table = db.getKeyedSchemaTableView('satellite', SatelliteTableSchemas)
		this.#clients = db.getSchemaTableView('satellite_clients', StoredSatelliteClientSchema, {
			key: ClientIdOption,
		})

		const stored = this.#table.get('serverKey')
		this.#serverKeyPair = stored ? generateKeyPair(Buffer.from(stored.secretKey, 'hex')) : this.#createServerKey()
	}

	get serverKeyPair(): NoiseKeyPair {
		return this.#serverKeyPair
	}

	get serverFingerprint(): string {
		return formatSatelliteKeyFingerprintSync(this.#serverKeyPair.publicKey)
	}

	/** Replace Companion's key pair. Clients which have pinned the old one will refuse the new one */
	regenerateServerKey(): void {
		this.#serverKeyPair = this.#createServerKey()
		this.emit('serverKey')
		this.emit('changed')
	}

	#createServerKey(): NoiseKeyPair {
		const keyPair = generateKeyPair()
		this.#table.set('serverKey', { secretKey: Buffer.from(keyPair.secretKey).toString('hex') })
		return keyPair
	}

	getClientState(clientId: string): StoredSatelliteClient['state'] | null {
		return this.#clients.get(clientId)?.state ?? null
	}

	listClients(): SatelliteKnownClient[] {
		return this.#clients.entries().map(([clientId, client]) => {
			const publicKey = clientIdPublicKey(clientId)
			return {
				clientId,
				type: publicKey ? 'key' : 'address',
				fingerprint: publicKey ? formatSatelliteKeyFingerprintSync(publicKey) : null,
				...client,
			}
		})
	}

	/** Approve or block a client, remembering it if it is new */
	setClientState(clientId: string, state: StoredSatelliteClient['state'], address: string | null): void {
		const existing = this.#clients.get(clientId)
		const now = Date.now()
		this.#clients.set(clientId, {
			state,
			firstSeen: existing?.firstSeen ?? now,
			lastSeen: now,
			lastAddress: address ?? existing?.lastAddress ?? null,
			// A blocked client keeps no surfaces, so that any client may add them again
			surfaces: state === 'approved' ? (existing?.surfaces ?? []) : [],
		})
		this.emit('changed')
	}

	/** Forget a client, releasing its surfaces. It is new again the next time it connects */
	forgetClient(clientId: string): void {
		if (!this.#clients.get(clientId)) return
		this.#clients.delete(clientId)
		this.emit('changed')
	}

	/** Record that a known client has connected */
	touchClient(clientId: string, address: string | null): void {
		const existing = this.#clients.get(clientId)
		if (!existing) return
		this.#clients.set(clientId, { ...existing, lastSeen: Date.now(), lastAddress: address ?? existing.lastAddress })
		this.emit('changed')
	}

	/** The approved client which a surface belongs to, if any */
	findSurfaceOwner(serial: string): string | null {
		for (const [clientId, client] of this.#clients.entries()) {
			if (client.state === 'approved' && client.surfaces.includes(serial)) return clientId
		}
		return null
	}

	/** Make a surface belong to an approved key, so that only it may add it. An address is too weak to own one */
	claimSurface(clientId: string, serial: string): void {
		if (!clientIdPublicKey(clientId)) return
		const existing = this.#clients.get(clientId)
		if (!existing || existing.state !== 'approved' || existing.surfaces.includes(serial)) return
		this.#clients.set(clientId, { ...existing, surfaces: [...existing.surfaces, serial] })
		this.emit('changed')
	}

	/** Let any client add a surface again, eg once it has been removed from Companion */
	releaseSurface(serial: string): void {
		for (const [clientId, client] of this.#clients.entries()) {
			if (!client.surfaces.includes(serial)) continue
			this.#clients.set(clientId, { ...client, surfaces: client.surfaces.filter((s) => s !== serial) })
			this.emit('changed')
		}
	}
}
