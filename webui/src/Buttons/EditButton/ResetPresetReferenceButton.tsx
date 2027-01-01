import { faRotateLeft } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback } from 'react'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { Button } from '~/Components/Button'
import { trpc, useMutationExt } from '~/Resources/TRPC'

interface ResetPresetReferenceButtonProps {
	location: ControlLocation
}

/** Start a linked preset afresh from its preset, in case what it has been doing has left it in a bad state */
export function ResetPresetReferenceButton({ location }: ResetPresetReferenceButtonProps): React.JSX.Element {
	const resetMutation = useMutationExt(trpc.controls.resetPresetReference.mutationOptions())

	const doReset = useCallback(() => {
		resetMutation.mutateAsync({ location }).catch((e) => {
			console.error(`Reset failed: ${stringifyError(e)}`)
		})
	}, [resetMutation, location])

	return (
		<Button
			className="edit-button-toolbar-action"
			color="secondary"
			size="sm"
			onClick={doReset}
			title="Reset to defaults: start again from the preset, on its first step and with the startup values of its local variables"
		>
			<FontAwesomeIcon icon={faRotateLeft} />
			<span className="edit-button-toolbar-action-label">Reset</span>
		</Button>
	)
}
