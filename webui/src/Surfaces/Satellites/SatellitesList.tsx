import { faSatelliteDish } from '@fortawesome/free-solid-svg-icons'
import { useNavigate } from '@tanstack/react-router'
import classNames from 'classnames'
import { useCallback } from 'react'
import type { SatelliteConnectionInfo } from '@companion-app/shared/Model/Satellite.js'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { useActivateOnKey } from '~/Hooks/useActivateOnKey.js'
import { SatelliteStatusBadge } from './SatelliteBadges.js'
import { satelliteConnectionName } from './SatelliteName.js'

/** The satellite clients that are connected */
export function SatellitesList({
	connections,
	selectedId,
}: {
	connections: SatelliteConnectionInfo[] | null
	selectedId: string | null
}): React.JSX.Element | null {
	if (!connections) return null
	if (connections.length === 0) {
		return (
			<NonIdealState icon={faSatelliteDish}>
				<p className="my-2 text-sm text-muted">
					No satellite clients are connected. Point the Companion Satellite app, or another satellite client, at this
					Companion and it will be listed here.
				</p>
			</NonIdealState>
		)
	}

	return (
		<>
			{connections.map((connection) => (
				<SatelliteRow key={connection.id} connection={connection} isSelected={connection.id === selectedId} />
			))}
		</>
	)
}

function SatelliteRow({ connection, isSelected }: { connection: SatelliteConnectionInfo; isSelected: boolean }) {
	const navigate = useNavigate()
	const doSelect = useCallback(() => {
		void navigate(
			isSelected
				? { to: '/surfaces/satellites' }
				: { to: '/surfaces/satellites/$satelliteId', params: { satelliteId: connection.id } }
		)
	}, [navigate, isSelected, connection.id])
	const doSelectKey = useActivateOnKey(doSelect)

	return (
		<div
			role="button"
			tabIndex={0}
			aria-pressed={isSelected}
			className={classNames(
				'list-row flex flex-row items-center gap-2 py-2 pe-3',
				isSelected ? 'list-row-selected' : 'hover:bg-surface-muted/60'
			)}
			onClick={doSelect}
			onKeyDown={doSelectKey}
		>
			<div className="flex flex-col grow min-w-0">
				<b className="truncate">{satelliteConnectionName(connection)}</b>
				<span className="truncate text-muted text-sm">{describeConnection(connection)}</span>
			</div>

			<SatelliteStatusBadge connection={connection} />
		</div>
	)
}

/** Its address (when named), key and surfaces, in a few words */
function describeConnection(connection: SatelliteConnectionInfo): string {
	const parts: string[] = []
	if (connection.clientInfo.name && connection.remoteAddress) parts.push(connection.remoteAddress)
	if (connection.fingerprint) parts.push(connection.fingerprint.slice(0, 11))
	parts.push(connection.surfaces.length > 0 ? connection.surfaces.map((s) => s.productName).join(', ') : 'No surfaces')
	return parts.join(' · ')
}
