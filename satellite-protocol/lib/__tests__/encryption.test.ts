import { describe, expect, test } from 'vitest'
import {
	chunkSatellitePlaintext,
	encodeSatelliteTcpFrame,
	encodeSatelliteTcpFrameHeader,
	NOISE_TAG_LENGTH,
	SatelliteTcpFrameReader,
} from '../encryption.js'

describe('SatelliteTcpFrameReader', () => {
	test('returns whole messages, across and within pushes', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		const a = encodeSatelliteTcpFrame(new Uint8Array([1, 2, 3]))
		const b = encodeSatelliteTcpFrame(new Uint8Array([4]))
		const data = new Uint8Array([...a, ...b])

		expect(reader.push(data.subarray(0, 1))).toEqual({ messages: [], invalid: false })
		expect(reader.push(data.subarray(1, 4))).toEqual({ messages: [], invalid: false })
		expect(reader.push(data.subarray(4))).toEqual({
			messages: [new Uint8Array([1, 2, 3]), new Uint8Array([4])],
			invalid: false,
		})
	})

	test('returns messages within one push as views, without copying', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		const data = new Uint8Array([
			...encodeSatelliteTcpFrame(new Uint8Array([1, 2])),
			...encodeSatelliteTcpFrame(new Uint8Array([3])),
		])
		const { messages } = reader.push(data)
		expect(messages).toEqual([new Uint8Array([1, 2]), new Uint8Array([3])])
		for (const message of messages) expect(message.buffer).toBe(data.buffer)
	})

	test('assembles a message split over many pushes, with its length split too', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		const message = new Uint8Array(300).map((_, i) => i & 0xff)
		const data = new Uint8Array([...encodeSatelliteTcpFrame(message), ...encodeSatelliteTcpFrame(new Uint8Array([7]))])

		const received: Uint8Array[] = []
		for (let i = 0; i < data.length; i += 7) {
			const result = reader.push(data.slice(i, i + 7))
			expect(result.invalid).toBe(false)
			received.push(...result.messages)
		}
		expect(received).toEqual([message, new Uint8Array([7])])
	})

	test('rejects a length split across pushes when it is too large', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		expect(reader.push(new Uint8Array([0x04]))).toEqual({ messages: [], invalid: false })
		expect(reader.push(new Uint8Array([0x01, 9]))).toEqual({ messages: [], invalid: true })
	})

	test('rejects a 0 length, and reads nothing more', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		expect(reader.push(new Uint8Array([0, 0, 0, 1, 9]))).toEqual({ messages: [], invalid: true })
		expect(reader.push(encodeSatelliteTcpFrame(new Uint8Array([1])))).toEqual({ messages: [], invalid: true })
	})

	test('rejects a message over the limit before it arrives', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		expect(reader.push(new Uint8Array([0x04, 0x01]))).toEqual({ messages: [], invalid: true })
	})

	test('keeps the messages before an invalid frame', () => {
		const reader = new SatelliteTcpFrameReader(1024)
		const data = new Uint8Array([...encodeSatelliteTcpFrame(new Uint8Array([7])), 0, 0])
		expect(reader.push(data)).toEqual({ messages: [new Uint8Array([7])], invalid: true })
	})
})

describe('encodeSatelliteTcpFrame', () => {
	test('rejects an empty or oversized message', () => {
		expect(() => encodeSatelliteTcpFrame(new Uint8Array(0))).toThrow()
		expect(() => encodeSatelliteTcpFrame(new Uint8Array(65536))).toThrow()
	})

	test('is the header followed by the message', () => {
		const message = new Uint8Array(300).fill(9)
		expect(encodeSatelliteTcpFrameHeader(300)).toEqual(new Uint8Array([1, 44]))
		expect(encodeSatelliteTcpFrame(message)).toEqual(new Uint8Array([1, 44, ...message]))
	})
})

describe('chunkSatellitePlaintext', () => {
	test('leaves room for the tag in each message', () => {
		const data = new Uint8Array(2500).map((_, i) => i % 256)
		const chunks = chunkSatellitePlaintext(data, 1024)
		expect(chunks.map((c) => c.length)).toEqual([1024 - NOISE_TAG_LENGTH, 1024 - NOISE_TAG_LENGTH, 484])
		expect(new Uint8Array(chunks.flatMap((c) => [...c]))).toEqual(data)
	})

	test('gives no chunks for no data', () => {
		expect(chunkSatellitePlaintext(new Uint8Array(0), 1024)).toEqual([])
	})
})
