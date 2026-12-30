import crypto from 'node:crypto'
import EventEmitter from 'node:events'
import { generateKeyPair, type KeyPair as NoiseKeyPair } from 'noise-handshake/dh.js'
import { z } from 'zod'
import { formatCertificateFingerprint } from '@companion-app/shared/TlsTrust.js'
import type { DataDatabase } from '../../Data/Database.js'
import type { DataStoreKeyedSchemaTableView } from '../../Data/Tables/KeyedSchemaTableView.js'

const KEY_HEX = /^[0-9a-f]{64}$/

const SatelliteTableSchemas = {
	serverKey: z
		.object({ secretKey: z.string().regex(KEY_HEX) })
		.nullable()
		.default(null),
}

export interface SatelliteTrustStoreEvents {
	serverKey: []
}

/** The fingerprint of a static public key, as satellite clients show it (see formatSatelliteKeyFingerprint) */
export function formatSatelliteKeyFingerprintSync(publicKey: Uint8Array): string {
	return formatCertificateFingerprint(crypto.createHash('sha256').update(publicKey).digest('hex'))
}

/** Companion's Satellite key pair */
export class SatelliteTrustStore extends EventEmitter<SatelliteTrustStoreEvents> {
	readonly #table: DataStoreKeyedSchemaTableView<typeof SatelliteTableSchemas>

	#serverKeyPair: NoiseKeyPair

	constructor(db: DataDatabase) {
		super()
		this.setMaxListeners(0)

		this.#table = db.getKeyedSchemaTableView('satellite', SatelliteTableSchemas)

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
	}

	#createServerKey(): NoiseKeyPair {
		const keyPair = generateKeyPair()
		this.#table.set('serverKey', { secretKey: Buffer.from(keyPair.secretKey).toString('hex') })
		return keyPair
	}
}
