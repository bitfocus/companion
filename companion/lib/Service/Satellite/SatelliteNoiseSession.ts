import Noise from 'noise-handshake'
import CipherState from 'noise-handshake/cipher.js'
import type { KeyPair as NoiseKeyPair } from 'noise-handshake/dh.js'
import { chunkSatellitePlaintext } from '@companion-app/satellite-protocol'

/**
 * noise-handshake writes the nonce as 32 bits, so it would wrap (reusing nonces) after 2^32 messages. The session is
 * closed before that, and the client reconnects with a new handshake
 */
const MAX_MESSAGES_PER_DIRECTION = 2 ** 32 - 1

/**
 * The server end of an encrypted Satellite session: the Noise XX handshake (as responder), then the line stream
 * encrypted in Noise transport messages. Messages are sent and received whole; framing them is up to the transport.
 *
 * Every failure throws, after which the connection must be closed without saying anything more.
 */
export class SatelliteNoiseSession {
	readonly #send: (message: Uint8Array) => void
	readonly #maxMessageSize: number

	#noise: Noise | null
	#step = 0
	#sendCipher: CipherState | null = null
	#receiveCipher: CipherState | null = null

	/** The static public key of the client, once the handshake is complete */
	remoteStaticKey: Buffer | null = null

	/**
	 * @param keyPair - Companion's static key pair
	 * @param prologue - the prologue, built from the plaintext BEGIN, CAPS and ENCRYPT-START lines
	 * @param maxMessageSize - the largest message the client accepts
	 * @param send - sends a whole Noise message to the client
	 */
	constructor(
		keyPair: NoiseKeyPair,
		prologue: Uint8Array,
		maxMessageSize: number,
		send: (message: Uint8Array) => void
	) {
		this.#send = send
		this.#maxMessageSize = maxMessageSize

		this.#noise = new Noise('XX', false, keyPair)
		this.#noise.initialise(prologue)
	}

	get isComplete(): boolean {
		return this.remoteStaticKey !== null
	}

	/**
	 * Process a message from the client
	 * @returns the decrypted bytes of the line stream, or null for a handshake message
	 */
	receive(message: Uint8Array): Uint8Array | null {
		const noise = this.#noise
		if (noise) {
			// -> e
			// <- e, ee, s, es
			// -> s, se
			this.#step++
			const payload = noise.recv(message)
			if (payload.length > 0) throw new Error('Handshake payloads must be empty')

			if (this.#step === 1) {
				const reply = noise.send()
				if (reply.length > this.#maxMessageSize) throw new Error('Handshake message too large')
				this.#send(reply)
			} else if (this.#step === 2) {
				if (!noise.complete || !noise.tx || !noise.rx || !noise.rs) throw new Error('Handshake is not complete')
				this.#sendCipher = new CipherState(noise.tx)
				this.#receiveCipher = new CipherState(noise.rx)
				this.remoteStaticKey = Buffer.from(noise.rs)
				this.#noise = null
			} else {
				throw new Error('Unexpected handshake message')
			}
			return null
		}

		const cipher = this.#receiveCipher
		if (!cipher) throw new Error('Session is closed')
		if ((cipher.nonce ?? 0) >= MAX_MESSAGES_PER_DIRECTION) throw new Error('Session has received too many messages')
		return cipher.decrypt(Buffer.from(message.buffer, message.byteOffset, message.byteLength))
	}

	/** Encrypt and send part of the line stream, split to fit the client's message size */
	send(text: string): void {
		const cipher = this.#sendCipher
		if (!cipher) throw new Error('Handshake is not complete')

		for (const chunk of chunkSatellitePlaintext(Buffer.from(text, 'utf8'), this.#maxMessageSize)) {
			if ((cipher.nonce ?? 0) >= MAX_MESSAGES_PER_DIRECTION) throw new Error('Session has sent too many messages')
			this.#send(cipher.encrypt(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)))
		}
	}
}
