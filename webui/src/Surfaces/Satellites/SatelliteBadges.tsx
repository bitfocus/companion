import type { SatelliteConnectionInfo } from '@companion-app/shared/Model/Satellite.js'
import { StatusBadge } from '~/Components/StatusBadge.js'
import { assertNever } from '~/Resources/util.js'

/** Whether a satellite connection is encrypted */
export function SatelliteStatusBadge({ connection }: { connection: SatelliteConnectionInfo }): React.JSX.Element {
	switch (connection.encryption) {
		case 'plaintext':
			return <StatusBadge tone="neutral">Not encrypted</StatusBadge>
		case 'handshake':
			return <StatusBadge tone="info">Connecting</StatusBadge>
		case 'encrypted':
			return <StatusBadge tone="good">Encrypted</StatusBadge>
		default:
			assertNever(connection.encryption)
			return <StatusBadge tone="neutral">Unknown</StatusBadge>
	}
}
