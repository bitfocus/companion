import dgram from 'node:dgram'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { OscMetaArgumentInput } from '@companion-app/osc'
import { writeOscMessage } from '@companion-app/osc/codec'
import { exprVal } from '@companion-app/shared/Model/Options.js'
import type { ControlButtonLayered } from '../../lib/Controls/ControlTypes/Button/Layered.js'
import { createTestApp, getFreeUdpPort, type TestApp } from './TestApp.js'

// Booting the application takes a few seconds, so the default timeouts are too tight
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

function encodeOscMessage(address: string, args: OscMetaArgumentInput[]): Uint8Array {
	return writeOscMessage({ address, args }, { strictTypes: true })
}

describe('osc api service over a real udp socket', () => {
	let app: TestApp
	let socket: dgram.Socket
	let port: number

	beforeEach(async () => {
		app = await createTestApp({ configDir: null, extraModulePath: null })

		port = await getFreeUdpPort()
		app.registry.userconfig.setKey('osc_listen_port', port)
		app.registry.userconfig.setKey('osc_enabled', true)

		socket = dgram.createSocket('udp4')
	})
	afterEach(async () => {
		// beforeEach may have failed before assigning either handle; guard both, and make sure the app is
		// always closed even if closing the socket throws
		try {
			socket?.close()
		} finally {
			await app?.close()
		}
	})

	/** The service binds on a userconfig fanout tick, so keep sending until the effect is observed */
	async function sendUntil(message: Uint8Array, assertion: () => void): Promise<void> {
		await vi.waitFor(
			() => {
				socket.send(message, port, '127.0.0.1')
				assertion()
			},
			{ timeout: 5000, interval: 200 }
		)
	}

	test('a custom variable can be set over osc', async () => {
		app.createCustomVariable('osc_var', 'initial')

		await sendUntil(encodeOscMessage('/custom-variable/osc_var/value', [{ type: 's', value: 'hello-osc' }]), () => {
			expect(app.getCustomVariableValue('osc_var')).toBe('hello-osc')
		})
	})

	test('a button can be pressed by location over osc', async () => {
		app.createCustomVariable('osc_press', 'initial')

		const controlId = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		app.addInternalAction(controlId, 'custom_variable_set_value', {
			name: exprVal('osc_press'),
			create: exprVal(false),
			value: exprVal('pressed via osc'),
		})

		await sendUntil(encodeOscMessage('/location/1/1/1/press', []), () => {
			expect(app.getCustomVariableValue('osc_press')).toBe('pressed via osc')
		})
	})

	test('button style can be changed over osc once enabled in the button options', async () => {
		const controlId = app.createButton({ pageNumber: 1, row: 1, column: 2 })
		const control = app.registry.controls.getControl(controlId) as ControlButtonLayered
		control.optionsSetField({ key: 'canModifyStyleInApis', value: true })

		await sendUntil(encodeOscMessage('/location/1/1/2/style/text', [{ type: 's', value: 'via osc' }]), () => {
			expect(control.drawing.tree.getElementById('text0')).toMatchObject({
				text: { isExpression: false, value: 'via osc' },
			})
		})
	})

	test('malformed packets are dropped without stopping the service', async () => {
		app.createCustomVariable('osc_var', 'initial')

		for (const bad of ['', '/x', '/x\0\0,i\0\0', 'garbage']) socket.send(Buffer.from(bad), port, '127.0.0.1')

		await sendUntil(encodeOscMessage('/custom-variable/osc_var/value', [{ type: 's', value: 'still running' }]), () => {
			expect(app.getCustomVariableValue('osc_var')).toBe('still running')
		})
	})

	test('a failed send does not stop the osc sender', async () => {
		const received: Buffer[] = []
		const receiver = dgram.createSocket('udp4')
		receiver.on('message', (msg) => received.push(msg))
		const receiverPort = await getFreeUdpPort()
		await new Promise<void>((resolve) => receiver.bind(receiverPort, '127.0.0.1', resolve))

		try {
			const sender = app.registry.services.oscSender
			sender.send('127.0.0.1', receiverPort, '/before', [])
			await vi.waitFor(() => expect(received).toHaveLength(1))

			// An unresolvable host, and an invalid packet
			sender.send('nonexistent.invalid', receiverPort, '/x', [])
			sender.send('127.0.0.1', receiverPort, 'no-leading-slash', [])
			await new Promise((resolve) => setTimeout(resolve, 500))

			sender.send('127.0.0.1', receiverPort, '/after', [])
			await vi.waitFor(() => expect(received).toHaveLength(2))
		} finally {
			receiver.close()
		}
	})
})
