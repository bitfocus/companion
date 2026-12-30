import { faSync, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import { observer } from 'mobx-react-lite'
import { useContext } from 'react'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { Button } from './Button'
import './LearnButton.css'

interface LearnButtonProps {
	id: string
	disabled: boolean
	doLearn: () => void
	/** Cancel the active learn, if it can be cancelled */
	doCancel: (() => void) | undefined
}

/** For an editor row's header: captures the current values from the device, and can cancel while it runs */
export const LearnButton = observer(function LearnButton({ id, disabled, doLearn, doCancel }: LearnButtonProps) {
	const rootAppStore = useContext(RootAppStoreContext)

	const isActive = rootAppStore.activeLearns.has(id)

	return (
		<Button
			variant="ghost"
			size="sm"
			className="learn-button py-1.5 px-2 me-1"
			disabled={disabled || (isActive && !doCancel)}
			onClick={isActive ? doCancel : doLearn}
			title={isActive ? 'Cancel capturing the current values' : 'Capture the current values from the device'}
			aria-pressed={isActive}
		>
			<span className="labels">
				<span className={classNames({ inactive: isActive })}>
					<FontAwesomeIcon icon={faWandMagicSparkles} className="text-xs me-1.5" />
					Learn
				</span>
				<span className={classNames({ inactive: !isActive })}>
					<FontAwesomeIcon icon={faSync} spin={isActive} className="text-xs me-1.5" />
					Cancel
				</span>
			</span>
		</Button>
	)
})
