import { useState } from 'react'
import { useNow } from '~/Hooks/useNow.js'
import { formatElapsed } from '~/util/formatElapsed.js'
import './ConnectionStatusLine.css'

/** "Trying to reach host:port" with a live dot and how long it has been trying, counted from when this mounts */
export function ConnectionStatusLine(): React.JSX.Element {
	const [startedAt] = useState(() => Date.now())
	const now = useNow(1000)

	return (
		<div className="connection-status-line">
			<span className="connection-status-line-dot" />
			{/* Only the message is the live region, so the ticking timer is not announced every second */}
			<span role="status">
				Trying to reach <span className="font-mono">{window.location.host}</span>
			</span>
			<span className="connection-status-line-elapsed">{formatElapsed(now - startedAt)}</span>
		</div>
	)
}
