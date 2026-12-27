import express from 'express'
import supertest from 'supertest'
import { describe, expect, test } from 'vitest'
import { UserError, type UserErrorKind } from '../../../lib/Resources/UserError.js'
import { RestApiError } from '../../../lib/Service/RestApi/errors.js'
import { restApiErrorHandler } from '../../../lib/Service/RestApi/middleware/errorHandler.js'

/** An app with one route which throws the given error, handled as the REST API does */
function appThrowing(error: Error) {
	const app = express()
	app.post('/test', express.json({ limit: 10 }), () => {
		throw error
	})
	app.use(restApiErrorHandler)
	return app
}

describe('restApiErrorHandler', () => {
	test('responds to a RestApiError with its status, code, message and details', async () => {
		const res = await supertest(appThrowing(RestApiError.badRequest('Bad thing', { field: 'name' })))
			.post('/test')
			.send()

		expect(res.status).toBe(400)
		expect(res.body).toEqual({ error: { code: 'BAD_REQUEST', message: 'Bad thing', details: { field: 'name' } } })
	})

	test.each<[UserErrorKind, number, string]>([
		['bad_request', 400, 'BAD_REQUEST'],
		['forbidden', 403, 'FORBIDDEN'],
		['not_found', 404, 'NOT_FOUND'],
		['conflict', 409, 'CONFLICT'],
		['precondition_failed', 412, 'PRECONDITION_FAILED'],
		['unavailable', 503, 'SERVICE_UNAVAILABLE'],
	])('responds to a %s UserError with %d', async (kind, status, code) => {
		const res = await supertest(appThrowing(new UserError(kind, 'It went wrong')))
			.post('/test')
			.send()

		expect(res.status).toBe(status)
		expect(res.body).toEqual({ error: { code, message: 'It went wrong' } })
	})

	test('responds to a body over the limit with 413', async () => {
		const res = await supertest(appThrowing(new Error('unreachable')))
			.post('/test')
			.send({ text: 'a body longer than the limit' })

		expect(res.status).toBe(413)
		expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE')
	})

	test('hides the message of any other error', async () => {
		const res = await supertest(appThrowing(new Error('Cannot read properties of undefined')))
			.post('/test')
			.send()

		expect(res.status).toBe(500)
		expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } })
	})
})
