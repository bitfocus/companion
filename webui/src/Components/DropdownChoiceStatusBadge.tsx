import { assertNever } from '@companion-app/shared/Util.js'
import type { DropdownChoiceStatus } from './DropdownChoices.js'
import { Spinner } from './Spinner.js'
import { StatusBadge, StatusToneIcon, type StatusBadgeTone } from './StatusBadge.js'

interface DropdownChoiceStatusInfo {
	tone: StatusBadgeTone
	label: string
	/** Hover text */
	title: string
}

function getDropdownChoiceStatusInfo(status: DropdownChoiceStatus): DropdownChoiceStatusInfo {
	switch (status) {
		case 'invalid':
			return { tone: 'error', label: 'Invalid', title: 'This value is not one of the choices' }
		case 'searching':
			return { tone: 'neutral', label: 'Searching', title: 'Searching for the choices' }
		case 'not-found':
			return { tone: 'warning', label: 'Not found', title: 'This value was not found' }
		default:
			assertNever(status)
			return { tone: 'neutral', label: String(status), title: '' }
	}
}

function StatusIndicator({ status }: { status: DropdownChoiceStatus }): React.ReactNode {
	if (status === 'searching') return <Spinner size="sm" className="status-badge-spinner" />
	return <StatusToneIcon tone={getDropdownChoiceStatusInfo(status).tone} />
}

/** The icon of a status, for where a whole badge doesn't fit. Its text is only for screen readers */
export function DropdownChoiceStatusIcon({
	status,
	className,
}: {
	status: DropdownChoiceStatus
	className: string
}): React.JSX.Element {
	const info = getDropdownChoiceStatusInfo(status)
	return (
		<span className={className} title={info.title}>
			<StatusIndicator status={status} />
			<span className="sr-only">{info.label}</span>
		</span>
	)
}

interface DropdownChoiceStatusBadgeProps {
	/** For a field to reference the badge, eg with aria-describedby */
	id?: string
	status: DropdownChoiceStatus
	/** Replaces the status' own text */
	label?: string
	className?: string
}

/** Marks a selected value which is not one of the choices of a dropdown, and why */
export function DropdownChoiceStatusBadge({
	id,
	status,
	label,
	className,
}: DropdownChoiceStatusBadgeProps): React.JSX.Element {
	const info = getDropdownChoiceStatusInfo(status)
	return (
		<StatusBadge
			id={id}
			tone={info.tone}
			title={info.title}
			indicator={<StatusIndicator status={status} />}
			className={className}
		>
			{label ?? info.label}
		</StatusBadge>
	)
}
