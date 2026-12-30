import { isIPv4, isIPv6 } from 'node:net'
import { z } from 'zod'
import type {
	SatelliteSetupProgress,
	SatelliteSetupResult,
	SatelliteSetupStep,
	SatelliteSetupStepState,
} from '@companion-app/shared/Model/Satellite.js'
import { createClient, createConfig, type Client } from '@companion-app/shared/OpenApi/Satellite/client/index.js'
import {
	getAuthStatus,
	getConnectionStatus,
	login,
	logout,
	updateConfig,
	type ConfigDataUpdate,
} from '@companion-app/shared/OpenApi/Satellite/index.js'
import {
	zEncryptionError,
	zEncryptionStatus,
	zErrorResponse,
	zGetAuthStatusResponse,
	zLoginResponse,
	zStatusResponse,
} from '@companion-app/shared/OpenApi/Satellite/zod.gen.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { Logger } from '../../Log/Controller.js'
import { throwTransportErrors } from '../../Resources/OpenApiClient.js'
import { formatSatelliteKeyFingerprintSync, satelliteAddressClientId } from './SatelliteTrustStore.js'

const SATELLITE_TCP_PORT = 16622
const REQUEST_TIMEOUT_MS = 5000
const POLL_INTERVAL_MS = 1000
/** How long to wait for the satellite to connect, once configured */
export const SATELLITE_SETUP_CONNECT_TIMEOUT_MS = 15000

/**
 * The parts of the satellite app's `GET /api/status` used here, from its spec. `encryption` is missing before
 * Satellite API 1.18.0, and a newer satellite may report states and error codes not known here
 */
const SatelliteAppStatusSchema = zStatusResponse.pick({ connected: true }).extend({
	encryption: zEncryptionStatus
		.pick({ serverFingerprint: true, approved: true })
		.extend({
			// Becomes the client id approved here, so must be a key
			clientPublicKey: zEncryptionStatus.shape.clientPublicKey.regex(/^[0-9a-f]{64}$/i),
			state: z.string(),
			error: zEncryptionError.extend({ code: z.string() }).nullable(),
		})
		.optional(),
})
type SatelliteAppStatus = z.infer<typeof SatelliteAppStatusSchema>
type SatelliteAppEncryptionError = NonNullable<NonNullable<SatelliteAppStatus['encryption']>['error']>

const KnownErrorCodeSchema = zEncryptionError.shape.code
type KnownErrorCode = z.infer<typeof KnownErrorCodeSchema>

export interface SatelliteSetupInput {
	/** The port of the satellite app's http api */
	satellitePort: number
	/** The addresses the satellite announced. Its api is used through the first IPv4 one, else the first */
	satelliteAddresses: string[]
	/** The fingerprint the satellite announced over mDNS, or null if it announced none */
	announcedFingerprint: string | null
	/** The address of Companion for the satellite to connect to */
	companionAddress: string
}

/** What setup needs from Companion's satellite api */
export interface SatelliteSetupHost {
	readonly serverFingerprint: string
	readonly encryptionRequired: boolean
	getClientState(clientId: string): 'approved' | 'blocked' | null
	approveClient(clientId: string): void
	/** The approval of a plaintext connection from one of these client ids, or undefined if there is none */
	findPlaintextConnection(clientIds: string[]): { approval: 'approved' | 'pending' | 'blocked' | null } | undefined
}

/** The credentials of an account on the satellite app, when its api requires them */
export interface SatelliteSetupCredentials {
	username: string
	password: string
}

/** Long enough to configure the satellite and watch it connect. Logged out at the end anyway */
const TOKEN_TTL_SECONDS = 300

type SatelliteAccountRole = z.infer<typeof zLoginResponse>['account']['role']

/** Only the message is used, and an older satellite or a proxy may not send the rest */
const ErrorBodySchema = zErrorResponse.pick({ message: true })

class SatelliteHttpError extends Error {
	constructor(
		readonly status: number,
		/** The message in the error body, for the user. Not to be acted on */
		readonly reason: string | null
	) {
		super(`HTTP ${status}${reason ? `: ${reason}` : ''}`)
	}
}

/** The data of a successful response, else throws a SatelliteHttpError */
function unwrap<TData>(res: { data?: TData; error?: unknown; response?: Response }): TData {
	// Failures without a response are thrown by throwTransportErrors
	if (!res.response) throw new Error('No response')
	if (!res.response.ok) {
		const parsed = ErrorBodySchema.safeParse(res.error)
		throw new SatelliteHttpError(res.response.status, parsed.success ? parsed.data.message : null)
	}
	return res.data as TData
}

/** The satellite app's http api, logged in to when it needs that */
class SatelliteAppApi {
	readonly #client: Client
	readonly #signal: AbortSignal
	readonly host: string
	#token: string | null = null

	constructor(baseUrl: URL, signal: AbortSignal) {
		this.host = baseUrl.host
		this.#signal = signal
		this.#client = createClient(createConfig({ baseUrl: baseUrl.href, auth: () => this.#token ?? undefined }))
		this.#client.interceptors.error.use(throwTransportErrors)
	}

	#requestSignal(cancellable: boolean): AbortSignal {
		const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		return cancellable ? AbortSignal.any([this.#signal, timeout]) : timeout
	}

	/** Whether the api requires logging in. Satellites from before it could return 404, and need none */
	async authEnabled(): Promise<boolean> {
		try {
			const res = await getAuthStatus({ client: this.#client, signal: this.#requestSignal(true) })
			return zGetAuthStatusResponse.parse(unwrap(res)).authEnabled
		} catch (e) {
			if (e instanceof SatelliteHttpError && e.status === 404) return false
			throw e
		}
	}

	/** Log in, returning the role of the account */
	async login(credentials: SatelliteSetupCredentials): Promise<SatelliteAccountRole> {
		const res = await login({
			client: this.#client,
			body: { username: credentials.username, password: credentials.password, ttlSeconds: TOKEN_TTL_SECONDS },
			signal: this.#requestSignal(true),
		})
		const response = zLoginResponse.parse(unwrap(res))
		this.#token = response.token
		return response.account.role
	}

	get loggedIn(): boolean {
		return this.#token !== null
	}

	async logout(): Promise<void> {
		if (!this.#token) return
		// Not cancellable, so it still logs out when setup is cancelled
		unwrap(await logout({ client: this.#client, signal: this.#requestSignal(false) }))
		this.#token = null
	}

	async status(): Promise<SatelliteAppStatus> {
		const res = await getConnectionStatus({ client: this.#client, signal: this.#requestSignal(true) })
		return SatelliteAppStatusSchema.parse(unwrap(res))
	}

	async setConfig(config: ConfigDataUpdate): Promise<void> {
		unwrap(await updateConfig({ client: this.#client, body: config, signal: this.#requestSignal(true) }))
	}
}

/** The steps, in the order they are shown. Only those which apply are added */
const STEP_ORDER = ['contact', 'login', 'key', 'approve', 'configure', 'connect', 'logout'] as const
type SetupStepId = (typeof STEP_ORDER)[number]

/** The steps of one setup, reported as they change */
class SetupSteps {
	readonly #steps = new Map<SetupStepId, SatelliteSetupStep & { startedAt: number | null }>()
	readonly #satelliteAddress: string
	readonly #companionAddress: string
	readonly #onProgress: (progress: SatelliteSetupProgress) => void

	constructor(
		satelliteAddress: string,
		companionAddress: string,
		onProgress: (progress: SatelliteSetupProgress) => void
	) {
		this.#satelliteAddress = satelliteAddress
		this.#companionAddress = companionAddress
		this.#onProgress = onProgress
	}

	/** Add a step still to come */
	add(id: SetupStepId, label: string): void {
		if (this.#steps.has(id)) return
		this.#steps.set(id, { id, label, state: 'pending', detail: null, durationMs: null, startedAt: null })
		this.report(null)
	}

	start(id: SetupStepId, label: string): void {
		this.#steps.set(id, { id, label, state: 'active', detail: null, durationMs: null, startedAt: Date.now() })
		this.report(null)
	}

	finish(id: SetupStepId, label: string | null, detail: SatelliteSetupStep['detail']): void {
		this.#end(id, 'done', label, detail)
	}

	/** Fail the step in progress, if there is one */
	failActive(message: string): void {
		for (const step of this.#steps.values()) {
			if (step.state === 'active')
				this.#end(step.id as SetupStepId, 'failed', null, { text: message, monospace: false })
		}
	}

	#end(id: SetupStepId, state: SatelliteSetupStepState, label: string | null, detail: SatelliteSetupStep['detail']) {
		const step = this.#steps.get(id)
		if (!step) return
		step.state = state
		if (label !== null) step.label = label
		step.detail = detail
		step.durationMs = step.startedAt !== null ? Date.now() - step.startedAt : null
		this.report(null)
	}

	report(result: SatelliteSetupResult | null): void {
		this.#onProgress({
			satelliteAddress: this.#satelliteAddress,
			companionAddress: this.#companionAddress,
			steps: STEP_ORDER.flatMap((id) => {
				const step = this.#steps.get(id)
				if (!step) return []
				const { startedAt: _startedAt, ...shown } = step
				return [{ ...shown, detail: shown.detail ? { ...shown.detail } : null }]
			}),
			result,
		})
	}
}

/**
 * Point a satellite app at this Companion, through its http api, and wait for it to connect.
 * One that supports encryption is approved, and has Companion's key pinned so that it can only connect encrypted.
 * Each change to its steps is passed to `onProgress`, ending with one carrying the result.
 */
/** The address the satellite's api is used through, and its url */
function satelliteApiUrl(satelliteAddresses: string[], satellitePort: number): { address: string; baseUrl: URL } {
	// An unscoped link-local IPv6 address can't be reached, so IPv4 is preferred
	const address = satelliteAddresses.find((a) => isIPv4(a)) ?? satelliteAddresses[0]
	const baseUrl = new URL('http://localhost/api/')
	// Setting hostname to an IPv6 address without brackets is silently ignored
	baseUrl.hostname = isIPv6(address) ? `[${address}]` : address
	baseUrl.port = satellitePort.toString()
	return { address, baseUrl }
}

/**
 * Whether the satellite's api needs logging in, so that setup can ask for credentials up front.
 * Null when it can't be reached, or doesn't answer as expected
 */
export async function satelliteApiAuthEnabled(
	logger: Logger,
	satelliteAddresses: string[],
	satellitePort: number,
	signal: AbortSignal
): Promise<boolean | null> {
	const { baseUrl } = satelliteApiUrl(satelliteAddresses, satellitePort)
	try {
		return await new SatelliteAppApi(baseUrl, signal).authEnabled()
	} catch (e) {
		logger.debug(`Could not check whether the satellite at ${baseUrl.host} needs logging in: ${stringifyError(e)}`)
		return null
	}
}

export async function setupSatellite(
	logger: Logger,
	host: SatelliteSetupHost,
	input: SatelliteSetupInput,
	credentials: SatelliteSetupCredentials | null,
	signal: AbortSignal,
	onProgress: (progress: SatelliteSetupProgress) => void
): Promise<SatelliteSetupResult> {
	const { address: satelliteAddress, baseUrl } = satelliteApiUrl(input.satelliteAddresses, input.satellitePort)
	const api = new SatelliteAppApi(baseUrl, signal)
	const companionAddress = `${input.companionAddress}:${SATELLITE_TCP_PORT}`
	const steps = new SetupSteps(satelliteAddress, companionAddress, onProgress)

	logger.info(`Setting up satellite at ${api.host} to connect to ${companionAddress}`)

	let result: SatelliteSetupResult
	try {
		result = await runSetup(logger, host, input, credentials, signal, api, steps)
	} catch (e) {
		if (signal.aborted) {
			result = { ok: false, credentialsNeeded: false, message: 'Cancelled' }
		} else {
			logger.warn(`Could not set up the satellite: ${stringifyError(e)}`)
			result = failure(api, e)
		}
	}
	if (!result.ok) steps.failActive(result.message)

	if (api.loggedIn) {
		steps.start('logout', 'Log out')
		try {
			await api.logout()
			steps.finish('logout', null, null)
		} catch (e) {
			logger.debug(`Could not log out of the satellite: ${stringifyError(e)}`)
			steps.failActive(`Could not log out: ${stringifyError(e)}`)
		}
	}

	steps.report(result)
	return result
}

async function runSetup(
	logger: Logger,
	host: SatelliteSetupHost,
	input: SatelliteSetupInput,
	credentials: SatelliteSetupCredentials | null,
	signal: AbortSignal,
	api: SatelliteAppApi,
	steps: SetupSteps
): Promise<SatelliteSetupResult> {
	steps.start('contact', 'Contact the Satellite')
	const authEnabled = await api.authEnabled()
	steps.finish('contact', null, null)

	if (authEnabled) {
		if (!credentials) {
			return { ok: false, credentialsNeeded: true, message: 'This Satellite needs a username and password' }
		}
		steps.add('logout', 'Log out')
		steps.start('login', `Log in to the Satellite as ${credentials.username}`)
		let role: SatelliteAccountRole
		try {
			role = await api.login(credentials)
		} catch (e) {
			if (e instanceof SatelliteHttpError && e.status === 401) {
				return { ok: false, credentialsNeeded: true, message: 'Wrong username or password' }
			}
			if (e instanceof SatelliteHttpError && e.status === 429) {
				return { ok: false, credentialsNeeded: true, message: 'Too many login attempts. Try again in a minute' }
			}
			throw e
		}
		// Refused before anything is approved, rather than by the satellite when it is configured
		if (role === 'readonly') return READONLY_ACCOUNT_FAILURE
		steps.finish('login', null, null)
	}

	steps.start('key', 'Read its key')
	const initialStatus = await api.status()

	const config: ConfigDataUpdate = {
		protocol: 'tcp',
		host: input.companionAddress,
		port: SATELLITE_TCP_PORT,
	}

	const publicKey = initialStatus.encryption?.clientPublicKey.toLowerCase() ?? null
	if (publicKey) {
		steps.add('approve', 'Approve it in Companion')
		steps.add('configure', "Point it at Companion, and pin Companion's key")
		steps.add('connect', 'Wait for it to connect')

		const fingerprint = formatSatelliteKeyFingerprintSync(Buffer.from(publicKey, 'hex'))
		if (input.announcedFingerprint !== null && input.announcedFingerprint !== fingerprint) {
			return {
				ok: false,
				credentialsNeeded: false,
				message: `The Satellite's key (${fingerprint}) doesn't match the one it announced (${input.announcedFingerprint})`,
			}
		}
		steps.finish('key', input.announcedFingerprint !== null ? 'Check its key matches the one it announced' : null, {
			text: fingerprint,
			monospace: true,
		})

		steps.start('approve', 'Approve it in Companion')
		const clientId = `key:${publicKey}`
		const state = host.getClientState(clientId)
		if (state === 'blocked') {
			return {
				ok: false,
				credentialsNeeded: false,
				message: 'This Satellite is blocked. Unblock it on the Satellites page first',
			}
		}
		// Approved before it is pointed here, so it isn't left waiting for approval
		if (state !== 'approved') host.approveClient(clientId)
		steps.finish('approve', null, state === 'approved' ? { text: 'It was already approved', monospace: false } : null)

		config.pinnedServerFingerprint = host.serverFingerprint
		// Never cleared here, as that would weaken a choice made on the satellite
		if (host.encryptionRequired) config.encryptionRequired = true
	} else {
		const label = 'Check it supports encryption'
		if (host.encryptionRequired) {
			steps.start('key', label)
			return {
				ok: false,
				credentialsNeeded: false,
				message: "It doesn't, and Companion requires encryption. Update it to a newer version",
			}
		}
		steps.add('configure', 'Point it at Companion')
		steps.add('connect', 'Wait for it to connect')
		steps.finish('key', label, {
			text: "It doesn't, so its connection won't be encrypted. Update it to encrypt it",
			monospace: false,
		})
	}

	signal.throwIfAborted()
	steps.start('configure', publicKey ? "Point it at Companion, and pin Companion's key" : 'Point it at Companion')
	await api.setConfig(config)
	steps.finish('configure', null, null)

	steps.start('connect', 'Wait for it to connect')
	const addressClientIds = input.satelliteAddresses
		.map((address) => satelliteAddressClientId(address))
		.filter((id) => id !== null)

	// The satellite may still report its old connection, or an error from it, until it has reconnected
	let lastStatus: SatelliteAppStatus | null = null
	const deadline = Date.now() + SATELLITE_SETUP_CONNECT_TIMEOUT_MS
	while (Date.now() < deadline) {
		await sleep(POLL_INTERVAL_MS, signal)

		try {
			lastStatus = await api.status()
		} catch (e) {
			if (signal.aborted) throw e
			// Logged out or refused, eg its session was ended. Retrying won't help
			if (e instanceof SatelliteHttpError && (e.status === 401 || e.status === 403)) throw e
			logger.debug(`Could not read the satellite status: ${stringifyError(e)}`)
			continue
		}

		if (!lastStatus.connected) continue

		if (publicKey) {
			const encryption = lastStatus.encryption
			if (
				encryption?.state === 'encrypted' &&
				encryption.serverFingerprint === host.serverFingerprint &&
				encryption.approved === true
			) {
				steps.finish('connect', null, null)
				return { ok: true, encrypted: true, awaitingApproval: false }
			}
		} else {
			const connection = host.findPlaintextConnection(addressClientIds)
			if (connection) {
				if (connection.approval === 'blocked') {
					return {
						ok: false,
						credentialsNeeded: false,
						message: 'It connected, but its address is blocked. Unblock it on the Satellites page',
					}
				}
				const awaitingApproval = connection.approval === 'pending'
				steps.finish(
					'connect',
					null,
					awaitingApproval ? { text: 'It is waiting to be approved by its address', monospace: false } : null
				)
				return { ok: true, encrypted: false, awaitingApproval }
			}
		}
	}

	const error = lastStatus?.encryption?.error
	if (error) return { ok: false, credentialsNeeded: false, message: describeEncryptionError(error) }
	if (lastStatus && !lastStatus.connected) {
		return {
			ok: false,
			credentialsNeeded: false,
			message: `It didn't connect. Check it can reach Companion at ${input.companionAddress}, or choose another address`,
		}
	}
	return { ok: false, credentialsNeeded: false, message: "It didn't connect to this Companion in time" }
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		if (signal.aborted) return reject(new Error('Cancelled'))
		const timeout = setTimeout(() => {
			signal.removeEventListener('abort', onAbort)
			resolve()
		}, ms)
		const onAbort = () => {
			clearTimeout(timeout)
			reject(new Error('Cancelled'))
		}
		signal.addEventListener('abort', onAbort, { once: true })
	})
}

const READONLY_ACCOUNT_FAILURE: SatelliteSetupResult = {
	ok: false,
	credentialsNeeded: true,
	message: "This account can't change the Satellite's settings. Use an admin account",
}

/** Why a request to the satellite failed, as the user is told */
function failure(api: SatelliteAppApi, e: unknown): SatelliteSetupResult {
	if (e instanceof SatelliteHttpError) {
		switch (e.status) {
			case 401:
				return { ok: false, credentialsNeeded: true, message: 'This Satellite needs a username and password' }
			case 403:
				return READONLY_ACCOUNT_FAILURE
			default:
				return {
					ok: false,
					credentialsNeeded: false,
					message: `The Satellite refused the request: ${e.reason ?? `HTTP ${e.status}`}`,
				}
		}
	}
	return { ok: false, credentialsNeeded: false, message: `Could not reach the Satellite at ${api.host}` }
}

function describeEncryptionError(error: SatelliteAppEncryptionError): string {
	const code = error.code
	if (!isKnownErrorCode(code)) return `The Satellite couldn't connect: ${error.message}`

	switch (code) {
		case 'server-key-mismatch':
			return `The Satellite refused Companion's key: it expected ${error.expectedFingerprint ?? 'another key'}, but was given ${error.receivedFingerprint ?? 'a different one'}`
		case 'no-common-protocol':
			return 'The Satellite and Companion have no encryption protocol in common. Update the Satellite'
		case 'encryption-unavailable':
			return "The Satellite requires encryption, but what it connected to didn't offer it"
		case 'handshake-failed':
			return `The encryption handshake failed: ${error.message}`
		case 'rejected':
			return 'Companion refused the Satellite. Check it is not blocked on the Satellites page'
		default:
			assertNever(code)
			return error.message
	}
}

function isKnownErrorCode(code: string): code is KnownErrorCode {
	return KnownErrorCodeSchema.safeParse(code).success
}
