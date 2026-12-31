/**
 * What kind of failure a {@link UserError} is. Each maps onto a status code of the transport it is reported over
 */
export type UserErrorKind =
	'bad_request' | 'unprocessable' | 'forbidden' | 'not_found' | 'conflict' | 'precondition_failed' | 'unavailable'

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

/**
 * Values which were refused, such as the options of a new action. Each problem is keyed by where it is (eg
 * `options.input`, `children.actions.0.definitionId`), so it can be reported against what was sent
 */
export class InvalidValuesError extends UserError {
	readonly details: Record<string, string>

	constructor(message: string, details: Record<string, string>) {
		super('unprocessable', message)
		this.name = 'InvalidValuesError'
		this.details = details
	}
}
