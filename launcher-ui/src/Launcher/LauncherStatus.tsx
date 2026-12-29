import { CircleCheck, Copy, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'
import { LAUNCHER_STATUS_LABELS, type LauncherAppStatus } from '@companion-app/shared/Model/LauncherAppInfo.js'
import { Button } from '~/components/ui/button'

const STATUS_ICONS: Record<LauncherAppStatus, LucideIcon> = {
	starting: LoaderCircle,
	running: CircleCheck,
	error: TriangleAlert,
}

interface LauncherStatusProps {
	status: LauncherAppStatus
	message: string | null
	launchUrl: string | null
}

export function LauncherStatus({ status, message, launchUrl }: LauncherStatusProps): React.JSX.Element {
	const detail = message ?? (status === 'starting' ? 'Waiting for the web server…' : null)
	const StatusIcon = STATUS_ICONS[status]

	return (
		<div className="launcher-status" data-status={status} aria-live="polite">
			<div className="launcher-state">
				<StatusIcon className="launcher-state-icon" aria-hidden="true" />
				{LAUNCHER_STATUS_LABELS[status]}
			</div>

			{launchUrl && (
				<div className="launcher-url">
					<Button variant="link" size="sm" className="font-mono" onClick={() => window.api.send('launcher-open-gui')}>
						{launchUrl}
					</Button>
					<Button
						variant="ghost"
						size="icon-xs"
						title="Copy URL"
						aria-label="Copy URL"
						onClick={() => window.api.send('launcher-copy-url')}
					>
						<Copy />
					</Button>
				</div>
			)}

			{detail && <div className="launcher-status-detail">{detail}</div>}
		</div>
	)
}
