import classNames from 'classnames'
import { observer } from 'mobx-react-lite'
import { useContext } from 'react'
import type { StatusBadgeTone } from '~/Components/StatusBadge.js'
import { instanceStatusTone } from '~/Instances/List/InstanceStatusHelpers.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'

const TONE_CLASSES: Record<StatusBadgeTone, string> = {
	good: 'bg-tone-good-fill',
	warning: 'bg-tone-warning-fill',
	error: 'bg-tone-error-fill',
	info: 'bg-tone-info-fill',
	neutral: 'bg-tone-neutral-fill',
	disabled: 'bg-tone-neutral-fill opacity-50',
}

/**
 * The state of the connection an action or feedback uses, so a row aimed at a device that is down stands out.
 * Nothing for what isn't a connection, such as internal actions
 */
export const ConnectionStatusDot = observer(function ConnectionStatusDot({
	connectionId,
}: {
	connectionId: string
}): React.JSX.Element | null {
	const { connections, instanceStatuses } = useContext(RootAppStoreContext)

	const info = connections.getInfo(connectionId)
	if (!info) return null

	const status = instanceStatuses.getStatus(connectionId)
	const tone: StatusBadgeTone = info.enabled ? instanceStatusTone(status) : 'disabled'
	const description = info.enabled ? status?.message || status?.level || 'Connecting' : 'Disabled'

	return (
		<span
			className={classNames('inline-block w-1.5 h-1.5 rounded-full align-middle me-1', TONE_CLASSES[tone])}
			title={`Connection: ${description}`}
			data-tone={tone}
		/>
	)
})
