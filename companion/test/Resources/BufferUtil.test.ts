import { describe, expect, test } from 'vitest'
import { uint8ArrayToBase64, uint8ArrayToBuffer } from '../../lib/Resources/BufferUtil.js'
import { withoutNativeUint8ArrayBase64 } from './NativeBase64TestHelpers.js'

describe('uint8ArrayToBuffer', () => {
	test('converts a Uint8Array to a Buffer with the same bytes', () => {
		const arr = new Uint8Array([1, 2, 3, 255])
		const buf = uint8ArrayToBuffer(arr)
		expect(Buffer.isBuffer(buf)).toBe(true)
		expect([...buf]).toEqual([1, 2, 3, 255])
	})

	test('handles an empty array', () => {
		const buf = uint8ArrayToBuffer(new Uint8Array([]))
		expect(buf.length).toBe(0)
	})

	test('handles a Uint8ClampedArray', () => {
		const arr = new Uint8ClampedArray([10, 20, 30])
		const buf = uint8ArrayToBuffer(arr)
		expect([...buf]).toEqual([10, 20, 30])
	})

	test('only covers the bytes of a view with an offset', () => {
		const arr = new Uint8Array([1, 2, 3, 4, 5]).subarray(1, 3)
		expect([...uint8ArrayToBuffer(arr)]).toEqual([2, 3])
	})
})

describe('uint8ArrayToBase64', () => {
	function cases(): void {
		test('encodes a Uint8Array', () => {
			expect(uint8ArrayToBase64(new Uint8Array([104, 105, 33]))).toBe('aGkh')
		})

		test('encodes a Buffer', () => {
			expect(uint8ArrayToBase64(Buffer.from('hi!'))).toBe('aGkh')
		})

		test('encodes a Uint8ClampedArray', () => {
			expect(uint8ArrayToBase64(new Uint8ClampedArray([104, 105, 33]))).toBe('aGkh')
		})

		test('encodes an empty array', () => {
			expect(uint8ArrayToBase64(new Uint8Array([]))).toBe('')
		})

		test('encodes only the bytes of a view with an offset', () => {
			const arr = new Uint8Array([0, 104, 105, 33, 0]).subarray(1, 4)
			expect(uint8ArrayToBase64(arr)).toBe('aGkh')
		})

		test('encodes only the bytes of a Buffer slice of a larger pool', () => {
			const buf = Buffer.from([0, 104, 105, 33, 0]).subarray(1, 4)
			expect(uint8ArrayToBase64(buf)).toBe('aGkh')
		})
	}

	describe('with native base64', () => {
		cases()

		test('matches the native encoding', () => {
			const arr = new Uint8Array(256).map((_, i) => i)
			expect(uint8ArrayToBase64(arr)).toBe(arr.toBase64())
		})
	})

	describe('without native base64 (eg node 22)', () => {
		withoutNativeUint8ArrayBase64()

		test('the native methods really are gone', () => {
			expect(() => new Uint8Array([1]).toBase64()).toThrow()
			expect(() => Buffer.from([1]).toBase64()).toThrow()
		})

		cases()
	})
})
