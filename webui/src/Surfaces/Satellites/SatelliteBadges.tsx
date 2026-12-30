import { StatusBadge } from '~/Components/StatusBadge.js'
import { describeSatelliteStatus, type SatelliteEntry } from './SatelliteEntries.js'
import { useSatelliteStatusContext } from './SatelliteStatusContext.js'

export function SatelliteStatusBadge({ entry }: { entry: SatelliteEntry }): React.JSX.Element {
	const approvalRequired = !!useSatelliteStatusContext()?.approvalRequired
	const { tone, label, title } = describeSatelliteStatus(entry, approvalRequired)
	return (
		<StatusBadge tone={tone} title={title}>
			{label}
		</StatusBadge>
	)
}
