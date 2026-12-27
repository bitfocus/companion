import { EventEmitter } from 'node:events'
import os from 'node:os'
import type * as SentryNode from '@sentry/node'
import { captureException, getIsolationScope } from '@sentry/node'
import { TRPCError } from '@trpc/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import z from 'zod'
import { WEBUI_BUILD_DEV, WEBUI_OUTDATED_MESSAGE } from '@companion-app/shared/WebuiBuildCheck.js'
import { UserError } from '../../lib/Resources/UserError.js'
import {
	computeIsLocalClient,
	createCallerFactory,
	formatTrpcError,
	isWebuiOutdated,
	mergeEventTriggers,
	publicProcedure,
	router,
	throttleIterator,
	toIterable,
} from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

vi.mock('@sentry/node', async (importOriginal) => ({
	...(await importOriginal<typeof SentryNode>()),
	captureException: vi.fn(),
}))

describe('isWebuiOutdated', () => {
	it('accepts the expected build', () => {
		expect(isWebuiOutdated('5.2.0+1-main-abc', '5.2.0+1-main-abc')).toBe(false)
	})

	it('rejects another build', () => {
		expect(isWebuiOutdated('5.2.0+1-main-abc', '5.1.4+1-stable-def')).toBe(true)
	})

	it('rejects a webui which sent no build', () => {
		expect(isWebuiOutdated('5.2.0+1-main-abc', null)).toBe(true)
	})

	it('accepts a dev webui', () => {
		expect(isWebuiOutdated('5.2.0+1-main-abc', WEBUI_BUILD_DEV)).toBe(false)
	})

	it('accepts anything when there is no expected build', () => {
		expect(isWebuiOutdated(null, null)).toBe(false)
		expect(isWebuiOutdated(null, '5.1.4+1-stable-def')).toBe(false)
	})
})

describe('publicProcedure webui build check', () => {
	const run = vi.fn(() => 'ran')
	const testRouter = router({ doThing: publicProcedure.mutation(run) })

	afterEach(() => {
		run.mockClear()
	})

	it('runs calls from a current webui', async () => {
		const caller = testRouter.createCaller(createMockTrpcContext({ webuiOutdated: false }))
		await expect(caller.doThing()).resolves.toBe('ran')
	})

	it('rejects calls from an outdated webui without running them', async () => {
		const caller = testRouter.createCaller(createMockTrpcContext({ webuiOutdated: true }))
		await expect(caller.doThing()).rejects.toMatchObject({
			code: 'PRECONDITION_FAILED',
			message: WEBUI_OUTDATED_MESSAGE,
		})
		expect(run).not.toHaveBeenCalled()
	})
})

describe('computeIsLocalClient', () => {
	afterEach(() => {
		vi.restoreAllMocks()
	})

	function mockInterfaces(addresses: string[]): void {
		vi.spyOn(os, 'networkInterfaces').mockReturnValue({
			eth0: addresses.map((address) => ({
				address,
				netmask: '255.255.255.0',
				family: address.includes(':') ? 'IPv6' : 'IPv4',
				mac: '00:00:00:00:00:00',
				internal: false,
				cidr: null,
			})) as os.NetworkInterfaceInfo[],
		})
	}

	it('returns false for an undefined address', () => {
		expect(computeIsLocalClient(undefined)).toBe(false)
	})

	it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('treats loopback %s as local', (ip) => {
		mockInterfaces([])
		expect(computeIsLocalClient(ip)).toBe(true)
	})

	it('treats an address belonging to a local interface as local', () => {
		mockInterfaces(['192.168.1.50'])
		expect(computeIsLocalClient('192.168.1.50')).toBe(true)
	})

	it('matches the IPv4-mapped IPv6 form against a local interface', () => {
		mockInterfaces(['192.168.1.50'])
		expect(computeIsLocalClient('::ffff:192.168.1.50')).toBe(true)
	})

	it('strips an IPv6 zone id before comparing', () => {
		mockInterfaces(['fe80::1'])
		expect(computeIsLocalClient('fe80::1%eth0')).toBe(true)
	})

	it('returns false for a remote address', () => {
		mockInterfaces(['192.168.1.50'])
		expect(computeIsLocalClient('10.0.0.99')).toBe(false)
	})

	it('returns false when reading the network interfaces throws', () => {
		vi.spyOn(os, 'networkInterfaces').mockImplementation(() => {
			throw new Error('boom')
		})
		expect(computeIsLocalClient('192.168.1.50')).toBe(false)
	})
})

describe('throttleIterator', () => {
	afterEach(() => {
		vi.useRealTimers()
	})

	function setup() {
		vi.useFakeTimers()
		const ee = new EventEmitter<{ value: [number] }>()
		const abort = new AbortController()
		const iterator = throttleIterator(toIterable(ee, 'value', abort.signal), 100)
		return { ee, abort, iterator }
	}

	it('passes on a value straight away, then only the latest of those within the interval', async () => {
		const { ee, iterator } = setup()

		const first = iterator.next()
		ee.emit('value', 1)
		expect(await first).toEqual({ done: false, value: [1] })

		const second = iterator.next()
		ee.emit('value', 2)
		ee.emit('value', 3)
		await vi.advanceTimersByTimeAsync(99)
		ee.emit('value', 4)
		await vi.advanceTimersByTimeAsync(1)
		expect(await second).toEqual({ done: false, value: [4] })

		await iterator.return()
	})

	it('passes on a value straight away once an interval has passed without any', async () => {
		const { ee, iterator } = setup()

		const first = iterator.next()
		ee.emit('value', 1)
		await first
		await vi.advanceTimersByTimeAsync(500)

		const second = iterator.next()
		ee.emit('value', 2)
		expect(await second).toEqual({ done: false, value: [2] })

		await iterator.return()
	})

	it('stops listening once returned', async () => {
		const { ee, iterator } = setup()

		const first = iterator.next()
		ee.emit('value', 1)
		await first
		await iterator.return()

		expect(ee.listenerCount('value')).toBe(0)
	})

	it('ends when the signal aborts', async () => {
		const { ee, abort, iterator } = setup()

		const first = iterator.next()
		abort.abort()
		await expect(first).rejects.toThrow()
		expect(ee.listenerCount('value')).toBe(0)
	})
})

describe('mergeEventTriggers', () => {
	function setup() {
		const a = new EventEmitter<{ change: [id: string] }>()
		const b = new EventEmitter<{ other: [] }>()
		const abort = new AbortController()
		const triggers = mergeEventTriggers(abort.signal, [
			{ ee: a, key: 'change', filter: (id: string) => id === 'mine' },
			{ ee: b, key: 'other' },
		])
		return { a, b, abort, triggers }
	}

	it('yields when any source fires, and skips events the filter rejects', async () => {
		const { a, b, abort, triggers } = setup()

		const first = triggers.next()
		a.emit('change', 'mine')
		expect(await first).toEqual({ done: false, value: [] })

		const second = triggers.next()
		let secondResolved = false
		void second.then(() => {
			secondResolved = true
		})
		a.emit('change', 'not-mine')
		await new Promise((resolve) => setImmediate(resolve))
		expect(secondResolved).toBe(false)

		b.emit('other')
		expect(await second).toEqual({ done: false, value: [] })

		abort.abort()
	})

	it('collapses the triggers which arrive while the consumer is busy into one', async () => {
		const { a, b, abort, triggers } = setup()

		const first = triggers.next()
		a.emit('change', 'mine')
		await first

		// The consumer is busy recomputing, while several events arrive
		a.emit('change', 'mine')
		b.emit('other')
		a.emit('change', 'mine')

		expect(await triggers.next()).toEqual({ done: false, value: [] })

		// Nothing more is queued
		const third = triggers.next()
		let resolved = false
		void third.then(() => {
			resolved = true
		})
		await new Promise((resolve) => setImmediate(resolve))
		expect(resolved).toBe(false)

		abort.abort()
		expect(await third).toEqual({ done: true, value: undefined })
	})

	it('ends and removes its listeners when the signal aborts', async () => {
		const { a, b, abort, triggers } = setup()

		const first = triggers.next()
		abort.abort()

		expect(await first).toEqual({ done: true, value: undefined })
		expect(a.listenerCount('change')).toBe(0)
		expect(b.listenerCount('other')).toBe(0)
	})
})

describe('publicProcedure errors', () => {
	afterEach(() => {
		vi.clearAllMocks()
	})

	const caller = createCallerFactory(
		router({
			userError: publicProcedure.mutation(() => {
				throw new UserError('conflict', 'Image with name "a" already exists')
			}),
			badRequestUserError: publicProcedure.mutation(() => {
				throw new UserError('bad_request', 'No modules found in bundle')
			}),
			bug: publicProcedure.mutation(() => {
				throw new Error('Cannot read properties of undefined')
			}),
			withInput: publicProcedure.input(z.object({ id: z.string() })).mutation(() => null),
			reportsItself: publicProcedure.input(z.object({ id: z.string() })).mutation(() => {
				captureException(new Error('Handled, but worth knowing about'))
			}),
		})
	)(createMockTrpcContext())

	async function getError(call: () => Promise<unknown>): Promise<TRPCError> {
		const err = await call().then(
			() => null,
			(e: unknown) => e
		)
		expect(err).toBeInstanceOf(TRPCError)
		return err as TRPCError
	}

	it('gives a UserError its own code and message, and does not report it', async () => {
		const err = await getError(async () => caller.userError())

		expect(err.code).toBe('CONFLICT')
		expect(err.message).toBe('Image with name "a" already exists')
		expect(captureException).not.toHaveBeenCalled()
	})

	it('does not mistake a bad_request UserError for invalid input', async () => {
		const err = await getError(async () => caller.badRequestUserError())

		expect(err.code).toBe('BAD_REQUEST')
		expect(err.message).toBe('No modules found in bundle')
		expect(captureException).not.toHaveBeenCalled()
	})

	it('reports any other error', async () => {
		const err = await getError(async () => caller.bug())

		expect(err.code).toBe('INTERNAL_SERVER_ERROR')
		expect(captureException).toHaveBeenCalledOnce()
		expect(captureException).toHaveBeenCalledWith(err, expect.anything())
	})

	it('marks a UserError for the client', async () => {
		const userError = await getError(async () => caller.userError())
		const bug = await getError(async () => caller.bug())

		const shape = { message: '', code: 0, data: { code: 'X' } }
		expect(formatTrpcError(shape, userError).data).toEqual({ code: 'X', userError: true })
		expect(formatTrpcError(shape, bug).data).toEqual({ code: 'X', userError: false })
	})

	it('reports invalid input, as an issue for each procedure', async () => {
		const err = await getError(async () => caller.withInput({} as any))

		expect(err.message).toBe('Invalid or malformed input provided for "withInput/mutation"')
		expect(captureException).toHaveBeenCalledOnce()
		expect(captureException).toHaveBeenCalledWith(err, {
			mechanism: expect.anything(),
			captureContext: {
				contexts: { trpc: { procedure_path: 'withInput', procedure_type: 'mutation', input: {} } },
				fingerprint: ['trpc-invalid-input', 'withInput'],
			},
		})
	})

	it('gives a report made by the procedure itself the context of the call', async () => {
		let reportedContext: unknown
		vi.mocked(captureException).mockImplementationOnce(() => {
			reportedContext = getIsolationScope().getScopeData().contexts.trpc
			return ''
		})

		await caller.reportsItself({ id: 'abc' })

		expect(captureException).toHaveBeenCalledOnce()
		expect(reportedContext).toEqual({
			procedure_path: 'reportsItself',
			procedure_type: 'mutation',
			input: { id: 'abc' },
		})
	})

	it('leaves the grouping of any other error to sentry', async () => {
		await getError(async () => caller.bug())

		expect(captureException).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ captureContext: expect.objectContaining({ fingerprint: undefined }) })
		)
	})
})
