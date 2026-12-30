import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SatelliteSetupProgress, SatelliteSetupResult } from '@companion-app/shared/Model/Satellite.js'
import LogController from '../../../lib/Log/Controller.js'
import {
	SATELLITE_SETUP_CONNECT_TIMEOUT_MS,
	satelliteApiAuthEnabled,
	setupSatellite,
	type SatelliteSetupCredentials,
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

interface FakeAccount {
	password: string
	role: 'admin' | 'readonly'
}

function errorResponse(statusCode: number, message: string): Response {
	return Response.json({ statusCode, error: 'Error', message }, { status: statusCode })
}

/** Stands in for the satellite app's http api */
function createSatellite(encryption: FakeEncryption | undefined) {
	const satellite = {
		reachable: true,
		/** The host its api is expected to be used through */
		host: '192.168.1.50:9999',
		connected: true,
		encryption,
		/** Accounts when its api requires logging in, or 'legacy' for one from before auth */
		auth: null as Record<string, FakeAccount> | 'legacy' | null,
		configResponse: { status: 200, message: '' },
		posted: [] as Record<string, unknown>[],
		logins: [] as Record<string, unknown>[],
		/** Tokens issued, and whether they have been logged out */
		tokens: new Map<string, { account: FakeAccount; loggedOut: boolean }>(),
		/** Called when a config is accepted, to simulate it reconnecting */
		onConfig: (_body: Record<string, unknown>) => {},
	}

	vi.stubGlobal(
		'fetch',
		vi.fn(async (request: Request) => {
			if (!satellite.reachable) throw new Error('ECONNREFUSED')
			const url = new URL(request.url)
			expect(url.host).toBe(satellite.host)

			const accounts = satellite.auth
			if (url.pathname === '/api/auth/status') {
				if (accounts === 'legacy') return errorResponse(404, 'Not Found')
				return Response.json({ authEnabled: !!accounts, account: null })
			}
			if (url.pathname === '/api/auth/login' && request.method === 'POST') {
				const body = (await request.json()) as { username: string; password: string }
				satellite.logins.push(body)
				const account = accounts && accounts !== 'legacy' ? accounts[body.username] : undefined
				if (body.username === 'throttled') return errorResponse(429, 'Rate limit exceeded')
				if (!account || account.password !== body.password) return errorResponse(401, 'Invalid credentials')
				const token = `token-${satellite.tokens.size}`
				satellite.tokens.set(token, { account, loggedOut: false })
				return Response.json({
					token,
					expiresAt: '2027-01-01T00:00:00.000Z',
					account: { username: body.username, role: account.role },
				})
			}

			let account: FakeAccount | null = null
			if (accounts && accounts !== 'legacy') {
				const header = request.headers.get('Authorization')
				const issued = header?.startsWith('Bearer ') ? satellite.tokens.get(header.slice(7)) : undefined
				if (!issued || issued.loggedOut) return errorResponse(401, 'Unauthorized')
				account = issued.account
			}

			if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
				const header = request.headers.get('Authorization')!
				satellite.tokens.get(header.slice(7))!.loggedOut = true
				return new Response(null, { status: 204 })
			}
			if (url.pathname === '/api/status') {
				return Response.json({
					connected: satellite.connected,
					companionVersion: '5.2.0',
					companionApiVersion: '1.18.0',
					companionUnsupportedApi: false,
					...(satellite.encryption ? { encryption: { protocols: [], ...satellite.encryption } } : {}),
				})
			}
			if (url.pathname === '/api/config' && request.method === 'POST') {
				if (account?.role === 'readonly') return errorResponse(403, 'Forbidden')
				const body = (await request.json()) as Record<string, unknown>
				satellite.posted.push(body)
				if (satellite.configResponse.status !== 200) {
					return errorResponse(satellite.configResponse.status, satellite.configResponse.message)
				}
				satellite.onConfig(body)
				return Response.json({})
			}
			return errorResponse(404, 'Not Found')
		})
	)

	return satellite
}

function encryptedTo(serverFingerprint: string | null, approved: boolean | null): FakeEncryption {
	return { clientPublicKey: SATELLITE_KEY, state: 'encrypted', serverFingerprint, approved, error: null }
}

function createHost(options: Partial<Pick<SatelliteSetupHost, 'encryptionRequired'>> = {}) {
	const states = new Map<string, 'approved' | 'blocked'>()
	let plaintextConnection: { clientIds: string[]; approval: 'approved' | 'pending' | 'blocked' | null } | null = null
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
	satellitePort: 9999,
	satelliteAddresses: ['fe80::1', '192.168.1.50'],
	announcedFingerprint: SATELLITE_FINGERPRINT,
	companionAddress: '192.168.1.10',
}

/** The progress reported by the last run */
let reported: SatelliteSetupProgress[] = []

async function run(
	host: SatelliteSetupHost,
	setupInput: SatelliteSetupInput = input,
	credentials: SatelliteSetupCredentials | null = null,
	signal: AbortSignal = new AbortController().signal
): Promise<SatelliteSetupResult> {
	reported = []
	const promise = setupSatellite(
		LogController.createLogger('Test'),
		host,
		setupInput,
		credentials,
		signal,
		(progress) => reported.push(structuredClone(progress))
	)
	await vi.advanceTimersByTimeAsync(SATELLITE_SETUP_CONNECT_TIMEOUT_MS + 2000)
	return promise
}

/** The steps last reported, as `state label` */
function finalSteps(): string[] {
	return reported.at(-1)!.steps.map((step) => `${step.state} ${step.label}`)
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
			expect(result).toEqual({
				ok: false,
				credentialsNeeded: false,
				message: expect.stringContaining("doesn't match the one it announced"),
			})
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

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: false,
				message: expect.stringContaining('blocked'),
			})
			expect(states.get(`key:${SATELLITE_KEY}`)).toBe('blocked')
			expect(satellite.posted).toHaveLength(0)
		})

		it('does not take a connection to another Companion as success', async () => {
			createSatellite(encryptedTo(OTHER_COMPANION_FINGERPRINT, true))
			const { host } = createHost()

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: false,
				message: "It didn't connect to this Companion in time",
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
				credentialsNeeded: false,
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

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: false,
				message: "The Satellite couldn't connect: Oops",
			})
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

		it('fails when its address is blocked, though it stays connected', async () => {
			const satellite = createSatellite(undefined)
			const { host, setPlaintextConnection } = createHost()
			satellite.onConfig = () => setPlaintextConnection({ clientIds: ['address:192.168.1.50'], approval: 'blocked' })

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: false,
				message: 'It connected, but its address is blocked. Unblock it on the Satellites page',
			})
		})

		it('refuses it when Companion requires encryption', async () => {
			const satellite = createSatellite(undefined)
			const { host } = createHost({ encryptionRequired: true })

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: false,
				message: expect.stringContaining('Companion requires encryption'),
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
				credentialsNeeded: false,
				message: expect.stringContaining('Check it can reach Companion at 192.168.1.10'),
			})
		})
	})

	describe('a satellite whose api requires logging in', () => {
		const admin = { username: 'admin', password: 'secret' }

		function createAuthSatellite() {
			const satellite = createSatellite(encryptedTo(null, null))
			satellite.auth = {
				admin: { password: 'secret', role: 'admin' },
				viewer: { password: 'look', role: 'readonly' },
			}
			satellite.onConfig = () => {
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}
			return satellite
		}

		it('asks for a username and password, before changing anything', async () => {
			const satellite = createAuthSatellite()
			const { host } = createHost()

			await expect(run(host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: 'This Satellite needs a username and password',
			})
			expect(host.approveClient).not.toHaveBeenCalled()
			expect(satellite.posted).toHaveLength(0)
		})

		it('logs in, sets it up with the token, and logs out again', async () => {
			const satellite = createAuthSatellite()
			const { host } = createHost()

			await expect(run(host, input, admin)).resolves.toEqual({ ok: true, encrypted: true, awaitingApproval: false })
			expect(satellite.logins).toEqual([{ username: 'admin', password: 'secret', ttlSeconds: expect.any(Number) }])
			expect(satellite.posted).toHaveLength(1)
			expect([...satellite.tokens.values()]).toEqual([expect.objectContaining({ loggedOut: true })])
		})

		it('logs out when setup fails after logging in', async () => {
			const satellite = createAuthSatellite()
			satellite.onConfig = () => {
				satellite.connected = false
			}

			await expect(run(createHost().host, input, admin)).resolves.toMatchObject({ ok: false })
			expect([...satellite.tokens.values()]).toEqual([expect.objectContaining({ loggedOut: true })])
		})

		it('says when the username or password is wrong', async () => {
			const satellite = createAuthSatellite()

			await expect(run(createHost().host, input, { username: 'admin', password: 'nope' })).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: 'Wrong username or password',
			})
			expect(satellite.posted).toHaveLength(0)
		})

		it('says when it has refused too many login attempts', async () => {
			createAuthSatellite()

			await expect(run(createHost().host, input, { username: 'throttled', password: 'nope' })).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: 'Too many login attempts. Try again in a minute',
			})
		})

		it('asks for an admin account when given a readonly one, before approving anything', async () => {
			const satellite = createAuthSatellite()
			const { host } = createHost()

			await expect(run(host, input, { username: 'viewer', password: 'look' })).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: "This account can't change the Satellite's settings. Use an admin account",
			})
			expect(host.approveClient).not.toHaveBeenCalled()
			expect(satellite.posted).toHaveLength(0)
			expect([...satellite.tokens.values()]).toEqual([expect.objectContaining({ loggedOut: true })])
		})

		it('asks for an admin account when the satellite refuses to change its settings', async () => {
			const satellite = createAuthSatellite()
			// eg the account was made readonly after logging in
			satellite.auth = { admin: { password: 'secret', role: 'admin' } }
			const original = vi.mocked(fetch).getMockImplementation()!
			vi.mocked(fetch).mockImplementation(async (request) =>
				new URL((request as Request).url).pathname === '/api/config'
					? Response.json({ statusCode: 403 }, { status: 403 })
					: original(request)
			)

			await expect(run(createHost().host, input, admin)).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: "This account can't change the Satellite's settings. Use an admin account",
			})
		})

		it('asks for a username and password when its session ends while waiting for it to connect', async () => {
			const satellite = createAuthSatellite()
			satellite.onConfig = () => {
				for (const token of satellite.tokens.values()) token.loggedOut = true
			}

			const result = run(createHost().host, input, admin)
			await vi.advanceTimersByTimeAsync(2000)

			await expect(result).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: 'This Satellite needs a username and password',
			})
		})

		it('asks for a username and password when its api refuses the request without one', async () => {
			const satellite = createAuthSatellite()
			// eg it announced no auth, or turned it on since being checked
			vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ authEnabled: false, account: null }))

			await expect(run(createHost().host)).resolves.toEqual({
				ok: false,
				credentialsNeeded: true,
				message: 'This Satellite needs a username and password',
			})
			expect(satellite.posted).toHaveLength(0)
		})
	})

	it('uses its api through an IPv4 address it announced, ahead of an IPv6 one', async () => {
		createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))

		await expect(run(createHost().host)).resolves.toMatchObject({ ok: true })
		expect(reported.at(-1)?.satelliteAddress).toBe('192.168.1.50')
	})

	it('uses its api through an IPv6 address when it announced no IPv4 one', async () => {
		const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))
		satellite.host = '[fd00::50]:9999'

		await expect(run(createHost().host, { ...input, satelliteAddresses: ['fd00::50'] })).resolves.toMatchObject({
			ok: true,
		})
	})

	it('needs no login from a satellite from before its api could require one', async () => {
		const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))
		satellite.auth = 'legacy'

		await expect(run(createHost().host, input, { username: 'ignored', password: 'ignored' })).resolves.toMatchObject({
			ok: true,
		})
		expect(satellite.logins).toHaveLength(0)
	})

	it('needs no login when its api has auth turned off, even when given credentials', async () => {
		const satellite = createSatellite(encryptedTo(COMPANION_FINGERPRINT, true))

		await expect(run(createHost().host, input, { username: 'ignored', password: 'ignored' })).resolves.toMatchObject({
			ok: true,
		})
		expect(satellite.logins).toHaveLength(0)
	})

	describe('progress', () => {
		it('reports each step, ending with the result', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			satellite.auth = { admin: { password: 'secret', role: 'admin' } }
			satellite.onConfig = () => {
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}

			const result = await run(createHost().host, input, { username: 'admin', password: 'secret' })

			expect(reported.at(-1)).toMatchObject({
				satelliteAddress: '192.168.1.50',
				companionAddress: '192.168.1.10:16622',
				result,
			})
			expect(reported.slice(0, -1).every((progress) => progress.result === null)).toBe(true)
			expect(finalSteps()).toEqual([
				'done Contact the Satellite',
				'done Log in to the Satellite as admin',
				'done Check its key matches the one it announced',
				'done Approve it in Companion',
				"done Point it at Companion, and pin Companion's key",
				'done Wait for it to connect',
				'done Log out',
			])
			expect(reported.at(-1)!.steps[2].detail).toEqual({ text: SATELLITE_FINGERPRINT, monospace: true })
		})

		it('shows the steps still to come once it knows what the satellite supports', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			satellite.onConfig = () => {
				satellite.encryption = encryptedTo(COMPANION_FINGERPRINT, true)
			}

			await run(createHost().host)

			const whileApproving = reported.find((progress) =>
				progress.steps.some((step) => step.id === 'approve' && step.state === 'active')
			)
			expect(whileApproving?.steps.map((step) => `${step.state} ${step.id}`)).toEqual([
				'done contact',
				'done key',
				'active approve',
				'pending configure',
				'pending connect',
			])
		})

		it('marks the step which failed, with why', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			satellite.onConfig = () => {
				satellite.connected = false
			}

			await run(createHost().host)

			const steps = reported.at(-1)!.steps
			expect(steps.at(-1)).toMatchObject({
				id: 'connect',
				state: 'failed',
				detail: { text: expect.stringContaining("It didn't connect"), monospace: false },
			})
			expect(steps.slice(0, -1).every((step) => step.state === 'done')).toBe(true)
		})

		it('says when a satellite does not support encryption', async () => {
			const satellite = createSatellite(undefined)
			const { host, setPlaintextConnection } = createHost()
			satellite.onConfig = () => setPlaintextConnection({ clientIds: ['address:192.168.1.50'], approval: null })

			await run(host)
			expect(finalSteps()).toEqual([
				'done Contact the Satellite',
				'done Check it supports encryption',
				'done Point it at Companion',
				'done Wait for it to connect',
			])
		})
	})

	describe('cancelling', () => {
		it('stops waiting, and still logs out', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			satellite.auth = { admin: { password: 'secret', role: 'admin' } }
			const abort = new AbortController()
			satellite.onConfig = () => setTimeout(() => abort.abort(), 3000)

			const promise = run(createHost().host, input, { username: 'admin', password: 'secret' }, abort.signal)
			await expect(promise).resolves.toEqual({ ok: false, credentialsNeeded: false, message: 'Cancelled' })

			expect(finalSteps()).toEqual([
				'done Contact the Satellite',
				'done Log in to the Satellite as admin',
				'done Check its key matches the one it announced',
				'done Approve it in Companion',
				"done Point it at Companion, and pin Companion's key",
				'failed Wait for it to connect',
				'done Log out',
			])
			expect([...satellite.tokens.values()]).toEqual([expect.objectContaining({ loggedOut: true })])
		})

		it('does not configure the satellite once cancelled', async () => {
			const satellite = createSatellite(encryptedTo(null, null))
			const abort = new AbortController()
			abort.abort()

			await expect(run(createHost().host, input, null, abort.signal)).resolves.toMatchObject({
				ok: false,
				message: 'Cancelled',
			})
			expect(satellite.posted).toHaveLength(0)
		})
	})

	it('reports a satellite which cannot be reached', async () => {
		const satellite = createSatellite(undefined)
		satellite.reachable = false

		await expect(run(createHost().host)).resolves.toEqual({
			ok: false,
			credentialsNeeded: false,
			message: 'Could not reach the Satellite at 192.168.1.50:9999',
		})
	})

	it('reports a configuration the satellite refused', async () => {
		const satellite = createSatellite(encryptedTo(null, null))
		satellite.configResponse = { status: 400, message: 'Invalid pinnedServerFingerprint' }

		await expect(run(createHost().host)).resolves.toEqual({
			ok: false,
			credentialsNeeded: false,
			message: 'The Satellite refused the request: Invalid pinnedServerFingerprint',
		})
	})
})

describe('satelliteApiAuthEnabled', () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	const check = async () =>
		satelliteApiAuthEnabled(
			LogController.createLogger('Test'),
			input.satelliteAddresses,
			input.satellitePort,
			new AbortController().signal
		)

	it('is true for a satellite whose api needs logging in', async () => {
		const satellite = createSatellite(undefined)
		satellite.auth = { admin: { password: 'secret', role: 'admin' } }

		await expect(check()).resolves.toBe(true)
	})

	it('is false for a satellite with no accounts, or from before its api could need logging in', async () => {
		const satellite = createSatellite(undefined)
		await expect(check()).resolves.toBe(false)

		satellite.auth = 'legacy'
		await expect(check()).resolves.toBe(false)
	})

	it('is null for a satellite which cannot be reached', async () => {
		const satellite = createSatellite(undefined)
		satellite.reachable = false

		await expect(check()).resolves.toBeNull()
	})
})
