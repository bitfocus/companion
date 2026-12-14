import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import workerPool from 'workerpool'
import type { SomeButtonGraphicsDrawElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import {
	collectDrawnTexts,
	execWithStallTimeout,
	RenderTaskStalledError,
	stringifyDrawStyleForLog,
} from '../../lib/Graphics/RenderTaskTimeout.js'

const THREAD_PATH = path.join(import.meta.dirname, 'helpers/StallingThread.mjs')

describe('execWithStallTimeout', () => {
	let pool: ReturnType<typeof workerPool.pool> | undefined

	afterEach(async () => {
		await pool?.terminate(true)
		pool = undefined
	})

	test('resolves with the result of a task', async () => {
		pool = workerPool.pool(THREAD_PATH, { minWorkers: 1, maxWorkers: 1, workerType: 'thread' })

		await expect(execWithStallTimeout(pool, 'add', [1, 2], 1000)).resolves.toBe(3)
	})

	test('rejects a stalled task, and replaces its thread', async () => {
		pool = workerPool.pool(THREAD_PATH, {
			minWorkers: 1,
			maxWorkers: 1,
			workerType: 'thread',
			workerTerminateTimeout: 100,
		})

		await expect(execWithStallTimeout(pool, 'stall', [], 200)).rejects.toBeInstanceOf(RenderTaskStalledError)

		// With only one thread, this can only run once the stalled one has been replaced
		await expect(execWithStallTimeout(pool, 'add', [2, 3], 5000)).resolves.toBe(5)
	})

	test("doesn't count time waiting for a free thread", async () => {
		pool = workerPool.pool(THREAD_PATH, {
			minWorkers: 1,
			maxWorkers: 1,
			workerType: 'thread',
			workerTerminateTimeout: 100,
		})

		const stalled = execWithStallTimeout(pool, 'stall', [], 300)
		// Queued behind the stalled task for longer than its own timeout
		const queued = execWithStallTimeout(pool, 'add', [1, 1], 200)

		await expect(stalled).rejects.toBeInstanceOf(RenderTaskStalledError)
		await expect(queued).resolves.toBe(2)
	})

	test("doesn't count a task as stalled when the main thread was blocked until after its timeout", async () => {
		pool = workerPool.pool(THREAD_PATH, { minWorkers: 1, maxWorkers: 1, workerType: 'thread' })
		// Start the thread first, so that only the task is timed
		await execWithStallTimeout(pool, 'add', [1, 1], 1000)

		const task = execWithStallTimeout(pool, 'busy', [10], 50)
		// From before the thread replies until after the timeout, so that the timer is due before the reply is handled
		setImmediate(() => {
			const start = Date.now()
			while (Date.now() - start < 200) {
				// Busy
			}
		})

		await expect(task).resolves.toBe(10)
	})

	test("doesn't count time waiting for a new thread to start up", async () => {
		pool = workerPool.pool(THREAD_PATH, {
			minWorkers: 0,
			maxWorkers: 1,
			workerType: 'thread',
			workerThreadOpts: { workerData: { bootDelayMs: 500 } },
			workerReadyTimeout: 5000,
		})

		await expect(execWithStallTimeout(pool, 'add', [1, 2], 200)).resolves.toBe(3)
	})

	test("rejects a task as terminated, so that it is run again, when its thread doesn't start up in time", async () => {
		pool = workerPool.pool(THREAD_PATH, {
			minWorkers: 0,
			maxWorkers: 1,
			workerType: 'thread',
			workerThreadOpts: { workerData: { bootDelayMs: 1000 } },
			workerReadyTimeout: 200,
			workerTerminateTimeout: 100,
		})

		await expect(execWithStallTimeout(pool, 'add', [1, 2], 5000)).rejects.toBeInstanceOf(workerPool.TerminateError)
	})
})

describe('stringifyDrawStyleForLog', () => {
	test('keeps text, and leaves out images and binary data', () => {
		const image = `data:image/png;base64,${'A'.repeat(5000)}`
		const result = JSON.parse(
			stringifyDrawStyleForLog({
				elements: [
					{ type: 'text', text: 'Hello 👋' },
					{ type: 'image', base64Image: image },
				],
				buffer: new Uint8Array(64),
				map: new Map([['a', 1]]),
				set: new Set(['b']),
			})
		)

		expect(result).toEqual({
			elements: [
				{ type: 'text', text: 'Hello 👋' },
				{ type: 'image', base64Image: `<${image.length} chars: ${image.slice(0, 40)}…>` },
			],
			buffer: '<64 bytes>',
			map: { a: 1 },
			set: ['b'],
		})
	})
})

describe('collectDrawnTexts', () => {
	test('collects the text elements, including those in groups', () => {
		// Only the fields it reads
		const elements: any[] = [
			{ type: 'text', text: 'Top', font: 'companion-sans', weight: 'bold', fontsize: 14 },
			{ type: 'box' },
			{
				type: 'group',
				children: [
					{ type: 'image' },
					{ type: 'text', text: 'ภาษาไทย', font: 'companion-mono', weight: 'normal', fontsize: 10 },
				],
			},
		]

		expect(collectDrawnTexts(elements as SomeButtonGraphicsDrawElement[])).toEqual([
			{ text: 'Top', font: 'companion-sans', weight: 'bold', fontsize: 14 },
			{ text: 'ภาษาไทย', font: 'companion-mono', weight: 'normal', fontsize: 10 },
		])
	})
})
