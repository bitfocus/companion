import { faLockOpen, faSatelliteDish } from '@fortawesome/free-solid-svg-icons'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import type { SatelliteConnectionInfo } from '@companion-app/shared/Model/Satellite.js'
import { CopyButton } from '~/Components/CopyButton.js'
import { EditSectionCard } from '~/Components/EditSectionCard.js'
import { Note } from '~/Components/Note.js'
import { PanelHeader } from '~/Layout/PanelHeader.js'
import { CloseButton } from '~/Layout/PanelIcons.js'
import { ConfigFieldRow } from '~/UserConfig/Components/ConfigFieldRows.js'
import { SatelliteStatusBadge } from './SatelliteBadges.js'
import { satelliteConnectionApp, satelliteConnectionName } from './SatelliteName.js'

/** A satellite connection: how it is connected, and its surfaces */
export function SatellitePanel({ connection }: { connection: SatelliteConnectionInfo }): React.JSX.Element {
	const navigate = useNavigate()
	const doClose = useCallback(() => void navigate({ to: '/surfaces/satellites' }), [navigate])

	return (
		<>
			<PanelHeader icon={faSatelliteDish} title={satelliteConnectionName(connection)}>
				<CloseButton closeFn={doClose} />
			</PanelHeader>

			<div className="secondary-panel-simple-body p-4 flex flex-col gap-4">
				{connection.encryption === 'plaintext' && (
					<Note tone="neutral" icon={faLockOpen} actions={null}>
						This client is not encrypted, so anyone on the network can see and change what it sends. Update it to a
						version that supports encryption. To refuse unencrypted clients, turn on{' '}
						<Link to="/settings/protocols/$protocolId" params={{ protocolId: 'satellite' }}>
							Require encryption
						</Link>
						.
					</Note>
				)}
				<SatelliteStatusSection connection={connection} />
				<SatelliteSurfacesSection connection={connection} />
			</div>
		</>
	)
}

function SatelliteStatusSection({ connection }: { connection: SatelliteConnectionInfo }) {
	const app = satelliteConnectionApp(connection)

	return (
		<EditSectionCard title="Status" summary={<SatelliteStatusBadge connection={connection} />}>
			{connection.fingerprint && (
				<ConfigFieldRow
					label="Fingerprint"
					htmlFor={null}
					help="The fingerprint of the client's key, which it shows too"
				>
					<span className="font-mono text-xs break-all">{connection.fingerprint}</span>
					<CopyButton text={connection.fingerprint} variant="ghost" />
				</ConfigFieldRow>
			)}
			{app && (
				<ConfigFieldRow label="Application" htmlFor={null} help={null}>
					<span className="break-all">{app}</span>
				</ConfigFieldRow>
			)}
			<ConfigFieldRow label="Address" htmlFor={null} help={null}>
				{connection.remoteAddress ?? 'Unknown'}
			</ConfigFieldRow>
			<ConfigFieldRow label="Connected" htmlFor={null} help={null}>
				{connection.transport === 'tcp' ? 'TCP' : 'WebSocket'}, {new Date(connection.connectedAt).toLocaleString()}
			</ConfigFieldRow>
		</EditSectionCard>
	)
}

function SatelliteSurfacesSection({ connection }: { connection: SatelliteConnectionInfo }) {
	return (
		<EditSectionCard title="Surfaces">
			{connection.surfaces.length === 0 ? (
				<p className="text-sm text-muted mb-0">It has no surfaces.</p>
			) : (
				<div className="flex flex-col min-w-0">
					{connection.surfaces.map((surface) => (
						<span key={surface.deviceId} className="truncate">
							{surface.productName} <span className="text-muted">· {surface.serial}</span>
						</span>
					))}
				</div>
			)}
		</EditSectionCard>
	)
}
