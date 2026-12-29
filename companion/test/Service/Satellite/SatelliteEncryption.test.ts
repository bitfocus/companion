import Noise from 'noise-handshake'
import CipherState from 'noise-handshake/cipher.js'
import { generateKeyPair, type KeyPair as NoiseKeyPair } from 'noise-handshake/dh.js'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import {
	buildSatelliteNoisePrologue,
	formatSatelliteKeyFingerprint,
	parseLineParameters,
	SatelliteLineBuffer,
	splitSatelliteCommand,
} from '@companion-app/satellite-protocol'
import { DataDatabase } from '../../../lib/Data/Database.js'
import type { DataUserConfig } from '../../../lib/Data/UserConfig.js'
import type { Logger } from '../../../lib/Log/Controller.js'
import {
	SatelliteSocketWrapper,
	ServiceSatelliteApi,
	type SatelliteInitSocketResult,
} from '../../../lib/Service/Satellite/SatelliteApi.js'
import {
	formatSatelliteKeyFingerprintSync,
	satelliteAddressClientId,
	satelliteKeyClientId,
	SatelliteTrustStore,
} from '../../../lib/Service/Satellite/SatelliteTrustStore.js'
import type { ServiceApi } from '../../../lib/Service/ServiceApi.js'
import type { SurfaceController, SurfaceControllerEvents } from '../../../lib/Surface/Controller.js'
import type { SurfaceIPSatellite } from '../../../lib/Surface/IP/Satellite.js'

const PROTOCOL = 'Noise_XX_25519_ChaChaPoly_BLAKE2b'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

class TestSocketWrapper extends SatelliteSocketWrapper {
	readonly remoteAddress = '10.0.0.5'
	readonly transport = 'tcp'
	readonly plaintext: string[] = []
	readonly noiseMessages: Uint8Array[] = []
	destroyed = false

	protected write(data: string): void {
		this.plaintext.push(data)
	}

	writeNoiseMessage(message: Uint8Array): void {
		this.noiseMessages.push(message)
	}

	destroy(): void {
		this.destroyed = true
	}
}

function createService({
	encryptionRequired = false,
	approvalRequired = false,
}: { encryptionRequired?: boolean; approvalRequired?: boolean } = {}) {
	const serviceApi = mockDeep<ServiceApi>(mockOptions)
	const surfaceController = mockDeep<SurfaceController>(mockOptions)
	const userconfig = mockDeep<DataUserConfig>(mockOptions)

	serviceApi.appInfo.appBuild = 'test-build'
	const config = new Map<string, boolean>([
		['satellite_subscriptions_enabled', false],
		['satellite_encryption_required', encryptionRequired],
		['satellite_approval_required', approvalRequired],
	])
	userconfig.getKey.mockImplementation((key) => config.get(key) as any)

	const surfaceConfigListeners: Array<(...args: SurfaceControllerEvents['surface-config']) => void> = []
	surfaceController.on.mockImplementation((event, listener) => {
		if (event === 'surface-config') surfaceConfigListeners.push(listener as any)
		return surfaceController
	})
	surfaceController.addSatelliteDevice.mockImplementation((info) => {
		const device = mockDeep<SurfaceIPSatellite>(mockOptions)
		Object.defineProperty(device, 'info', { value: { surfaceId: info.serial } })
		return device
	})
	surfaceController.removeDevice.mockReturnValue(undefined)

	const trust = new SatelliteTrustStore(new DataDatabase(':memory:', () => {}))
	const api = new ServiceSatelliteApi(serviceApi, surfaceController, userconfig, trust)
	const logger = mock<Logger>()

	return {
		api,
		trust,
		config,
		logger,
		surfaceController,
		forgetSurface: (surfaceId: string) => surfaceConfigListeners.forEach((fn) => fn(surfaceId, null)),
	}
}

/** A satellite client, encrypting with the same Noise library */
class TestClient {
	readonly socket = new TestSocketWrapper()
	readonly connection: SatelliteInitSocketResult
	readonly keyPair: NoiseKeyPair
	readonly beginLine: string
	readonly capsLine: string

	#tx: CipherState | null = null
	#rx: CipherState | null = null
	readonly #lines = new SatelliteLineBuffer(10_000_000)

	constructor(api: ServiceSatelliteApi, logger: Logger, keyPair: NoiseKeyPair = generateKeyPair()) {
		this.keyPair = keyPair
		this.connection = api.initSocket(logger, this.socket)
		this.beginLine = this.socket.plaintext[0].slice(0, -1)
		this.capsLine = this.socket.plaintext[1].slice(0, -1)
	}

	get caps() {
		return parseLineParameters(splitSatelliteCommand(this.capsLine).body)
	}

	/** Upgrade the connection, and return the encrypted BEGIN and CAPS */
	encrypt(
		encryptStart = `ENCRYPT-START PROTOCOL="${PROTOCOL}"`,
		{ prologueCaps = this.capsLine, payload }: { prologueCaps?: string; payload?: Buffer } = {}
	): string[] {
		this.connection.processMessage(`${encryptStart}\n`)
		expect(this.socket.plaintext.at(-1)).toBe('ENCRYPT-START OK\n')

		const noise = new Noise('XX', true, this.keyPair)
		noise.initialise(buildSatelliteNoisePrologue(this.beginLine, prologueCaps, encryptStart))
		this.connection.processNoiseMessage(noise.send())
		if (this.socket.destroyed) return []

		noise.recv(this.#takeNoiseMessage())
		this.connection.processNoiseMessage(noise.send(payload))
		if (this.socket.destroyed) return []

		this.#tx = new CipherState(noise.tx!)
		this.#rx = new CipherState(noise.rx!)
		return this.receive()
	}

	send(text: string): void {
		if (!this.#tx) throw new Error('Not encrypted')
		this.connection.processNoiseMessage(this.#tx.encrypt(Buffer.from(text)))
	}

	sealed(text: string): Uint8Array {
		if (!this.#tx) throw new Error('Not encrypted')
		return this.#tx.encrypt(Buffer.from(text))
	}

	/** The lines received in the encrypted session since last asked */
	receive(): string[] {
		if (!this.#rx) throw new Error('Not encrypted')
		const lines: string[] = []
		while (this.socket.noiseMessages.length > 0) {
			lines.push(...this.#lines.push(this.#rx.decrypt(this.#takeNoiseMessage())).lines)
		}
		return lines
	}

	#takeNoiseMessage(): Uint8Array {
		const message = this.socket.noiseMessages.shift()
		if (!message) throw new Error('No Noise message was sent')
		return message
	}
}

const clientIdOf = (client: TestClient) => satelliteKeyClientId(client.keyPair.publicKey)
const ADDRESS_CLIENT_ID = 'address:10.0.0.5'

afterEach(() => {
	vi.useRealTimers()
})

describe('satellite encryption', () => {
	describe('CAPS', () => {
		test('offers the Noise protocol and plaintext by default', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			expect(client.caps.ENCRYPTION).toBe(`${PROTOCOL},plaintext`)
			expect(client.socket.plaintext[1]).toMatch(/[^ ]\n$/)
		})

		test('leaves plaintext out when encryption is required', () => {
			const { api, logger } = createService({ encryptionRequired: true })
			const client = new TestClient(api, logger)

			expect(client.caps.ENCRYPTION).toBe(PROTOCOL)
		})
	})

	describe('handshake', () => {
		test('resends BEGIN and CAPS inside the session, with APPROVED and without ENCRYPTION', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			const lines = client.encrypt()

			expect(lines[0]).toBe(client.beginLine)
			const caps = parseLineParameters(splitSatelliteCommand(lines[1]).body)
			expect(caps.APPROVED).toBe('1')
			expect(caps.ENCRYPTION).toBeUndefined()
			expect(caps.BITMAP_CACHE).toBe('1')
		})

		test('accepts a smaller MAX_MESSAGE_SIZE, and keeps every message within it', () => {
			const { api, logger, trust } = createService()
			const client = new TestClient(api, logger)
			trust.setClientState(clientIdOf(client), 'approved', null)

			client.encrypt(`ENCRYPT-START PROTOCOL="${PROTOCOL}" MAX_MESSAGE_SIZE=1024`)
			client.send(`PING ${'x'.repeat(5000)}\n`)

			expect(client.socket.noiseMessages.length).toBeGreaterThan(4)
			for (const message of client.socket.noiseMessages) expect(message.length).toBeLessThanOrEqual(1024)
			expect(client.receive()).toEqual([`PONG ${'x'.repeat(5000)}`])
		})

		test('is only listed in the status once encrypted', () => {
			vi.useFakeTimers()
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)
			vi.advanceTimersByTime(3000)
			expect(api.getStatus().connections).toEqual([])

			const other = new TestClient(api, logger)
			other.encrypt()
			expect(api.getStatus().connections).toMatchObject([{ encryption: 'encrypted' }])
		})

		test('tells the ui when a connection already listed finishes its handshake', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)
			client.connection.processMessage('PING\n')
			expect(api.getStatus().connections).toMatchObject([{ encryption: 'plaintext' }])

			const seen: string[] = []
			api.events.on('status', () => seen.push(api.getStatus().connections[0].encryption))
			client.encrypt()

			expect(seen.at(-1)).toBe('encrypted')
		})

		test('discards anything sent after ENCRYPT-START in the same data', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\nPING hidden\n`)

			expect(client.socket.plaintext.at(-1)).toBe('ENCRYPT-START OK\n')
			expect(client.socket.plaintext.join('')).not.toContain('PONG')
		})

		test('fails when the prologue differs, eg CAPS was changed in transit', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			// The client can't decrypt Companion's reply, so never completes the handshake
			expect(() => client.encrypt(undefined, { prologueCaps: client.capsLine.replace(`,plaintext`, '') })).toThrow()
			expect(client.socket.destroyed).toBe(false)
		})

		test('fails when a handshake payload is not empty', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.encrypt(undefined, { payload: Buffer.from('hello') })

			expect(client.socket.destroyed).toBe(true)
		})

		test('times out', () => {
			vi.useFakeTimers()
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)
			vi.advanceTimersByTime(4999)
			expect(client.socket.destroyed).toBe(false)
			vi.advanceTimersByTime(1)
			expect(client.socket.destroyed).toBe(true)
		})

		test('sends nothing while the handshake is in progress', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)
			const sent = client.socket.plaintext.length
			client.socket.sendMessage('PING', null, null, {})

			expect(client.socket.plaintext).toHaveLength(sent)
			expect(client.socket.noiseMessages).toHaveLength(0)
		})

		test('closes the connection on plaintext after ENCRYPT-START', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)
			client.connection.processMessage('PING\n')

			expect(client.socket.destroyed).toBe(true)
		})

		test('closes the connection on a tampered message', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)
			client.encrypt()

			const sealed = client.sealed('PING\n')
			sealed[0] ^= 1
			client.connection.processNoiseMessage(sealed)

			expect(client.socket.destroyed).toBe(true)
		})

		test('ignores what arrives once the connection is closing', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)
			client.encrypt()

			client.socket.destroy()
			client.send('PING 1\n')

			expect(client.receive()).toEqual([])
		})
	})

	describe('ENCRYPT-START errors', () => {
		test.each([
			['an unknown protocol', 'ENCRYPT-START PROTOCOL="Noise_XX_25519_AESGCM_SHA256"', 'Unsupported PROTOCOL'],
			['plaintext', 'ENCRYPT-START PROTOCOL="plaintext"', 'Unsupported PROTOCOL'],
			['no protocol', 'ENCRYPT-START', 'Unsupported PROTOCOL'],
			[
				'a MAX_MESSAGE_SIZE out of range',
				`ENCRYPT-START PROTOCOL="${PROTOCOL}" MAX_MESSAGE_SIZE=100`,
				'Invalid MAX_MESSAGE_SIZE',
			],
		])('rejects %s, staying in plaintext', (_name, line, message) => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage(`${line}\n`)

			expect(client.socket.plaintext.at(-1)).toBe(`ENCRYPT-START ERROR MESSAGE="${message}"\n`)
			expect(client.socket.usesNoiseFraming).toBe(false)
			client.connection.processMessage('PING ok\n')
			expect(client.socket.plaintext.at(-1)).toBe('PONG ok\n')
		})

		test('rejects it once a device has been added', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')
			client.connection.processMessage(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)

			expect(client.socket.plaintext.at(-1)).toBe(
				'ENCRYPT-START ERROR MESSAGE="ENCRYPT-START must come before any device or subscription"\n'
			)
		})

		test('rejects it inside the encrypted session', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)
			client.encrypt()

			client.send(`ENCRYPT-START PROTOCOL="${PROTOCOL}"\n`)

			expect(client.receive()).toEqual(['ENCRYPT-START ERROR MESSAGE="Encryption has already been started"'])
		})
	})

	describe('approval', () => {
		test('when approval is not required, a new client is approved and remembered', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			const caps = parseLineParameters(splitSatelliteCommand(client.encrypt()[1]).body)
			expect(caps.APPROVED).toBe('1')

			client.send('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')
			expect(client.receive()).toEqual(['ADD-DEVICE OK DEVICEID="dev1"'])
			expect(api.getStatus().knownClients).toMatchObject([
				{ clientId: clientIdOf(client), type: 'key', state: 'approved', surfaces: ['ser1'] },
			])
		})

		test('when approval is not required, a plaintext client needs none, and is not remembered', () => {
			const { api, logger } = createService()
			const client = new TestClient(api, logger)

			client.connection.processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')

			expect(client.socket.plaintext.at(-1)).toBe('ADD-DEVICE OK DEVICEID="dev1"\n')
			expect(api.getStatus()).toMatchObject({
				approvalRequired: false,
				connections: [{ clientId: ADDRESS_CLIENT_ID, approval: null }],
				knownClients: [],
			})
		})

		test('a pending client may ping, but not add devices, which are remembered for the user', () => {
			const { api, logger } = createService({ approvalRequired: true })
			const client = new TestClient(api, logger)
			client.encrypt()

			client.send('PING 1\nADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')

			expect(client.receive()).toEqual([
				'PONG 1',
				'ADD-DEVICE ERROR DEVICEID="dev1" MESSAGE="Waiting for approval in Companion"',
			])
			const connection = api.getStatus().connections[0]
			expect(connection).toMatchObject({
				encryption: 'encrypted',
				approval: 'pending',
				clientId: clientIdOf(client),
				fingerprint: formatSatelliteKeyFingerprintSync(client.keyPair.publicKey),
				attemptedSurfaces: [{ serial: 'ser1', productName: 'Panel' }],
			})
		})

		test('approving closes the connection, and the client is approved when it reconnects', () => {
			const { api, logger } = createService({ approvalRequired: true })
			const first = new TestClient(api, logger)
			first.encrypt()

			api.setClientState(clientIdOf(first), 'approved')
			expect(first.socket.destroyed).toBe(true)
			first.connection.cleanupDevices()

			const second = new TestClient(api, logger, first.keyPair)
			const caps = parseLineParameters(splitSatelliteCommand(second.encrypt()[1]).body)
			expect(caps.APPROVED).toBe('1')

			second.send('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')
			expect(second.receive()).toEqual(['ADD-DEVICE OK DEVICEID="dev1"'])
			expect(api.getStatus().knownClients).toMatchObject([
				{ clientId: clientIdOf(first), type: 'key', state: 'approved', lastAddress: '10.0.0.5', surfaces: ['dev1'] },
			])
		})

		test('a blocked client is disconnected once it has identified itself', () => {
			const { api, logger, trust } = createService({ approvalRequired: true })
			const client = new TestClient(api, logger)
			trust.setClientState(clientIdOf(client), 'blocked', null)

			client.encrypt()

			expect(client.socket.destroyed).toBe(true)
		})

		test('forgetting a client closes its connection, and it is pending again', () => {
			const { api, logger, trust } = createService({ approvalRequired: true })
			const first = new TestClient(api, logger)
			trust.setClientState(clientIdOf(first), 'approved', null)
			first.encrypt()

			api.forgetClient(clientIdOf(first))
			expect(first.socket.destroyed).toBe(true)

			const second = new TestClient(api, logger, first.keyPair)
			const caps = parseLineParameters(splitSatelliteCommand(second.encrypt()[1]).body)
			expect(caps.APPROVED).toBe('0')
		})

		test('requiring it closes the connections which are not approved', () => {
			const { api, logger, config } = createService()
			const approved = new TestClient(api, logger)
			approved.encrypt()
			const plaintext = new TestClient(api, logger)

			config.set('satellite_approval_required', true)
			api.updateUserConfig({ key: 'satellite_approval_required', value: true })

			expect(approved.socket.destroyed).toBe(false)
			expect(plaintext.socket.destroyed).toBe(true)
		})
	})

	describe('approval by address', () => {
		test('a plaintext client from an unknown address is pending', () => {
			const { api, logger } = createService({ approvalRequired: true })
			const client = new TestClient(api, logger)

			client.connection.processMessage('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')

			expect(client.socket.plaintext.at(-1)).toBe(
				'ADD-DEVICE ERROR DEVICEID="dev1" MESSAGE="Waiting for approval in Companion"\n'
			)
			expect(api.getStatus().connections).toMatchObject([
				{
					clientId: ADDRESS_CLIENT_ID,
					approval: 'pending',
					fingerprint: null,
					attemptedSurfaces: [{ serial: 'ser1', productName: 'Panel' }],
				},
			])
		})

		test('approving an address closes its plaintext connections, then they may add surfaces without owning them', () => {
			const { api, logger } = createService({ approvalRequired: true })
			const first = new TestClient(api, logger)

			api.setClientState(ADDRESS_CLIENT_ID, 'approved')
			expect(first.socket.destroyed).toBe(true)
			first.connection.cleanupDevices()

			const second = new TestClient(api, logger)
			second.connection.processMessage('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')
			expect(second.socket.plaintext.at(-1)).toBe('ADD-DEVICE OK DEVICEID="dev1"\n')
			expect(api.getStatus().knownClients).toMatchObject([
				{ clientId: ADDRESS_CLIENT_ID, type: 'address', fingerprint: null, state: 'approved', surfaces: [] },
			])
		})

		test('approving an address does not approve a key connecting from it', () => {
			const { api, logger, trust } = createService({ approvalRequired: true })
			trust.setClientState(ADDRESS_CLIENT_ID, 'approved', null)
			const client = new TestClient(api, logger)

			const caps = parseLineParameters(splitSatelliteCommand(client.encrypt()[1]).body)

			expect(caps.APPROVED).toBe('0')
		})

		test('a blocked address may not use plaintext, but may still encrypt', () => {
			const { api, logger, trust } = createService()
			trust.setClientState(ADDRESS_CLIENT_ID, 'blocked', null)

			const plaintext = new TestClient(api, logger)
			plaintext.connection.processMessage('PING 1\nADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')
			expect(plaintext.socket.plaintext.slice(-2)).toEqual([
				'PONG 1\n',
				'ADD-DEVICE ERROR MESSAGE="This satellite is blocked in Companion"\n',
			])
			expect(plaintext.socket.destroyed).toBe(true)

			const encrypted = new TestClient(api, logger)
			encrypted.encrypt()
			encrypted.send('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')
			expect(encrypted.receive()).toEqual(['ADD-DEVICE OK DEVICEID="dev1"'])
		})

		test('an IPv4 address of a dual stack socket is the same client as the plain IPv4 address', () => {
			expect(satelliteAddressClientId('::ffff:10.0.0.5')).toBe(ADDRESS_CLIENT_ID)
			expect(satelliteAddressClientId('10.0.0.5')).toBe(ADDRESS_CLIENT_ID)
			expect(satelliteAddressClientId('fe80::1')).toBe('address:fe80::1')
			expect(satelliteAddressClientId(undefined)).toBeNull()
		})
	})

	describe('surface ownership', () => {
		function setupOwnedSurface() {
			const service = createService()
			const owner = new TestClient(service.api, service.logger)
			service.trust.setClientState(clientIdOf(owner), 'approved', null)
			owner.encrypt()
			owner.send('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')
			expect(owner.receive()).toEqual(['ADD-DEVICE OK DEVICEID="dev1"'])
			owner.send('REMOVE-DEVICE DEVICEID="dev1"\n')
			owner.receive()
			return { ...service, owner }
		}

		test('a surface added by an approved client may not be added by a plaintext client', () => {
			const { api, logger } = setupOwnedSurface()
			const other = new TestClient(api, logger)

			other.connection.processMessage('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')

			expect(other.socket.plaintext.at(-1)).toBe(
				'ADD-DEVICE ERROR DEVICEID="dev1" MESSAGE="Surface belongs to another satellite"\n'
			)
		})

		test('nor by another approved client', () => {
			const { api, logger, trust } = setupOwnedSurface()
			const other = new TestClient(api, logger)
			trust.setClientState(clientIdOf(other), 'approved', null)
			other.encrypt()

			other.send('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')

			expect(other.receive()).toEqual([
				'ADD-DEVICE ERROR DEVICEID="dev1" MESSAGE="Surface belongs to another satellite"',
			])
		})

		test('removing the surface from Companion releases it', () => {
			const { api, logger, forgetSurface } = setupOwnedSurface()
			forgetSurface('ser1')
			const other = new TestClient(api, logger)

			other.connection.processMessage('ADD-DEVICE DEVICEID="dev1" SERIAL="ser1" PRODUCT_NAME="Panel"\n')

			expect(other.socket.plaintext.at(-1)).toBe('ADD-DEVICE OK DEVICEID="dev1"\n')
		})
	})

	describe('requiring encryption', () => {
		test('a plaintext client may only ping, quit or start encryption', () => {
			const { api, logger } = createService({ encryptionRequired: true })
			const client = new TestClient(api, logger)

			client.connection.processMessage('PING 1\n')
			expect(client.socket.plaintext.at(-1)).toBe('PONG 1\n')

			client.connection.processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')
			expect(client.socket.plaintext.at(-1)).toBe(
				'ADD-DEVICE ERROR MESSAGE="This Companion requires an encrypted connection. Please update your Satellite client."\n'
			)
			expect(client.socket.destroyed).toBe(true)
		})

		test('ignores the lines after one which closed the connection', () => {
			const { api, logger } = createService({ encryptionRequired: true })
			const client = new TestClient(api, logger)

			client.connection.processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\nPING 1\n')

			expect(client.socket.destroyed).toBe(true)
			expect(client.socket.plaintext.at(-1)).toMatch(/^ADD-DEVICE ERROR/)
		})

		test('an encrypted client is unaffected', () => {
			const { api, logger, trust } = createService({ encryptionRequired: true })
			const client = new TestClient(api, logger)
			trust.setClientState(clientIdOf(client), 'approved', null)
			client.encrypt()

			client.send('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Panel"\n')

			expect(client.receive()).toEqual(['ADD-DEVICE OK DEVICEID="dev1"'])
		})

		test('changing the setting closes the connections which are not encrypted', () => {
			const { api, logger, config } = createService()
			const plaintext = new TestClient(api, logger)
			const encrypted = new TestClient(api, logger)
			encrypted.encrypt()

			config.set('satellite_encryption_required', true)
			api.updateUserConfig({ key: 'satellite_encryption_required', value: true })

			expect(plaintext.socket.destroyed).toBe(true)
			expect(encrypted.socket.destroyed).toBe(false)
		})
	})

	describe('server key', () => {
		test('regenerating it changes the fingerprint and closes only the encrypted connections', () => {
			const { api, logger, trust } = createService()
			const plaintext = new TestClient(api, logger)
			const encrypted = new TestClient(api, logger)
			encrypted.encrypt()
			const before = trust.serverFingerprint

			api.regenerateServerKey()

			expect(trust.serverFingerprint).not.toBe(before)
			expect(encrypted.socket.destroyed).toBe(true)
			expect(plaintext.socket.destroyed).toBe(false)
		})

		test('is kept in the database', () => {
			const db = new DataDatabase(':memory:', () => {})
			const first = new SatelliteTrustStore(db)
			const second = new SatelliteTrustStore(db)

			expect(second.serverFingerprint).toBe(first.serverFingerprint)
		})

		test('fingerprints match the ones clients compute', async () => {
			const keyPair = generateKeyPair()
			expect(formatSatelliteKeyFingerprintSync(keyPair.publicKey)).toBe(
				await formatSatelliteKeyFingerprint(keyPair.publicKey)
			)
		})
	})
})
