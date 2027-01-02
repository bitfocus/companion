/**
 * Buffer helpers with no other dependencies, so the module threads can use them without pulling in more.
 * The threads can run on an older node (eg 22), which lacks `Uint8Array.prototype.toBase64`.
 */

export function uint8ArrayToBuffer(arr: Uint8Array | Uint8ClampedArray): Buffer {
	return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
}

/** Base64 encode some bytes, without `Uint8Array.prototype.toBase64` */
export function uint8ArrayToBase64(arr: Uint8Array | Uint8ClampedArray): string {
	const buffer = Buffer.isBuffer(arr) ? arr : uint8ArrayToBuffer(arr)
	return buffer.toString('base64')
}
