import { describe, expect, test } from 'vitest'
import type {
	SatelliteConnectionInfo,
	SatelliteKnownClient,
	SatelliteStatus,
} from '@companion-app/shared/Model/Satellite.js'
import {
	buildSatelliteEntries,
	countPendingSatellites,
	describeSatelliteStatus,
	satelliteEntryIdForConnection,
} from '../SatelliteEntries.js'
import { satelliteEntryApp, satelliteEntryName } from '../SatelliteName.js'

const KEY_A = `key:${'a'.repeat(64)}`
const KEY_B = `key:${'b'.repeat(64)}`
const KEY_C = `key:${'c'.repeat(64)}`
const ADDRESS = 'address:10.0.0.1'

/** An encrypted connection for a key, a plaintext one for an address, or one in the handshake for null */
function connection(id: string, clientId: string | null, connectedAt: number): SatelliteConnectionInfo {
	const isKey = !!clientId?.startsWith('key:')
	return {
		id,
		transport: 'tcp',
		remoteAddress: '10.0.0.1',
		connectedAt,
		encryption: isKey ? 'encrypted' : clientId ? 'plaintext' : 'handshake',
		clientId,
		fingerprint: isKey ? `fp-${clientId?.[4]}` : null,
		approval: isKey ? 'pending' : null,
		surfaces: [],
		attemptedSurfaces: [],
		clientInfo: { name: null, appName: null, appVersion: null },
	}
}

function known(clientId: string, state: 'approved' | 'blocked', lastSeen: number): SatelliteKnownClient {
	const isKey = clientId.startsWith('key:')
	return {
		clientId,
		type: isKey ? 'key' : 'address',
		fingerprint: isKey ? `fp-${clientId[4]}` : null,
		state,
		firstSeen: 0,
		lastSeen,
		lastAddress: null,
	}
}

function status(connections: SatelliteConnectionInfo[], knownClients: SatelliteKnownClient[]): SatelliteStatus {
	return { serverFingerprint: 'AA', approvalRequired: false, connections, knownClients }
}

describe('buildSatelliteEntries', () => {
	test('a connection in the handshake is its own entry, with no approval', () => {
		const entries = buildSatelliteEntries(status([connection('1', null, 10)], []))
		expect(entries).toEqual([
			{
				id: 'connection-1',
				clientId: null,
				type: null,
				fingerprint: null,
				approval: null,
				connections: [connection('1', null, 10)],
				known: null,
			},
		])
	})

	test('plaintext connections are grouped by address, and an approved address is known', () => {
		const entries = buildSatelliteEntries(
			status([connection('1', ADDRESS, 10), connection('2', ADDRESS, 20)], [known(ADDRESS, 'approved', 5)])
		)
		expect(entries).toHaveLength(1)
		expect(entries[0]).toMatchObject({ id: ADDRESS, type: 'address', fingerprint: null, approval: 'approved' })
		expect(entries[0].connections.map((c) => c.id)).toEqual(['1', '2'])
	})

	test('connections with the same key are grouped, and the known state wins', () => {
		const entries = buildSatelliteEntries(
			status([connection('1', KEY_A, 10), connection('2', KEY_A, 20)], [known(KEY_A, 'approved', 5)])
		)
		expect(entries).toHaveLength(1)
		expect(entries[0].id).toBe(KEY_A)
		expect(entries[0].approval).toBe('approved')
		expect(entries[0].connections.map((c) => c.id)).toEqual(['1', '2'])
		expect(entries[0].known?.state).toBe('approved')
	})

	test('a known client which is not connected is listed', () => {
		const entries = buildSatelliteEntries(status([], [known(KEY_B, 'blocked', 5)]))
		expect(entries).toHaveLength(1)
		expect(entries[0]).toMatchObject({
			id: KEY_B,
			type: 'key',
			approval: 'blocked',
			connections: [],
			fingerprint: 'fp-b',
		})
	})

	test('pending first, then connected, then offline, newest first within each', () => {
		const entries = buildSatelliteEntries(
			status(
				[connection('plain', ADDRESS, 30), connection('1', KEY_A, 20), connection('2', KEY_B, 10)],
				[known(KEY_B, 'approved', 0), known(KEY_C, 'approved', 100)]
			)
		)
		expect(entries.map((e) => e.id)).toEqual([KEY_A, ADDRESS, KEY_B, KEY_C])
	})
})

describe('countPendingSatellites', () => {
	test('counts only pending keys', () => {
		expect(countPendingSatellites(null)).toBe(0)
		expect(
			countPendingSatellites(
				status(
					[
						connection('1', KEY_A, 1),
						connection('2', KEY_A, 2),
						connection('3', KEY_B, 3),
						connection('4', ADDRESS, 4),
					],
					[known(KEY_B, 'approved', 0)]
				)
			)
		).toBe(1)
	})
})

describe('satelliteEntryName and satelliteEntryApp', () => {
	test('use what the client said about itself, else its address', () => {
		const plain = connection('1', KEY_A, 1)
		const named = {
			...plain,
			clientInfo: { name: 'Studio desk', appName: 'Companion Satellite', appVersion: '1.12.0' },
		}
		const [unnamedEntry] = buildSatelliteEntries(status([plain], []))
		const [namedEntry] = buildSatelliteEntries(status([named], []))

		expect(satelliteEntryName(unnamedEntry)).toBe('10.0.0.1')
		expect(satelliteEntryApp(unnamedEntry)).toBeNull()
		expect(satelliteEntryName(namedEntry)).toBe('Studio desk')
		expect(satelliteEntryApp(namedEntry)).toBe('Companion Satellite 1.12.0')
	})
})

describe('satelliteEntryIdForConnection', () => {
	test('is the id of the entry the connection is listed under', () => {
		const connections = [connection('1', KEY_A, 1), connection('2', null, 2)]
		const entries = buildSatelliteEntries(status(connections, []))

		for (const c of connections) {
			expect(entries.find((e) => e.id === satelliteEntryIdForConnection(c))?.connections).toEqual([c])
		}
	})
})

describe('describeSatelliteStatus', () => {
	function entry(connections: SatelliteConnectionInfo[], knownClients: SatelliteKnownClient[]) {
		return buildSatelliteEntries(status(connections, knownClients))[0]
	}
	const label = (e: ReturnType<typeof entry>, approvalRequired: boolean) =>
		describeSatelliteStatus(e, approvalRequired).label

	test('an encrypted client remembered as approved is shown as encrypted while approval is not required', () => {
		const online = entry([connection('1', KEY_A, 10)], [known(KEY_A, 'approved', 10)])
		const offline = entry([], [known(KEY_A, 'approved', 10)])

		expect(label(online, false)).toBe('Encrypted')
		expect(label(offline, false)).toBe('Encrypted · Offline')
		expect(label(online, true)).toBe('Approved')
		expect(label(offline, true)).toBe('Approved · Offline')
	})

	test('a client approved by address is shown as not encrypted while approval is not required', () => {
		const online = entry([connection('1', ADDRESS, 10)], [known(ADDRESS, 'approved', 10)])

		expect(label(online, false)).toBe('Not encrypted')
		expect(label(entry([], [known(ADDRESS, 'approved', 10)]), false)).toBe('Not encrypted · Offline')
		expect(label(online, true)).toBe('Approved by address')
	})

	test('a blocked client is shown as blocked, whether or not approval is required', () => {
		const blocked = entry([], [known(KEY_A, 'blocked', 10)])

		expect(label(blocked, false)).toBe('Blocked')
		expect(label(blocked, true)).toBe('Blocked')
	})
})
