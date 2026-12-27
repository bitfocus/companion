import { TRPCClientError } from '@trpc/client'
import type { AppRouter } from './TRPC.js'

/**
 * Whether a failed call was an expected failure (a UserError in the backend), such as a name that is already taken.
 * Its message is written for the user
 */
export function isUserError(e: unknown): e is TRPCClientError<AppRouter> {
	return e instanceof TRPCClientError && (e as TRPCClientError<AppRouter>).data?.userError === true
}

/**
 * The message to show the user for a failed call
 */
export function getErrorMessage(e: unknown): string {
	if (isUserError(e)) return e.message
	return `Unexpected error: ${e instanceof Error ? e.message : String(e)}`
}

/**
 * Log a failed call to the console, unless it was an expected failure. The backend has already reported an
 * unexpected one to Sentry
 */
export function logUnexpectedError(title: string, e: unknown): void {
	if (!isUserError(e)) console.error(title, e)
}
