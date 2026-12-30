import { faSatelliteDish } from '@fortawesome/free-solid-svg-icons'
import { useNavigate } from '@tanstack/react-router'
import classNames from 'classnames'
import { useCallback } from 'react'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { useActivateOnKey } from '~/Hooks/useActivateOnKey.js'
import { SatelliteStatusBadge } from './SatelliteBadges.js'
import { satelliteEntryAddress, type SatelliteEntry } from './SatelliteEntries.js'
import { satelliteEntryName } from './SatelliteName.js'

/** The satellite clients that are connected, or have been approved or blocked */
export function SatellitesList({
	entries,
	selectedId,
}: {
	entries: SatelliteEntry[] | null
	selectedId: string | null
}): React.JSX.Element | null {
	if (!entries) return null
	if (entries.length === 0) {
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
			{entries.map((entry) => (
				<SatelliteRow key={entry.id} entry={entry} isSelected={entry.id === selectedId} />
			))}
		</>
	)
}

function SatelliteRow({ entry, isSelected }: { entry: SatelliteEntry; isSelected: boolean }) {
	const navigate = useNavigate()
	const doSelect = useCallback(() => {
		void navigate(
			isSelected
				? { to: '/surfaces/satellites' }
				: { to: '/surfaces/satellites/$satelliteId', params: { satelliteId: entry.id } }
		)
	}, [navigate, isSelected, entry.id])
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
				<b className="truncate">{satelliteEntryName(entry)}</b>
				<span className="truncate text-muted text-sm">{describeEntry(entry)}</span>
			</div>

			<SatelliteStatusBadge entry={entry} />
		</div>
	)
}

/** The surfaces it has, or would add, in a few words */
function describeEntry(entry: SatelliteEntry): string {
	const surfaces = entry.connections.flatMap((c) => c.surfaces)
	const attempted = entry.connections.flatMap((c) => c.attemptedSurfaces)
	const parts: string[] = []
	const address = satelliteEntryAddress(entry)
	if (satelliteEntryName(entry) !== address) parts.push(address)
	if (entry.fingerprint) parts.push(entry.fingerprint.slice(0, 11))
	else if (entry.type === 'address') parts.push('Not encrypted')
	if (surfaces.length > 0) {
		parts.push(surfaces.map((s) => s.productName).join(', '))
	} else if (attempted.length > 0) {
		parts.push(`Wants to add ${attempted.map((s) => s.productName).join(', ')}`)
	} else if (entry.connections.length === 0) {
		parts.push(`Last seen ${new Date(entry.known?.lastSeen ?? 0).toLocaleString()}`)
	} else {
		parts.push('No surfaces')
	}
	return parts.join(' · ')
}
