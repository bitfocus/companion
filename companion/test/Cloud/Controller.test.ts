import { initTRPC } from '@trpc/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { CloudController } from '../../lib/Cloud/Controller.js'
import type { TrpcContext } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

vi.mock('node-machine-id', () => ({ default: { machineIdSync: () => 'machine-id' } }))
vi.mock('socketcluster-client', () => ({ default: { create: vi.fn() } }))

const t = initTRPC.context<TrpcContext>().create()

const REGIONS_URL = '/infrastructure/cloud/regions'
const LOGIN_URL = '/auth/login'
const REFRESH_URL = '/refresh'

const VALID_REGIONS = [
	{ id: 'eu', label: 'Europe', hostname: 'eu.example.com' },
	{ id: 'us', label: 'USA', hostname: 'us.example.com' },
]

function createTableView(initial: Record<string, unknown>) {
	const values = new Map<string, unknown>(Object.entries(initial))
	return {
		values,
		get: vi.fn((id: string) => values.get(id)),
		getOrDefault: vi.fn((id: string, defaultValue: unknown) => {
			if (!values.has(id)) values.set(id, defaultValue)
			return values.get(id)
		}),
		getPrimitiveOrDefault: vi.fn((id: string, defaultValue: unknown) => {
			if (!values.has(id)) values.set(id, defaultValue)
			return values.get(id)
		}),
		set: vi.fn((id: string, value: unknown) => values.set(id, value)),
		setPrimitive: vi.fn((id: string, value: unknown) => values.set(id, value)),
		delete: vi.fn((id: string) => values.delete(id)),
	}
}

type MockResponse = { status: number; body: unknown } | { networkError: true }

function jsonResponse(status: number, body: unknown): MockResponse {
	return { status, body }
}

/** Let any pending fetch handling complete */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 10))
}

function createFetchMock(routes: Record<string, MockResponse>) {
	return vi.fn(async (url: string | URL) => {
		const path = new URL(url).pathname.replace(/^\/v1/, '')
		const route = routes[path]
		if (!route || 'networkError' in route) throw new TypeError('fetch failed')

		const text = typeof route.body === 'string' ? route.body : JSON.stringify(route.body)
		return new Response(text, { status: route.status })
	})
}

describe('CloudController', () => {
	let controller: CloudController | undefined

	beforeEach(() => {
		CloudController.availableRegions = {}
	})

	afterEach(() => {
		controller?.stop()
		controller = undefined
		vi.unstubAllGlobals()
	})

	function setup(
		routes: Record<string, MockResponse>,
		options: { cache?: Record<string, unknown>; auth?: Record<string, unknown> } = {}
	) {
		const fetchMock = createFetchMock(routes)
		vi.stubGlobal('fetch', fetchMock)

		const dbTable = createTableView(options.auth ? { auth: options.auth } : {})
		const cacheTable = createTableView(options.cache ?? {})

		const db: any = {
			getKeyedSchemaTableView: (_name: string, schemas: Record<string, z.ZodType>) => ({
				...dbTable,
				get: vi.fn((id: string) => schemas[id].parse(dbTable.values.get(id))),
			}),
		}
		const cache: any = { defaultTableView: cacheTable }
		const controls: any = { getAllControls: () => new Map() }
		const graphics: any = { on: vi.fn(), getCachedRender: vi.fn() }
		const pageStore: any = { on: vi.fn() }
		const appInfo: any = { machineId: 'companion-id', appBuild: '5.1.0+test' }

		controller = new CloudController(appInfo, db, cache, controls, graphics, pageStore)
		const caller = t.createCallerFactory(controller.createTrpcRouter())(createMockTrpcContext())

		return { controller, caller, fetchMock, cacheTable, dbTable }
	}

	function fetchedPaths(fetchMock: ReturnType<typeof createFetchMock>): string[] {
		return fetchMock.mock.calls.map(([url]) => new URL(url).pathname.replace(/^\/v1/, ''))
	}

	describe('infrastructure refresh', () => {
		it('loads the regions', async () => {
			const { controller, cacheTable } = setup({ [REGIONS_URL]: jsonResponse(200, { regions: VALID_REGIONS }) })

			await vi.waitFor(() => expect(controller.state.regions).toEqual(['eu', 'us']))
			expect(controller.state.discontinued).toBe(false)
			expect(cacheTable.values.get('cloud_servers')).toEqual(VALID_REGIONS)
		})

		it('marks the service as discontinued when the endpoint returns 404', async () => {
			const { controller, cacheTable } = setup(
				{ [REGIONS_URL]: jsonResponse(404, '<html>Not Found</html>') },
				{ cache: { cloud_servers: VALID_REGIONS } }
			)

			// Starts with the cached regions
			expect(controller.state.regions).toEqual(['eu', 'us'])

			await vi.waitFor(() => expect(controller.state.discontinued).toBe(true))
			expect(controller.state.regions).toEqual([])
			expect(controller.state.canActivate).toBe(false)
			expect(cacheTable.values.get('cloud_servers')).toEqual({})
		})

		it('marks the service as discontinued when the endpoint returns 410', async () => {
			const { controller } = setup({ [REGIONS_URL]: jsonResponse(410, { message: 'Gone' }) })

			await vi.waitFor(() => expect(controller.state.discontinued).toBe(true))
		})

		it('marks the service as discontinued when there are no regions', async () => {
			const { controller, cacheTable } = setup(
				{ [REGIONS_URL]: jsonResponse(200, { regions: [] }) },
				{ cache: { cloud_servers: VALID_REGIONS } }
			)

			await vi.waitFor(() => expect(controller.state.discontinued).toBe(true))
			expect(controller.state.regions).toEqual([])
			expect(cacheTable.values.get('cloud_servers')).toEqual({})
		})

		it('marks the service as discontinued when no regions are valid', async () => {
			const { controller } = setup({ [REGIONS_URL]: jsonResponse(200, { regions: [{ id: 'eu' }] }) })

			await vi.waitFor(() => expect(controller.state.discontinued).toBe(true))
		})

		it('keeps the cached regions when the server errors', async () => {
			const { controller, cacheTable, fetchMock } = setup(
				{ [REGIONS_URL]: jsonResponse(502, '<html>Bad Gateway</html>') },
				{ cache: { cloud_servers: VALID_REGIONS } }
			)

			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
			await settle()
			expect(controller.state.discontinued).toBe(false)
			expect(controller.state.regions).toEqual(['eu', 'us'])
			expect(cacheTable.values.get('cloud_servers')).toEqual(VALID_REGIONS)
		})

		it('keeps the cached regions when the server is unreachable', async () => {
			const { controller, fetchMock } = setup(
				{ [REGIONS_URL]: { networkError: true } },
				{ cache: { cloud_servers: VALID_REGIONS } }
			)

			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
			await settle()
			expect(controller.state.discontinued).toBe(false)
			expect(controller.state.regions).toEqual(['eu', 'us'])
		})
	})

	describe('login', () => {
		const regionsOk = { [REGIONS_URL]: jsonResponse(200, { regions: VALID_REGIONS }) }

		it('logs in', async () => {
			const { controller, caller, dbTable } = setup({
				...regionsOk,
				[LOGIN_URL]: jsonResponse(200, { token: 'abc' }),
			})

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state).toMatchObject({
				authenticated: true,
				authenticating: false,
				authenticatedAs: 'user@example.com',
				error: null,
			})
			expect(dbTable.values.get('auth')).toMatchObject({ token: 'abc', user: 'user@example.com' })
		})

		it('reports the message from a rejected login', async () => {
			const { controller, caller } = setup({
				...regionsOk,
				[LOGIN_URL]: jsonResponse(401, { message: 'Wrong password' }),
			})

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state).toMatchObject({ authenticated: false, authenticating: false, error: 'Wrong password' })
		})

		it('reports invalid credentials for a rejected login without a message', async () => {
			const { controller, caller } = setup({ ...regionsOk, [LOGIN_URL]: jsonResponse(401, '') })

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state.error).toBe('Invalid email or password')
		})

		it('reports when the server is unavailable', async () => {
			const { controller, caller } = setup({ ...regionsOk, [LOGIN_URL]: jsonResponse(503, '<html>Down</html>') })

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state.error).toBe('Bitfocus Cloud is currently unavailable (HTTP 503), please try again later')
		})

		it('reports when the server is unreachable', async () => {
			const { controller, caller } = setup({ ...regionsOk, [LOGIN_URL]: { networkError: true } })

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state).toMatchObject({
				authenticated: false,
				authenticating: false,
				error: 'Could not connect to Bitfocus Cloud',
			})
		})

		it('rechecks the infrastructure when the login endpoint is missing', async () => {
			const routes: Record<string, MockResponse> = { ...regionsOk, [LOGIN_URL]: jsonResponse(404, '<html></html>') }
			const { controller, caller, fetchMock } = setup(routes)

			await vi.waitFor(() => expect(controller.state.regions).toEqual(['eu', 'us']))

			// The service is shut down between startup and the login attempt
			routes[REGIONS_URL] = jsonResponse(404, '<html></html>')

			await caller.login({ email: 'user@example.com', password: 'pass' })

			expect(controller.state.error).toBe('Unable to log in, the Bitfocus Cloud login service could not be found')
			await vi.waitFor(() => expect(controller.state.discontinued).toBe(true))
			expect(fetchedPaths(fetchMock)).toEqual([REGIONS_URL, LOGIN_URL, REGIONS_URL])
		})
	})

	describe('token refresh', () => {
		const regionsOk = { [REGIONS_URL]: jsonResponse(200, { regions: VALID_REGIONS }) }
		const auth = { token: 'old-token', user: 'user@example.com', connections: {}, cloudActive: false }

		it('refreshes the token on startup', async () => {
			const { controller, dbTable } = setup(
				{ ...regionsOk, [REFRESH_URL]: jsonResponse(200, { token: 'new-token', customer: { email: 'a@b.c' } }) },
				{ auth }
			)

			await vi.waitFor(() => expect(controller.state.authenticated).toBe(true))
			expect(controller.state).toMatchObject({ authenticating: false, authenticatedAs: 'a@b.c', error: null })
			expect(dbTable.values.get('auth')).toMatchObject({ token: 'new-token' })
		})

		it('asks to login again when the token is rejected', async () => {
			const { controller } = setup({ ...regionsOk, [REFRESH_URL]: jsonResponse(401, { message: 'Expired' }) }, { auth })

			await vi.waitFor(() => expect(controller.state.error).toBe('Cannot refresh login token, please login again.'))
			expect(controller.state).toMatchObject({ authenticated: false, authenticating: false })
		})

		it('reports a missing refresh endpoint', async () => {
			const { controller } = setup({ ...regionsOk, [REFRESH_URL]: jsonResponse(404, '<html></html>') }, { auth })

			await vi.waitFor(() =>
				expect(controller.state.error).toBe(
					'Cannot refresh login token, the Bitfocus Cloud authentication service could not be found'
				)
			)
			expect(controller.state).toMatchObject({ authenticated: false, authenticating: false })
		})

		it('reports when the server is unavailable', async () => {
			const { controller } = setup({ ...regionsOk, [REFRESH_URL]: jsonResponse(500, '<html></html>') }, { auth })

			await vi.waitFor(() =>
				expect(controller.state.error).toBe(
					'Cannot refresh login token, Bitfocus Cloud is currently unavailable (HTTP 500)'
				)
			)
		})

		it('reports when the server is unreachable', async () => {
			const { controller } = setup({ ...regionsOk, [REFRESH_URL]: { networkError: true } }, { auth })

			await vi.waitFor(() => expect(controller.state.error).toBe('Cannot reach authentication/cloud-api server'))
			expect(controller.state).toMatchObject({ authenticated: false, authenticating: false })
		})
	})
})
