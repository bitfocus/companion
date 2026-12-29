import fs from 'node:fs'
import Noise from 'noise-handshake'
import { generateKeyPair } from 'noise-handshake/dh.js'
import { describe, expect, test } from 'vitest'
import { buildSatelliteNoiseVector, SATELLITE_NOISE_VECTOR_PATH } from './SatelliteNoiseVector.js'

interface PublishedKeys {
	staticSecretKey: string
	staticPublicKey: string
	ephemeralSecretKey: string
	ephemeralPublicKey: string
}

const readPublished = () => JSON.parse(fs.readFileSync(SATELLITE_NOISE_VECTOR_PATH, 'utf8'))
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex')

/** A handshake party using the keys published in the vector */
function partyFromKeys(initiator: boolean, keys: PublishedKeys, prologue: Buffer) {
	const staticKeyPair = generateKeyPair(Buffer.from(keys.staticSecretKey, 'hex'))
	const ephemeralKeyPair = generateKeyPair(Buffer.from(keys.ephemeralSecretKey, 'hex'))
	expect(hex(staticKeyPair.publicKey)).toBe(keys.staticPublicKey)
	expect(hex(ephemeralKeyPair.publicKey)).toBe(keys.ephemeralPublicKey)

	const noise = new Noise('XX', initiator, staticKeyPair)
	noise.initialise(prologue)
	;(noise as { e: unknown }).e = ephemeralKeyPair
	return noise
}

describe('satellite noise vector', () => {
	test('the published vector matches the Noise implementation Companion uses', () => {
		// To regenerate after an intended change, write JSON.stringify(buildSatelliteNoiseVector(), null, '\t') to the file
		expect(readPublished()).toEqual(buildSatelliteNoiseVector())
	})

	test('the published keys reproduce the published handshake', () => {
		const published = readPublished()
		const prologue = Buffer.from(published.prologue, 'hex')
		const client = partyFromKeys(true, published.client, prologue)
		const server = partyFromKeys(false, published.server, prologue)

		// Recorded as sent, as noise-handshake wipes parts of the messages once the handshake is complete
		const messages: string[] = []
		for (const [sender, receiver] of [
			[client, server],
			[server, client],
			[client, server],
		]) {
			const message = sender.send()
			messages.push(hex(message))
			receiver.recv(message)
		}

		expect(messages).toEqual(published.handshake.map((step: { message: string }) => step.message))
		// The first message is only the client's ephemeral public key, as its payload is empty and not yet encrypted
		expect(published.handshake[0].message).toBe(published.client.ephemeralPublicKey)
		if (!client.hash) throw new Error('Handshake incomplete')
		expect(hex(client.hash)).toBe(published.handshakeHash)
	})
})
