import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SatelliteSetupResult } from '@companion-app/shared/Model/Satellite.js'
import LogController from '../../../lib/Log/Controller.js'
import {
	SATELLITE_SETUP_CONNECT_TIMEOUT_MS,
	setupSatellite,
	type SatelliteSetupHost,
	type SatelliteSetupInput,
} from '../../../lib/Service/Satellite/SatelliteSetup.js'
import { formatSatelliteKeyFingerprintSync } from '../../../lib/Service/Satellite/SatelliteTrustStore.js'

const SATELLITE_KEY = 'ab'.repeat(32)
const SATELLITE_FINGERPRINT = formatSatelliteKeyFingerprintSync(Buffer.from(SATELLITE_KEY, 'hex'))
const COMPANION_FINGERPRINT = 'AA:BB'
const OTHER_COMPANION_FINGERPRINT = 'CC:DD'

interface FakeEncryption {
	clientPublicKey: string
	state: string
	serverFingerprint: string | null
	approved: boolean | null
	error: { code: string; message: string; expectedFingerprint?: string; receivedFingerprint?: string } | null
}

/** Stands in for the satellite app's http api */
function createSatellite(encryption: FakeEncryption | undefined) {
	const satellite = {
		reachable: true,
		connected: true,
		encryption,
		configResponse: { status: 200, text: '' },
		posted: [] as Record<string, unknown>[],
		/** Called when a config is accepted, to simulate it reconnecting */
		onConfig: (_body: Record<string, unknown>) => {},
	}

	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: URL, init?: RequestInit) => {
			if (!satellite.reachable) throw new Error('ECONNREFUSED')
			expect(url.host).toBe('192.168.1.50:9999')

			if (url.pathname === '/api/status') {
				return Response.json({
					connected: satellite.connected,
					companionVersion: '5.2.0',
					companionApiVersion: '1.18.0',
					companionUnsupportedApi: false,
					...(satellite.encryption ? { encryption: { protocols: [], ...satellite.encryption } } : {}),
				})
			}
			if (url.pathname === '/api/config' && init?.method === 'POST') {
				const body = JSON.parse(init.body as string)
				satellite.posted.push(body)
				if (satellite.configResponse.status === 200) satellite.onConfig(body)
				return new Response(satellite.configResponse.text, { status: satellite.configResponse.status })
			}
			return new Response('Not found', { status: 404 })
		})
	)

	return satellite
}

function encryptedTo(serverFingerprint: string | null, approved: boolean | null): FakeEncryption {
	return { clientPublicKey: SATELLITE_KEY, state: 'encrypted', serverFingerprint, approved, error: null }
}

function createHost(options: Partial<Pick<SatelliteSetupHost, 'encryptionRequired'>> = {}) {
	const states = new Map<string, 'approved' | 'blocked'>()
	let plaintextConnection: { clientIds: string[]; approval: 'approved' | 'pending' | null } | null = null
	const host = {
		serverFingerprint: COMPANION_FINGERPRINT,
		encryptionRequired: options.encryptionRequired ?? false,
		getClientState: (clientId: string) => states.get(clientId) ?? null,
		approveClient: vi.fn((clientId: string) => void states.set(clientId, 'approved')),
		findPlaintextConnection: (clientIds: string[]) =>
			plaintextConnection && clientIds.some((id) => plaintextConnection!.clientIds.includes(id))
				? { approval: plaintextConnection.approval }
				: undefined,
	} satisfies SatelliteSetupHost

	return {
		host,
		states,
		setPlaintextConnection(value: typeof plaintextConnection) {
			plaintextConnection = value
		},
	}
}

const input: SatelliteSetupInput = {
	satelliteAddress: '192.168.1.50',
	satellitePort: 9999,
	satelliteAddresses: ['192.168.1.50', 'fe80::1'],
	announcedFingerprint: SATELLITE_FINGERPRINT,
	companionAddress: '192.168.1.10',
}

async function run(host: SatelliteSetupHost, setupInput: SatelliteSetupInput = input): Promise<SatelliteSetupResult> {
	const promise = setupSatellite(LogController.createLogger('Test'), host, setupInput)
	await vi.advanceTimersByTimeAsync(SATELLITE_SETUP_CONNECT_TIMEOUT_MS + 2000)
	return promise
}

describe('setupSatellite', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.unstubAllGlobals()
		vi.useRealTimers()
	})

	describe('a satellite which supports encryption', () => {
		it("approves its key and pins Companion's, then waits for it to connect encrypted", async () => {
			const satellite = createSatellite(encryptedTo(OTHER_COMPANION_FINGERPRINT, true))
			const { host, states } = createHost()
			satellite.onConfig = () => {
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}

			await expect(run(host)).resolves.toEqual({ ok: true, encrypted: true, awaitingApproval: false })

			expect(states.get(`key:${SATELLITE_KEY}`)).toBe('approved')
			expect(satellite.posted).toEqual([
				{ protocol: 'tcp', host: '192.168.1.10', port: 16622, pinnedServerFingerprint: COMPANION_FINGERPRINT },
			])
		})

		it('approves the key before configuring the satellite, so it is not left waiting for approval', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host } = createHost()
			satellite.onConfig = () => {
				expect(host.approveClient).toHaveBeenCalled()
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}

			await expect(run(host)).resolves.toMatchObject({ ok: true })
		})

		it('does not approve a key which is already approved again', async () => {
			const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))
			const { host, states } = createHost()
			states.set(`key:${SATELLITE_KEY}`, 'approved')

			await expect(run(host)).resolves.toMatchObject({ ok: true })
			expect(host.approveClient).not.toHaveBeenCalled()
			expect(satellite.posted).toHaveLength(1)
		})

		it('requires encryption on the satellite when Companion requires it', async () => {
			const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))
			const { host } = createHost({ encryptionRequired: true })

			await run(host)
			expect(satellite.posted[0]).toMatchObject({ encryptionRequired: true })
		})

		it('does not send encryptionRequired when Companion does not require encryption', async () => {
			const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))
			const { host } = createHost({ encryptionRequired: false })

			await run(host)
			expect(satellite.posted[0]).not.toHaveProperty('encryptionRequired')
		})

		it('refuses a satellite whose key is not the one it announced over mDNS', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host } = createHost()

			const result = await run(host, { ...input, announcedFingerprint: 'EE:FF' })
			expect(result).toEqual({ ok: false, message: expect.stringContaining("doesn't match the one it announced") })
			expect(host.approveClient).not.toHaveBeenCalled()
			expect(satellite.posted).toHaveLength(0)
		})

		it('uses the key from the satellite when it announced none over mDNS', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host, states } = createHost()
			satellite.onConfig = () => {
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}

			await expect(run(host, { ...input, announcedFingerprint: null })).resolves.toMatchObject({ ok: true })
			expect(states.get(`key:${SATELLITE_KEY}`)).toBe('approved')
		})

		it('refuses a blocked satellite, rather than unblocking it', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host, states } = createHost()
			states.set(`key:${SATELLITE_KEY}`, 'blocked')

			await expect(run(host)).resolves.toEqual({ ok: false, message: expect.stringContaining('blocked') })
			expect(states.get(`key:${SATELLITE_KEY}`)).toBe('blocked')
			expect(satellite.posted).toHaveLength(0)
		})

		it('does not take a connection to another Companion as success', async () => {
			createSatellite(encryptedTo(OTHER_COMPANION_FINGERPRINT, true))
			const { host } = createHost()

			await expect(run(host)).resolves.toEqual({
				ok: false,
				message: "The Satellite didn't connect to this Companion in time",
			})
		})

		it('reports why the satellite could not connect', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host } = createHost()
			satellite.onConfig = () => {
				satellite.connected = false
				satellite.encryption = {
					...encryptedTo(null, null),
					state: 'disconnected',
					error: {
						code: 'server-key-mismatch',
						message: 'mismatch',
						expectedFingerprint: COMPANION_FINGERPRINT,
						receivedFingerprint: 'EE:FF',
					},
				}
			}

			await expect(run(host)).resolves.toEqual({
				ok: false,
				message: `The Satellite refused Companion's key: it expected ${COMPANION_FINGERPRINT}, but was given EE:FF`,
			})
		})

		it('reports an error code it does not know with its message', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const { host } = createHost()
			satellite.onConfig = () => {
				satellite.connected = false
				satellite.encryption = { ...encryptedTo(null, null), error: { code: 'something-new', message: 'Oops' } }
			}

			await expect(run(host)).resolves.toEqual({ ok: false, message: "The Satellite couldn't connect: Oops" })
		})
	})

	describe('a satellite which does not support encryption', () => {
		it('configures it without a pin, and waits for it to connect', async () => {
			const satellite = createSatellite(undefined)
			const { host, setPlaintextConnection } = createHost()
			satellite.onConfig = () => setPlaintextConnection({ clientIds: ['address:192.168.1.50'], approval: null })

			await expect(run(host)).resolves.toEqual({ ok: true, encrypted: false, awaitingApproval: false })
			expect(satellite.posted).toEqual([{ protocol: 'tcp', host: '192.168.1.10', port: 16622 }])
			expect(host.approveClient).not.toHaveBeenCalled()
		})

		it('recognises its connection by any address it announced', async () => {
			const satellite = createSatellite(undefined)
			const { host, setPlaintextConnection } = createHost()
			satellite.onConfig = () => setPlaintextConnection({ clientIds: ['address:fe80::1'], approval: null })

			await expect(run(host)).resolves.toMatchObject({ ok: true })
		})

		it('says when it is waiting to be approved by its address', async () => {
			const satellite = createSatellite(undefined)
			const { host, setPlaintextConnection } = createHost()
			satellite.onConfig = () => setPlaintextConnection({ clientIds: ['address:192.168.1.50'], approval: 'pending' })

			await expect(run(host)).resolves.toEqual({ ok: true, encrypted: false, awaitingApproval: true })
		})

		it('refuses it when Companion requires encryption', async () => {
			const satellite = createSatellite(undefined)
			const { host } = createHost({ encryptionRequired: true })

			await expect(run(host)).resolves.toEqual({
				ok: false,
				message: expect.stringContaining("doesn't support encryption"),
			})
			expect(satellite.posted).toHaveLength(0)
		})

		it('suggests another address when it does not connect', async () => {
			const satellite = createSatellite(undefined)
			const { host } = createHost()
			satellite.onConfig = () => {
				satellite.connected = false
			}

			await expect(run(host)).resolves.toEqual({
				ok: false,
				message: expect.stringContaining('Check it can reach Companion at 192.168.1.10'),
			})
		})
	})

	it('reports a satellite which cannot be reached', async () => {
		const satellite = createSatellite(undefined)
		satellite.reachable = false

		await expect(run(createHost().host)).resolves.toEqual({
			ok: false,
			message: 'Could not reach the Satellite at 192.168.1.50:9999',
		})
	})

	it('reports a configuration the satellite refused', async () => {
		const satellite = createSatellite(encryptedTo(null, null))
		satellite.configResponse = { status: 400, text: 'Invalid pinnedServerFingerprint' }

		await expect(run(createHost().host)).resolves.toEqual({
			ok: false,
			message: 'The Satellite refused the configuration: Invalid pinnedServerFingerprint',
		})
	})
})
