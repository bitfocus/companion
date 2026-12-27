import { useCallback, useContext } from 'react'
import { getErrorMessage, logUnexpectedError } from '~/Resources/TRPCErrors.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'

/**
 * Default handling of a failed mutation: show its message as a notification, and log it unless it was an expected
 * failure.
 * @returns a function to build the handler for a call, eg `.catch(handleError('Failed to install module'))`
 */
export function useMutationErrorHandler(): (title: string) => (e: unknown) => void {
	const { notifier } = useContext(RootAppStoreContext)

	return useCallback(
		(title: string) => (e: unknown) => {
			logUnexpectedError(title, e)
			notifier.show(title, getErrorMessage(e))
		},
		[notifier]
	)
}
