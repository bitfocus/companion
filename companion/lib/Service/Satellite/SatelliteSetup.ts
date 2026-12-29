import { z } from 'zod'
import type { SatelliteSetupResult } from '@companion-app/shared/Model/Satellite.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { Logger } from '../../Log/Controller.js'
import { formatSatelliteKeyFingerprintSync, satelliteAddressClientId } from './SatelliteTrustStore.js'

const SATELLITE_TCP_PORT = 16622
const REQUEST_TIMEOUT_MS = 5000
const POLL_INTERVAL_MS = 1000
/** How long to wait for the satellite to connect, once configured */
export const SATELLITE_SETUP_CONNECT_TIMEOUT_MS = 15000

/** The parts of the satellite app's `GET /api/status` used here. `encryption` is missing before Satellite API 1.18.0 */
const SatelliteAppStatusSchema = z.object({
	connected: z.boolean(),
	encryption: z
		.object({
			clientPublicKey: z.string().regex(/^[0-9a-f]{64}$/i),
			state: z.string(),
			serverFingerprint: z.string().nullable(),
			approved: z.boolean().nullable(),
			error: z
				.object({
					code: z.string(),
					message: z.string(),
					expectedFingerprint: z.string().optional(),
					receivedFingerprint: z.string().optional(),
				})
				.nullable(),
		})
		.optional(),
})
type SatelliteAppStatus = z.infer<typeof SatelliteAppStatusSchema>
type SatelliteAppEncryptionError = NonNullable<NonNullable<SatelliteAppStatus['encryption']>['error']>

const KNOWN_ERROR_CODES = [
	'server-key-mismatch',
	'no-common-protocol',
	'encryption-unavailable',
	'handshake-failed',
	'rejected',
] as const
type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number]

export interface SatelliteSetupInput {
	/** The address and port of the satellite app's http api */
	satelliteAddress: string
	satellitePort: number
	/** The addresses the satellite announced, to recognise its connection when it isn't encrypted */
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

/**
 * Point a satellite app at this Companion, through its http api, and wait for it to connect.
 * One that supports encryption is approved, and has Companion's key pinned so that it can only connect encrypted.
 */
export async function setupSatellite(
	logger: Logger,
	host: SatelliteSetupHost,
	input: SatelliteSetupInput
): Promise<SatelliteSetupResult> {
	const baseUrl = new URL('http://localhost/api/')
	baseUrl.hostname = input.satelliteAddress
	baseUrl.port = input.satellitePort.toString()

	logger.info(`Setting up satellite at ${baseUrl.host} to connect to ${input.companionAddress}:${SATELLITE_TCP_PORT}`)

	let initialStatus: SatelliteAppStatus
	try {
		initialStatus = await fetchStatus(baseUrl)
	} catch (e) {
		logger.warn(`Could not read the satellite status: ${stringifyError(e)}`)
		return { ok: false, message: `Could not reach the Satellite at ${baseUrl.host}` }
	}

	const config: Record<string, unknown> = {
		protocol: 'tcp',
		host: input.companionAddress,
		port: SATELLITE_TCP_PORT,
	}

	const publicKey = initialStatus.encryption?.clientPublicKey.toLowerCase() ?? null
	if (publicKey) {
		const fingerprint = formatSatelliteKeyFingerprintSync(Buffer.from(publicKey, 'hex'))
		if (input.announcedFingerprint !== null && input.announcedFingerprint !== fingerprint) {
			return {
				ok: false,
				message: `The Satellite's key (${fingerprint}) doesn't match the one it announced (${input.announcedFingerprint})`,
			}
		}

		const clientId = `key:${publicKey}`
		const state = host.getClientState(clientId)
		if (state === 'blocked') {
			return { ok: false, message: 'This Satellite is blocked. Unblock it on the Satellites page first' }
		}
		// Approved before it is pointed here, so it isn't left waiting for approval
		if (state !== 'approved') host.approveClient(clientId)

		config.pinnedServerFingerprint = host.serverFingerprint
		// Never cleared here, as that would weaken a choice made on the satellite
		if (host.encryptionRequired) config.encryptionRequired = true
	} else if (host.encryptionRequired) {
		return {
			ok: false,
			message: "This Satellite doesn't support encryption, which Companion requires. Update it to a newer version",
		}
	}

	try {
		const res = await fetch(new URL('config', baseUrl), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(config),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		})
		if (!res.ok) {
			const text = await res.text().catch(() => '')
			return { ok: false, message: `The Satellite refused the configuration: ${text || res.statusText}` }
		}
	} catch (e) {
		logger.warn(`Could not configure the satellite: ${stringifyError(e)}`)
		return { ok: false, message: `Could not reach the Satellite at ${baseUrl.host}` }
	}

	const addressClientIds = input.satelliteAddresses
		.map((address) => satelliteAddressClientId(address))
		.filter((id) => id !== null)

	// The satellite may still report its old connection, or an error from it, until it has reconnected
	let lastStatus: SatelliteAppStatus | null = null
	const deadline = Date.now() + SATELLITE_SETUP_CONNECT_TIMEOUT_MS
	while (Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))

		try {
			lastStatus = await fetchStatus(baseUrl)
		} catch (e) {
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
				return { ok: true, encrypted: true, awaitingApproval: false }
			}
		} else {
			const connection = host.findPlaintextConnection(addressClientIds)
			if (connection) return { ok: true, encrypted: false, awaitingApproval: connection.approval === 'pending' }
		}
	}

	const error = lastStatus?.encryption?.error
	if (error) return { ok: false, message: describeEncryptionError(error) }
	if (lastStatus && !lastStatus.connected) {
		return {
			ok: false,
			message: `The Satellite didn't connect. Check it can reach Companion at ${input.companionAddress}, or choose another address`,
		}
	}
	return { ok: false, message: "The Satellite didn't connect to this Companion in time" }
}

async function fetchStatus(baseUrl: URL): Promise<SatelliteAppStatus> {
	const res = await fetch(new URL('status', baseUrl), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	return SatelliteAppStatusSchema.parse(await res.json())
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
	return (KNOWN_ERROR_CODES as readonly string[]).includes(code)
}
