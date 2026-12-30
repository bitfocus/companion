import './StepList.css'
import { faCheck, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import type React from 'react'
import { assertNever } from '~/Resources/util.js'
import { Spinner } from './Spinner.js'

export type StepListItemState = 'pending' | 'active' | 'done' | 'failed'

export interface StepListItem {
	id: string
	label: React.ReactNode
	state: StepListItemState
	/** Shown under the label: why it failed, or what it found */
	detail?: React.ReactNode
	/** Show the detail in the monospace font, eg for a fingerprint */
	detailMonospace?: boolean
	/** Shown on the right, eg how long it took */
	time?: string | null
}

/** A list of the steps of a task, ticked off as they are done */
export function StepList({ steps }: { steps: StepListItem[] }): React.JSX.Element {
	return (
		<ol className="step-list">
			{steps.map((step) => (
				<li key={step.id} className={`step-list-${step.state}`}>
					<span className="step-list-icon">
						<StepIcon state={step.state} />
					</span>
					<span className="step-list-label">{step.label}</span>
					<span className="step-list-time">{step.time}</span>
					{step.detail ? (
						<span className={classNames('step-list-detail', step.detailMonospace && 'font-mono')}>{step.detail}</span>
					) : null}
				</li>
			))}
		</ol>
	)
}

function StepIcon({ state }: { state: StepListItemState }): React.JSX.Element {
	switch (state) {
		case 'pending':
			return <span className="step-list-dot" />
		case 'active':
			return <Spinner size="sm" visuallyHiddenLabel="In progress" />
		case 'done':
			return (
				<>
					<FontAwesomeIcon icon={faCheck} />
					<span className="sr-only">Done</span>
				</>
			)
		case 'failed':
			return (
				<>
					<FontAwesomeIcon icon={faXmark} />
					<span className="sr-only">Failed</span>
				</>
			)
		default:
			assertNever(state)
			return <></>
	}
}
