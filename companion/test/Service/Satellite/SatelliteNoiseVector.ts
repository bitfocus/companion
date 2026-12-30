import Noise from 'noise-handshake'
import CipherState from 'noise-handshake/cipher.js'
import { generateKeyPair, type KeyPair } from 'noise-handshake/dh.js'
import { buildSatelliteNoisePrologue, formatSatelliteMessage } from '@companion-app/satellite-protocol'

export const SATELLITE_NOISE_VECTOR_PATH = new URL(
	'../../../../satellite-protocol/assets/satellite-noise-vector.json',
	import.meta.url
)

const PROTOCOL = 'Noise_XX_25519_ChaChaPoly_BLAKE2b'

/** A secret key of 32 bytes, all `n` */
const fixedSecretKey = (n: number) => Buffer.alloc(32, n)
const hex = (data: Uint8Array) => Buffer.from(data).toString('hex')
const line = (message: string, args: Record<string, string | number | boolean>) =>
	formatSatelliteMessage(message, null, null, args)

function publishedKeys(staticKeyPair: KeyPair, ephemeralKeyPair: KeyPair) {
	return {
		staticSecretKey: hex(staticKeyPair.secretKey),
		staticPublicKey: hex(staticKeyPair.publicKey),
		ephemeralSecretKey: hex(ephemeralKeyPair.secretKey),
		ephemeralPublicKey: hex(ephemeralKeyPair.publicKey),
	}
}

/**
 * A complete encrypted session with fixed keys, for other implementations to check against. Written to
 * `satellite-protocol/assets/satellite-noise-vector.json`, and checked against it by the test.
 */
export function buildSatelliteNoiseVector(): unknown {
	const clientStatic = generateKeyPair(fixedSecretKey(1))
	const serverStatic = generateKeyPair(fixedSecretKey(2))
	const clientEphemeral = generateKeyPair(fixedSecretKey(3))
	const serverEphemeral = generateKeyPair(fixedSecretKey(4))
	// Recorded now, as noise-handshake wipes the ephemeral keys once the handshake is complete
	const clientKeys = publishedKeys(clientStatic, clientEphemeral)
	const serverKeys = publishedKeys(serverStatic, serverEphemeral)

	const begin = line('BEGIN', { CompanionVersion: '5.0.0', ApiVersion: '1.18.0' })
	const caps = line('CAPS', { SUBSCRIPTIONS: true, ENCRYPTION: `${PROTOCOL},plaintext` })
	const encryptStart = line('ENCRYPT-START', { PROTOCOL, MAX_MESSAGE_SIZE: 4096 })
	const prologue = buildSatelliteNoisePrologue(begin.slice(0, -1), caps.slice(0, -1), encryptStart.slice(0, -1))

	const client = new Noise('XX', true, clientStatic)
	const server = new Noise('XX', false, serverStatic)
	client.initialise(prologue)
	server.initialise(prologue)
	// noise-handshake generates an ephemeral key only when none is set, and its types mark the field read-only
	;(client as { e: unknown }).e = clientEphemeral
	;(server as { e: unknown }).e = serverEphemeral

	// Each message is recorded as it is sent: noise-handshake reads the remote ephemeral key as a view into the
	// message, and wipes it once the handshake is complete
	const handshake: Array<{ from: 'client' | 'server'; message: string }> = []
	const exchange = (from: 'client' | 'server', sender: Noise, receiver: Noise) => {
		const message = sender.send()
		handshake.push({ from, message: hex(message) })
		receiver.recv(message)
	}
	exchange('client', client, server)
	exchange('server', server, client)
	exchange('client', client, server)

	if (!client.tx || !client.rx || !server.tx || !server.rx || !client.hash) throw new Error('Handshake incomplete')

	const clientTx = new CipherState(client.tx)
	const serverTx = new CipherState(server.tx)
	const transport = [
		{ from: 'server', cipher: serverTx, plaintext: line('BEGIN', { CompanionVersion: '5.0.0', ApiVersion: '1.18.0' }) },
		{ from: 'server', cipher: serverTx, plaintext: line('CAPS', { SUBSCRIPTIONS: true, APPROVED: true }) },
		{ from: 'client', cipher: clientTx, plaintext: line('PING', { ID: 1 }) + line('PING', { ID: 2 }) },
		{ from: 'server', cipher: serverTx, plaintext: 'PONG ID=1\nPONG ID=2\n' },
	].map(({ from, cipher, plaintext }) => ({
		from,
		plaintext,
		message: hex(cipher.encrypt(Buffer.from(plaintext, 'utf8'))),
	}))

	return {
		$comment:
			'A complete encrypted Satellite API session with fixed keys. The client sends the plaintext lines, without their terminator, in the prologue, then the three handshake messages are exchanged (each with an empty payload), then the transport messages, whose plaintext is the line stream. Keys and messages are hex. The ephemeral keys are fixed here only so the result is reproducible: real implementations must generate them for every handshake.',
		protocol: PROTOCOL,
		lines: { begin: begin.slice(0, -1), caps: caps.slice(0, -1), encryptStart: encryptStart.slice(0, -1) },
		prologue: hex(prologue),
		client: clientKeys,
		server: serverKeys,
		handshake,
		handshakeHash: hex(client.hash),
		transport,
	}
}
