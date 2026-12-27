import { TRPCClientError } from '@trpc/client'
import { describe, expect, it } from 'vitest'
import { getErrorMessage, isUserError } from '../TRPCErrors.js'

function makeTrpcError(message: string, userError: boolean) {
	return TRPCClientError.from({
		error: {
			message,
			code: -32603,
			data: { code: userError ? 'CONFLICT' : 'INTERNAL_SERVER_ERROR', httpStatus: 500, userError },
		},
	})
}

describe('isUserError', () => {
	it('is true for an error marked by the backend', () => {
		expect(isUserError(makeTrpcError('Image with name "a" already exists', true))).toBe(true)
	})

	it('is false for any other error', () => {
		expect(isUserError(makeTrpcError('Cannot read properties of undefined', false))).toBe(false)
		expect(isUserError(new Error('Cannot read properties of undefined'))).toBe(false)
		expect(isUserError('a string')).toBe(false)
	})
})

describe('getErrorMessage', () => {
	it('gives the message of a user error as is', () => {
		expect(getErrorMessage(makeTrpcError('Image with name "a" already exists', true))).toBe(
			'Image with name "a" already exists'
		)
	})

	it('marks any other error as unexpected', () => {
		expect(getErrorMessage(makeTrpcError('Cannot read properties of undefined', false))).toBe(
			'Unexpected error: Cannot read properties of undefined'
		)
	})
})
