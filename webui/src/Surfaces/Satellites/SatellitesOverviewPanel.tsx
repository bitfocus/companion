import { faSatelliteDish } from '@fortawesome/free-solid-svg-icons'
import { Link } from '@tanstack/react-router'
import { CopyButton } from '~/Components/CopyButton.js'
import { EditSectionCard } from '~/Components/EditSectionCard.js'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { PanelHeader } from '~/Layout/PanelHeader.js'
import { ConfigFieldRow } from '~/UserConfig/Components/ConfigFieldRows.js'
import { useSatelliteStatusContext } from './SatelliteStatusContext.js'

/** Shown when no satellite client is selected: what clients should pin */
export function SatellitesOverviewPanel(): React.JSX.Element {
	const status = useSatelliteStatusContext()

	return (
		<>
			<PanelHeader icon={faSatelliteDish} title="Satellites">
				{null}
			</PanelHeader>

			<div className="secondary-panel-simple-body p-4 flex flex-col gap-4">
				<EditSectionCard title="This Companion">
					<ConfigFieldRow
						label="Fingerprint"
						htmlFor={null}
						help="An encrypted client shows this when it first connects. Check they match."
					>
						<span className="font-mono text-xs break-all">{status?.serverFingerprint ?? '…'}</span>
						{status && <CopyButton text={status.serverFingerprint} variant="ghost" />}
					</ConfigFieldRow>
				</EditSectionCard>

				<NonIdealState icon={faSatelliteDish}>
					<p className="mb-1">Select a satellite client to see its surfaces, and approve or block it.</p>
					<p className="text-sm text-muted mb-0">
						Whether unencrypted clients are allowed is chosen in{' '}
						<Link to="/settings/protocols/$protocolId" params={{ protocolId: 'satellite' }}>
							Settings
						</Link>
						.
					</p>
				</NonIdealState>
			</div>
		</>
	)
}
