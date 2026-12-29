import { faSync } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useState } from 'react'
import type { CompanionInputFieldButtonExtended } from '@companion-app/shared/Model/Options.js'
import { Button } from '~/Components/Button.js'
import { getErrorMessage, logUnexpectedError } from '~/Resources/TRPCErrors.js'

interface InstanceConfigButtonFieldProps {
	inputId: string
	definition: CompanionInputFieldButtonExtended
	/** Whether the config panel has unsaved changes */
	isDirty: boolean
	/** Press the button, resolving to an error to show, or null on success */
	press: (fieldId: string) => Promise<void>
}

/** A button of a connection's config, which the module handles while the config panel is open */
export function InstanceConfigButtonField({
	inputId,
	definition,
	isDirty,
	press,
}: InstanceConfigButtonFieldProps): React.JSX.Element {
	const [error, setError] = useState<string | null>(null)

	const fieldId = definition.id
	const doPress = useCallback(() => {
		setError(null)
		press(fieldId).catch((e) => {
			logUnexpectedError('Config button failed:', e)
			setError(getErrorMessage(e))
		})
	}, [press, fieldId])

	const blockedByChanges = definition.disabledWhileDirty && isDirty
	const isRunning = definition.pressState === 'running'

	return (
		<div>
			<Button
				id={inputId}
				color="secondary"
				size="sm"
				disabled={definition.pressState !== 'ready' || blockedByChanges}
				onClick={doPress}
				title={blockedByChanges ? 'Save your changes first' : definition.tooltip}
				aria-label={definition.label}
			>
				{isRunning && <FontAwesomeIcon icon={faSync} spin className="me-1.5" />}
				{definition.label}
			</Button>
			{error && <div className="form-text text-danger">{error}</div>}
		</div>
	)
}
