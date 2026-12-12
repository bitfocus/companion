import { faRotateRight, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { PuffLoader } from 'react-spinners'
import { Button } from '~/Components/Button.js'
import { useNow } from '~/Hooks/useNow.js'
import { PRIMARY_COLOR } from '~/Resources/Constants.js'
import { formatElapsed } from '~/util/formatElapsed.js'
import './ConnectionLostOverlay.css'

interface FullscreenOverlayProps {
	titleId: string
	title: string
	icon: React.ReactNode
	children: React.ReactNode
}

function FullscreenOverlay({ titleId, title, icon, children }: FullscreenOverlayProps): React.JSX.Element {
	return (
		<div className="fullscreen-overlay" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
			<div className="fullscreen-overlay-card">
				<div className="fullscreen-overlay-header">
					<span className="fullscreen-overlay-icon">{icon}</span>
					<h3 id={titleId}>{title}</h3>
				</div>
				{children}
			</div>
		</div>
	)
}

const TROUBLESHOOTING_STEPS = [
	'Check Companion is still running on the host machine',
	'On a local network, check your Wi-Fi or Ethernet',
	'If you are connecting remotely, check firewall and port settings',
]

export function ConnectionLostOverlay(): React.JSX.Element {
	// The overlay mounts when the connection drops, so this is when it was lost
	const [lostAt] = useState(() => Date.now())
	const now = useNow(1000)

	return (
		<FullscreenOverlay
			titleId="connection-lost-title"
			title="Connection lost"
			icon={<FontAwesomeIcon icon={faTriangleExclamation} className="text-danger" />}
		>
			<p className="fullscreen-overlay-text">
				The Companion server stopped responding. This page will automatically reconnect when the server is available.
			</p>

			<div className="fullscreen-overlay-status" role="status">
				<span className="fullscreen-overlay-status-dot" />
				<span>
					Trying to reach <span className="font-mono">{window.location.host}</span>
				</span>
				<span className="fullscreen-overlay-status-meta">{formatElapsed(now - lostAt)}</span>
			</div>

			<div className="fullscreen-overlay-help">
				<h4>If it doesn't come back</h4>
				<ol>
					{TROUBLESHOOTING_STEPS.map((step) => (
						<li key={step}>{step}</li>
					))}
				</ol>
			</div>

			<div className="fullscreen-overlay-actions">
				<Button color="secondary" onClick={() => window.location.reload()}>
					<FontAwesomeIcon icon={faRotateRight} className="me-2" />
					Reload page
				</Button>
			</div>
		</FullscreenOverlay>
	)
}

export function ConfigImportingOverlay(): React.JSX.Element {
	return (
		<FullscreenOverlay
			titleId="config-importing-title"
			title="Applying configuration"
			icon={<PuffLoader loading={true} size={20} color={PRIMARY_COLOR} />}
		>
			<p className="fullscreen-overlay-text">
				Companion is updating its configuration. This page refreshes on its own when it is done.
			</p>
		</FullscreenOverlay>
	)
}
