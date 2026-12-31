import { assertNever } from '@companion-app/shared/Util.js'
import { InvalidValuesError, type UserError } from '../../Resources/UserError.js'

/**
 * Custom error class for REST API errors with HTTP status codes and error codes.
 */
export class RestApiError extends Error {
	readonly statusCode: number
	readonly code: string
	readonly details?: unknown

	constructor(statusCode: number, code: string, message: string, details?: unknown) {
		super(message)
		this.name = 'RestApiError'
		this.statusCode = statusCode
		this.code = code
		this.details = details
	}

	static notFound(message = 'Resource not found'): RestApiError {
		return new RestApiError(404, 'NOT_FOUND', message)
	}

	static badRequest(message: string, details?: unknown): RestApiError {
		return new RestApiError(400, 'BAD_REQUEST', message, details)
	}

	static conflict(message: string): RestApiError {
		return new RestApiError(409, 'CONFLICT', message)
	}

	static forbidden(message = 'Forbidden'): RestApiError {
		return new RestApiError(403, 'FORBIDDEN', message)
	}

	static unauthorized(message = 'Unauthorized'): RestApiError {
		return new RestApiError(401, 'UNAUTHORIZED', message)
	}

	static payloadTooLarge(message = 'Request body is too large'): RestApiError {
		return new RestApiError(413, 'PAYLOAD_TOO_LARGE', message)
	}

	static unsupportedMediaType(message: string): RestApiError {
		return new RestApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message)
	}

	static unprocessable(message: string, details?: unknown): RestApiError {
		return new RestApiError(422, 'UNPROCESSABLE_ENTITY', message, details)
	}

	/** The response for an expected failure thrown from below the REST layer */
	static fromUserError(e: UserError): RestApiError {
		switch (e.kind) {
			case 'bad_request':
				return RestApiError.badRequest(e.message)
			case 'unprocessable':
				return RestApiError.unprocessable(e.message, e instanceof InvalidValuesError ? e.details : undefined)
			case 'forbidden':
				return RestApiError.forbidden(e.message)
			case 'not_found':
				return RestApiError.notFound(e.message)
			case 'conflict':
				return RestApiError.conflict(e.message)
			case 'precondition_failed':
				return new RestApiError(412, 'PRECONDITION_FAILED', e.message)
			case 'unavailable':
				return new RestApiError(503, 'SERVICE_UNAVAILABLE', e.message)
			default:
				assertNever(e.kind)
				return new RestApiError(500, 'INTERNAL_ERROR', e.message)
		}
	}
}
