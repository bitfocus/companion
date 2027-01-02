import { afterEach, beforeEach } from 'vitest'

const PROTOTYPE_METHODS = ['toBase64', 'toHex', 'setFromBase64', 'setFromHex'] as const
const STATIC_METHODS = ['fromBase64', 'fromHex'] as const

/**
 * Remove the Uint8Array base64/hex methods for the tests in the current describe block, like node 22 where they don't
 * exist yet. Code which runs in the module threads must not rely on them.
 */
export function withoutNativeUint8ArrayBase64(): void {
	const saved: Array<[object, string, PropertyDescriptor]> = []

	beforeEach(() => {
		const remove = (target: object, name: string) => {
			const descriptor = Object.getOwnPropertyDescriptor(target, name)
			if (!descriptor) return
			saved.push([target, name, descriptor])
			delete (target as Record<string, unknown>)[name]
		}
		for (const name of PROTOTYPE_METHODS) remove(Uint8Array.prototype, name)
		for (const name of STATIC_METHODS) remove(Uint8Array, name)
	})

	afterEach(() => {
		for (const [target, name, descriptor] of saved) Object.defineProperty(target, name, descriptor)
		saved.length = 0
	})
}
