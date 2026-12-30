/**
 * What kind of failure a {@link UserError} is. Each maps onto a status code of the transport it is reported over
 */
export type UserErrorKind =
	'bad_request' | 'forbidden' | 'not_found' | 'conflict' | 'precondition_failed' | 'unavailable'

/**
 * An expected failure, caused by what the user asked for or by the environment rather than by a bug: a name that is
 * already taken, an uploaded file that isn't a module bundle, a module store that can't be reached.
 * The message is shown to the user, and these are not reported to Sentry.
 */
export class UserError extends Error {
	readonly kind: UserErrorKind

	constructor(kind: UserErrorKind, message: string) {
		super(message)
		this.name = 'UserError'
		this.kind = kind
	}
}
