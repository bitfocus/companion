import './SetupSatelliteProgress.css'
import { faCircleCheck, faCircleXmark } from '@fortawesome/free-regular-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useState } from 'react'
import type { SatelliteSetupProgress, SatelliteSetupResult } from '@companion-app/shared/Model/Satellite.js'
import { Spinner } from '~/Components/Spinner.js'
import { StepList, type StepListItem } from '~/Components/StepList.js'

interface SetupSatelliteProgressViewProps {
	name: string
	/** Null until the first update arrives */
	progress: SatelliteSetupProgress | null
}

/** The steps of setting up a satellite app, under a heading saying how it is going */
export function SetupSatelliteProgressView({ name, progress }: SetupSatelliteProgressViewProps): React.JSX.Element {
	const result = progress?.result ?? null
	const route = progress ? `${progress.satelliteAddress} → ${progress.companionAddress}` : ''
	const activeElapsed = useActiveStepElapsed(progress)

	const steps: StepListItem[] = (progress?.steps ?? []).map((step) => ({
		id: step.id,
		label: step.label,
		state: step.state,
		detail: step.detail?.text,
		detailMonospace: step.detail?.monospace,
		time: step.state === 'active' ? formatSeconds(activeElapsed) : formatSeconds(step.durationMs),
	}))

	return (
		<div className="setup-satellite-progress">
			<div className="setup-satellite-progress-heading">
				{!result ? (
					<Spinner className="setup-satellite-progress-spinner" visuallyHiddenLabel="Setting up" />
				) : (
					<FontAwesomeIcon
						icon={result.ok ? faCircleCheck : faCircleXmark}
						className={result.ok ? 'setup-satellite-progress-ok' : 'setup-satellite-progress-failed'}
					/>
				)}
				<h3>{headingText(name, result)}</h3>
				<p>{result?.ok ? resultSummary(result) : route}</p>
			</div>
			<StepList steps={steps} />
		</div>
	)
}

function headingText(name: string, result: SatelliteSetupResult | null): string {
	if (!result) return `Connecting ${name}`
	return result.ok ? `${name} is connected` : `Couldn't set up ${name}`
}

function resultSummary(result: SatelliteSetupResult & { ok: true }): string {
	if (result.encrypted) return "Encrypted and approved, with Companion's key pinned"
	if (result.awaitingApproval) return 'Without encryption. Approve it by its address on the Satellites page'
	return 'Without encryption. Update it to encrypt its connection'
}

/** Whole seconds, from one second up */
function formatSeconds(ms: number | null): string | null {
	return ms !== null && ms >= 1000 ? `${Math.floor(ms / 1000)}s` : null
}

/** How long the step in progress has been going, timed here as the clocks may differ */
function useActiveStepElapsed(progress: SatelliteSetupProgress | null): number | null {
	const activeId = progress?.steps.find((step) => step.state === 'active')?.id ?? null
	const [since, setSince] = useState<{ id: string; at: number } | null>(null)
	const [now, setNow] = useState(() => Date.now())

	useEffect(() => {
		setSince(activeId ? { id: activeId, at: Date.now() } : null)
		if (!activeId) return
		const interval = setInterval(() => setNow(Date.now()), 1000)
		return () => clearInterval(interval)
	}, [activeId])

	return since && since.id === activeId ? Math.max(0, now - since.at) : null
}
