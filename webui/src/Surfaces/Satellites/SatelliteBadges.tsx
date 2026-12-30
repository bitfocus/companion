import { StatusBadge } from '~/Components/StatusBadge.js'
import { assertNever } from '~/Resources/util.js'
import type { SatelliteEntry } from './SatelliteEntries.js'

/** Whether a satellite client is encrypted, and approved */
export function SatelliteStatusBadge({ entry }: { entry: SatelliteEntry }): React.JSX.Element {
	const connected = entry.connections.length > 0

	switch (entry.approval) {
		case null:
			return entry.connections.some((c) => c.encryption === 'handshake') ? (
				<StatusBadge tone="info">Connecting</StatusBadge>
			) : (
				<StatusBadge tone="neutral" title="This client is not encrypted, and approval is not required">
					Not encrypted
				</StatusBadge>
			)
		case 'pending':
			return <StatusBadge tone="warning">Waiting for approval</StatusBadge>
		case 'approved': {
			const label = entry.type === 'address' ? 'Approved by address' : 'Approved'
			return connected ? (
				<StatusBadge tone="good">{label}</StatusBadge>
			) : (
				<StatusBadge tone="disabled">{label} · Offline</StatusBadge>
			)
		}
		case 'blocked':
			return <StatusBadge tone="error">Blocked</StatusBadge>
		default:
			assertNever(entry.approval)
			return <StatusBadge tone="neutral">Unknown</StatusBadge>
	}
}
