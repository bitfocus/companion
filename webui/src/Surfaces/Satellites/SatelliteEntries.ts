import type {
	SatelliteClientApproval,
	SatelliteClientIdType,
	SatelliteConnectionInfo,
	SatelliteKnownClient,
	SatelliteStatus,
} from '@companion-app/shared/Model/Satellite.js'
import type { StatusBadgeTone } from '~/Components/StatusBadge.js'
import { assertNever } from '~/Resources/util.js'

/** A satellite client as listed: one per key or address, or one per connection that has neither yet */
export interface SatelliteEntry {
	/** The client id, or `connection-<id>` for a connection without one */
	id: string
	clientId: string | null
	/** Null for a connection without a client id */
	type: SatelliteClientIdType | null
	fingerprint: string | null
	/** Null when it doesn't need approving */
	approval: SatelliteClientApproval | null
	connections: SatelliteConnectionInfo[]
	known: SatelliteKnownClient | null
}

/** Merge the connections and the known clients into the list shown: pending first, then connected, then offline */
export function buildSatelliteEntries(status: SatelliteStatus): SatelliteEntry[] {
	const byId = new Map<string, SatelliteEntry>()
	const unidentified: SatelliteEntry[] = []

	for (const connection of status.connections) {
		if (!connection.clientId) {
			unidentified.push({
				id: satelliteEntryIdForConnection(connection),
				clientId: null,
				type: null,
				fingerprint: null,
				approval: null,
				connections: [connection],
				known: null,
			})
			continue
		}

		const entry = byId.get(connection.clientId)
		if (entry) {
			entry.connections.push(connection)
		} else {
			byId.set(connection.clientId, {
				id: connection.clientId,
				clientId: connection.clientId,
				type: connection.encryption === 'encrypted' ? 'key' : 'address',
				fingerprint: connection.fingerprint,
				approval: connection.approval,
				connections: [connection],
				known: null,
			})
		}
	}

	for (const known of status.knownClients) {
		const entry = byId.get(known.clientId)
		if (entry) {
			entry.known = known
			entry.approval = known.state
		} else {
			byId.set(known.clientId, {
				id: known.clientId,
				clientId: known.clientId,
				type: known.type,
				fingerprint: known.fingerprint,
				approval: known.state,
				connections: [],
				known,
			})
		}
	}

	const entries = [...byId.values(), ...unidentified]
	return entries.sort((a, b) => sortGroup(a) - sortGroup(b) || sortTime(b) - sortTime(a))
}

function sortGroup(entry: SatelliteEntry): number {
	if (entry.approval === 'pending') return 0
	if (entry.connections.length > 0) return 1
	return 2
}

/** Newest first: when it connected, or was last seen */
function sortTime(entry: SatelliteEntry): number {
	if (entry.connections.length > 0) return Math.max(...entry.connections.map((c) => c.connectedAt))
	return entry.known?.lastSeen ?? 0
}

/** How many clients are waiting for the user to approve them */
export function countPendingSatellites(status: SatelliteStatus | null): number {
	if (!status) return 0
	return buildSatelliteEntries(status).filter((entry) => entry.approval === 'pending').length
}

/** The id of the entry a connection is listed under */
export function satelliteEntryIdForConnection(connection: SatelliteConnectionInfo): string {
	return connection.clientId ?? `connection-${connection.id}`
}

/** Where the client is, or was last seen */
export function satelliteEntryAddress(entry: SatelliteEntry): string {
	return entry.connections[0]?.remoteAddress ?? entry.known?.lastAddress ?? 'Unknown address'
}

export interface SatelliteStatusDescription {
	tone: StatusBadgeTone
	label: string
	title: string | undefined
}

/**
 * Whether a satellite client is encrypted, and approved. While approval is not required, clients are still remembered
 * as approved, so that they stay approved if it is turned on. That is not shown then, as it changes nothing
 */
export function describeSatelliteStatus(entry: SatelliteEntry, approvalRequired: boolean): SatelliteStatusDescription {
	const connected = entry.connections.length > 0
	const withOffline = (tone: StatusBadgeTone, label: string, title: string | undefined): SatelliteStatusDescription =>
		connected ? { tone, label, title } : { tone: 'disabled', label: `${label} · Offline`, title }

	switch (entry.approval) {
		case null:
			return entry.connections.some((c) => c.encryption === 'handshake')
				? { tone: 'info', label: 'Connecting', title: undefined }
				: notEncrypted(connected)
		case 'pending':
			return { tone: 'warning', label: 'Waiting for approval', title: undefined }
		case 'approved':
			if (!approvalRequired) {
				return entry.type === 'key' ? withOffline('good', 'Encrypted', undefined) : notEncrypted(connected)
			}
			return withOffline('good', entry.type === 'address' ? 'Approved by address' : 'Approved', undefined)
		case 'blocked':
			return { tone: 'error', label: 'Blocked', title: undefined }
		default:
			assertNever(entry.approval)
			return { tone: 'neutral', label: 'Unknown', title: undefined }
	}
}

function notEncrypted(connected: boolean): SatelliteStatusDescription {
	return {
		tone: connected ? 'neutral' : 'disabled',
		label: connected ? 'Not encrypted' : 'Not encrypted · Offline',
		title: 'This client is not encrypted, and approval is not required',
	}
}
