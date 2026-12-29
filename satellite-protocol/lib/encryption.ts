import type { ParsedParams } from './codec.js'

/** The `ENCRYPTION` value which says the session may continue unencrypted */
export const SATELLITE_ENCRYPTION_PLAINTEXT = 'plaintext'

/** The Noise protocols defined for the Satellite API, by their full Noise protocol name */
export const SATELLITE_NOISE_PROTOCOLS = ['Noise_XX_25519_ChaChaPoly_BLAKE2b'] as const
export type SatelliteNoiseProtocol = (typeof SATELLITE_NOISE_PROTOCOLS)[number]

/** The start of the handshake prologue, before the BEGIN, CAPS and ENCRYPT-START lines */
export const SATELLITE_NOISE_PROLOGUE_PREFIX = 'CompanionSatellite\n'

/** The authentication tag of each Noise transport message */
export const NOISE_TAG_LENGTH = 16
/** The largest Noise message, and the default `MAX_MESSAGE_SIZE` */
export const NOISE_MAX_MESSAGE_SIZE = 65535
/** The smallest `MAX_MESSAGE_SIZE` a client may ask for */
export const NOISE_MIN_MESSAGE_SIZE = 1024

/** How long the handshake may take after `ENCRYPT-START OK` */
export const SATELLITE_HANDSHAKE_TIMEOUT_MS = 5000

/** The parts of the WHATWG encoding and crypto apis used here, which node and browsers both provide */
interface Utf8Encoder {
	encode(input: string): Uint8Array
}
declare const TextEncoder: new () => Utf8Encoder
declare const crypto: { subtle: { digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer> } }

/**
 * The ways the server accepts the session, most preferred first: Noise protocol names, and `plaintext` if it may
 * continue unencrypted. Servers older than 1.18.0 send no `ENCRYPTION`, which means plaintext only
 * @param caps - the parameters of the plaintext CAPS
 */
export function parseSatelliteEncryptionOptions(caps: ParsedParams): string[] {
	const value = caps.ENCRYPTION
	if (typeof value !== 'string') return [SATELLITE_ENCRYPTION_PLAINTEXT]
	return value
		.split(',')
		.map((option) => option.trim())
		.filter((option) => option.length > 0)
}

/**
 * Choose how to continue the session: the first of the server's options that the client supports.
 * A client that requires encryption leaves `plaintext` out of `supported`.
 * @returns the chosen option, or null if the client supports none of them and can't use this server
 */
export function chooseSatelliteEncryption(options: readonly string[], supported: readonly string[]): string | null {
	return options.find((option) => supported.includes(option)) ?? null
}

/**
 * Parse the `MAX_MESSAGE_SIZE` of an `ENCRYPT-START`
 * @returns the size, the default if it was not given, or null if it is invalid
 */
export function parseSatelliteMaxMessageSize(value: string | true | undefined): number | null {
	if (value === undefined) return NOISE_MAX_MESSAGE_SIZE
	if (value === true || !/^\d+$/.test(value)) return null

	const size = Number(value)
	return size >= NOISE_MIN_MESSAGE_SIZE && size <= NOISE_MAX_MESSAGE_SIZE ? size : null
}

/**
 * Build the handshake prologue from the plaintext lines it covers, each without its line terminator, exactly as they
 * were sent or received
 */
export function buildSatelliteNoisePrologue(beginLine: string, capsLine: string, encryptStartLine: string): Uint8Array {
	return new TextEncoder().encode(`${SATELLITE_NOISE_PROLOGUE_PREFIX}${beginLine}\n${capsLine}\n${encryptStartLine}\n`)
}

/**
 * The 2 byte big endian length which goes before a Noise message sent over TCP. Writing this then the message avoids
 * copying the message into a frame
 */
export function encodeSatelliteTcpFrameHeader(messageLength: number): Uint8Array {
	if (!Number.isInteger(messageLength) || messageLength < 1 || messageLength > NOISE_MAX_MESSAGE_SIZE) {
		throw new Error(`A Noise message must be 1 to ${NOISE_MAX_MESSAGE_SIZE} bytes`)
	}
	return new Uint8Array([messageLength >> 8, messageLength & 0xff])
}

/** Frame a Noise message for sending over TCP: a 2 byte big endian length, then the message */
export function encodeSatelliteTcpFrame(message: Uint8Array): Uint8Array {
	const frame = new Uint8Array(2 + message.length)
	frame.set(encodeSatelliteTcpFrameHeader(message.length), 0)
	frame.set(message, 2)
	return frame
}

export interface SatelliteTcpFrameReaderResult {
	/** The complete Noise messages received. A message may be a view into the data pushed, so handle it before reusing that */
	messages: Uint8Array[]
	/** True when a frame was invalid. Nothing more is read, and the connection must be closed */
	invalid: boolean
}

/**
 * Accumulates data received over TCP after `ENCRYPT-START OK`, and splits it into Noise messages.
 * Only a message split across pushes is copied, into a buffer of its length
 */
export class SatelliteTcpFrameReader {
	readonly #maxMessageSize: number
	/** The first byte of a length split across pushes */
	#lengthHighByte: number | null = null
	/** A message split across pushes, and how much of it has been received */
	#partial: { message: Uint8Array; received: number } | null = null
	#invalid = false

	/**
	 * @param maxMessageSize - the largest message accepted
	 */
	constructor(maxMessageSize: number) {
		this.#maxMessageSize = maxMessageSize
	}

	push(data: Uint8Array): SatelliteTcpFrameReaderResult {
		if (this.#invalid) return { messages: [], invalid: true }

		const messages: Uint8Array[] = []
		let offset = 0
		while (offset < data.length) {
			if (this.#partial) {
				const { message, received } = this.#partial
				const count = Math.min(message.length - received, data.length - offset)
				message.set(data.subarray(offset, offset + count), received)
				offset += count
				this.#partial.received += count
				if (this.#partial.received < message.length) break

				messages.push(message)
				this.#partial = null
				continue
			}

			let length: number
			if (this.#lengthHighByte !== null) {
				length = (this.#lengthHighByte << 8) | data[offset]
				this.#lengthHighByte = null
				offset += 1
			} else if (data.length - offset >= 2) {
				length = (data[offset] << 8) | data[offset + 1]
				offset += 2
			} else {
				this.#lengthHighByte = data[offset]
				break
			}

			if (length === 0 || length > this.#maxMessageSize) {
				this.#invalid = true
				this.#partial = null
				return { messages, invalid: true }
			}

			if (data.length - offset >= length) {
				messages.push(data.subarray(offset, offset + length))
				offset += length
			} else {
				this.#partial = { message: new Uint8Array(length), received: 0 }
			}
		}

		return { messages, invalid: false }
	}
}

/**
 * Split outgoing data into pieces that each fit in a Noise transport message of at most `maxMessageSize` bytes,
 * after its authentication tag
 */
export function chunkSatellitePlaintext(data: Uint8Array, maxMessageSize: number): Uint8Array[] {
	const chunkSize = maxMessageSize - NOISE_TAG_LENGTH
	if (chunkSize <= 0) throw new Error('maxMessageSize is too small')

	const chunks: Uint8Array[] = []
	for (let offset = 0; offset < data.length; offset += chunkSize) {
		chunks.push(data.subarray(offset, offset + chunkSize))
	}
	return chunks
}

/**
 * The fingerprint of a static public key, for the user to compare: its SHA-256, as uppercase hex pairs separated by
 * `:`, the same as Companion shows for TLS certificates
 */
export async function formatSatelliteKeyFingerprint(publicKey: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey))
	return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(':')
}

/**
 * Normalise a fingerprint the user typed or pasted, in either case, with or without the `:` separators (or spaces)
 * @returns the fingerprint in the standard form, or null if it is not a whole SHA-256 fingerprint
 */
export function normaliseSatelliteKeyFingerprint(input: string): string | null {
	const hex = input.replace(/[\s:]/g, '').toUpperCase()
	if (!/^[0-9A-F]{64}$/.test(hex)) return null
	return (hex.match(/.{2}/g) ?? []).join(':')
}
