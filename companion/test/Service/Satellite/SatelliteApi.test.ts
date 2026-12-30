import { describe, expect, test, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { API_VERSION, MAX_KEYS_TOTAL, MAX_LINE_LENGTH, parseLineParameters } from '@companion-app/satellite-protocol'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import { DataDatabase } from '../../../lib/Data/Database.js'
import type { DataUserConfig } from '../../../lib/Data/UserConfig.js'
import type { ImageResult } from '../../../lib/Graphics/ImageResult.js'
import type { Logger } from '../../../lib/Log/Controller.js'
import { SatelliteSocketWrapper, ServiceSatelliteApi } from '../../../lib/Service/Satellite/SatelliteApi.js'
import { SatelliteTrustStore } from '../../../lib/Service/Satellite/SatelliteTrustStore.js'
import type { ServiceApi } from '../../../lib/Service/ServiceApi.js'
import type { SurfaceController } from '../../../lib/Surface/Controller.js'
import type { SurfaceIPSatellite } from '../../../lib/Surface/IP/Satellite.js'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

// Concrete test implementation of the abstract SatelliteSocketWrapper
class TestSocketWrapper extends SatelliteSocketWrapper {
	socketAddress: string | undefined = '127.0.0.1'
	readonly transport = 'tcp'
	readonly writtenData: string[] = []
	readonly noiseMessages: Uint8Array[] = []
	destroyed = false

	protected write(data: string): void {
		this.writtenData.push(data)
	}

	writeNoiseMessage(message: Uint8Array): void {
		this.noiseMessages.push(message)
	}

	destroy(): void {
		this.destroyed = true
	}

	/** Return all messages sent, parsed into name + raw string */
	get lastMessage(): string | undefined {
		return this.writtenData.at(-1)
	}

	clearMessages(): void {
		this.writtenData.length = 0
	}
}

function createService({
	subscriptionsEnabled = false,
	encryptionRequired = false,
}: { subscriptionsEnabled?: boolean; encryptionRequired?: boolean } = {}) {
	const serviceApi = mockDeep<ServiceApi>(mockOptions)
	const surfaceController = mockDeep<SurfaceController>(mockOptions)
	const userconfig = mockDeep<DataUserConfig>(mockOptions)

	serviceApi.appInfo.appBuild = 'test-build-123'
	serviceApi.acquireDisplayedLocation.mockReturnValue(() => undefined)
	const config = new Map<string, boolean>([
		['satellite_subscriptions_enabled', subscriptionsEnabled],
		['satellite_encryption_required', encryptionRequired],
	])
	userconfig.getKey.mockImplementation((key) => config.get(key) as any)

	const trust = new SatelliteTrustStore(new DataDatabase(':memory:', () => {}))
	const api = new ServiceSatelliteApi(serviceApi, surfaceController, userconfig, trust)
	const logger = mock<Logger>({
		info: vi.fn(),
		debug: vi.fn(),
		silly: vi.fn(),
		error: vi.fn(),
		warn: vi.fn(),
	})

	return { serviceApi, surfaceController, userconfig, config, trust, api, logger }
}

function createSocketAndInit(api: ServiceSatelliteApi, logger: Logger) {
	const socket = new TestSocketWrapper()
	const result = api.initSocket(logger, socket)
	// Clear the BEGIN message that initSocket sends
	socket.clearMessages()
	return { socket, ...result }
}

function addDeviceToSocket(
	api: ServiceSatelliteApi,
	logger: Logger,
	surfaceController: ReturnType<typeof createService>['surfaceController'],
	socket: TestSocketWrapper,
	processMessage: (data: string) => void,
	deviceId: string,
	opts: { surfaceManifestFromClient?: boolean } = {}
) {
	const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
	Object.defineProperty(mockDevice, 'surfaceManifestFromClient', { value: opts.surfaceManifestFromClient ?? false })
	Object.defineProperty(mockDevice, 'info', { value: { surfaceId: deviceId }, configurable: true })
	surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

	processMessage(`ADD-DEVICE DEVICEID="${deviceId}" PRODUCT_NAME="TestProduct"\n`)
	socket.clearMessages()

	return mockDevice
}

describe('ServiceSatelliteApi', () => {
	describe('initSocket', () => {
		test('sends BEGIN and CAPS messages', () => {
			const { api, logger } = createService()
			const socket = new TestSocketWrapper()

			api.initSocket(logger, socket)

			expect(socket.writtenData).toHaveLength(2)
			expect(socket.writtenData[0]).toContain('BEGIN')
			expect(socket.writtenData[0]).toContain('CompanionVersion="test-build-123"')
			expect(socket.writtenData[0]).toContain(`ApiVersion="${API_VERSION}"`)
			expect(socket.writtenData[1]).toContain('CAPS')
			expect(socket.writtenData[1]).toContain('SUBSCRIPTIONS=')
		})

		test('CAPS reports SUBSCRIPTIONS=0 when disabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: false })
			const socket = new TestSocketWrapper()

			api.initSocket(logger, socket)

			expect(socket.writtenData[1]).toContain('SUBSCRIPTIONS=0')
		})

		test('CAPS reports SUBSCRIPTIONS=1 when enabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const socket = new TestSocketWrapper()

			api.initSocket(logger, socket)

			expect(socket.writtenData[1]).toContain('SUBSCRIPTIONS=1')
		})

		test('CAPS advertises the supported BITMAP_FORMATS', () => {
			const { api, logger } = createService()
			const socket = new TestSocketWrapper()

			api.initSocket(logger, socket)

			expect(socket.writtenData[1]).toContain('BITMAP_FORMATS="rgb,png,webp"')
		})

		test('CAPS advertises BITMAP_CACHE', () => {
			const { api, logger } = createService()
			const socket = new TestSocketWrapper()

			api.initSocket(logger, socket)

			expect(socket.writtenData[1]).toContain('BITMAP_CACHE=1')
		})

		test('returns processMessage and cleanupDevices', () => {
			const { api, logger } = createService()
			const socket = new TestSocketWrapper()

			const result = api.initSocket(logger, socket)

			expect(result.processMessage).toBeTypeOf('function')
			expect(result.cleanupDevices).toBeTypeOf('function')
		})
	})

	describe('message buffering', () => {
		test('handles messages split across multiple chunks', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PIN')
			expect(socket.writtenData).toHaveLength(0)

			processMessage('G\n')
			expect(socket.writtenData).toHaveLength(1)
			expect(socket.lastMessage).toContain('PONG')
		})

		test('handles multiple messages in a single chunk', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING 1\nPING 2\n')
			expect(socket.writtenData).toHaveLength(2)
			expect(socket.writtenData[0]).toContain('PONG 1')
			expect(socket.writtenData[1]).toContain('PONG 2')
		})

		test('strips carriage returns from messages', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING test\r\n')
			expect(socket.writtenData).toHaveLength(1)
			expect(socket.lastMessage).toContain('PONG test')
		})

		test('closes the connection when a line exceeds the maximum length', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING 1\n' + 'x'.repeat(MAX_LINE_LENGTH + 1))

			expect(socket.writtenData[0]).toContain('PONG 1')
			expect(socket.lastMessage).toContain('Line too long')
			expect(socket.destroyed).toBe(true)
		})

		test('only strips a trailing carriage return', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING a\rb\r\n')
			expect(socket.lastMessage).toBe('PONG a\rb\n')
		})

		test('answers a PING without a payload with a bare PONG', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING\n')
			expect(socket.lastMessage).toBe('PONG\n')
		})
	})

	describe('PING', () => {
		test('responds with PONG and body', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING 12345\n')

			expect(socket.writtenData).toHaveLength(1)
			expect(socket.lastMessage).toContain('PONG 12345')
		})
	})

	describe('QUIT', () => {
		test('destroys the socket', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('QUIT\n')

			expect(socket.destroyed).toBe(true)
		})
	})

	describe('unknown command', () => {
		test('sends error for unknown command', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('FOOBAR\n')

			expect(socket.writtenData).toHaveLength(1)
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Unknown command: FOOBAR')
		})
	})

	describe('CLIENT-INFO', () => {
		test('is shown in the status, and each one replaces the last', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('CLIENT-INFO NAME=" Studio desk " APP_NAME="Companion Satellite" APP_VERSION="1.12.0"\n')
			expect(socket.lastMessage).toBe('CLIENT-INFO OK\n')
			expect(api.getStatus().connections[0].clientInfo).toEqual({
				name: 'Studio desk',
				appName: 'Companion Satellite',
				appVersion: '1.12.0',
			})

			processMessage('CLIENT-INFO NAME=""\n')
			expect(api.getStatus().connections[0].clientInfo).toEqual({ name: null, appName: null, appVersion: null })
		})

		test.each([
			['NAME\n', 'Missing value for NAME'],
			[`APP_NAME="${'x'.repeat(101)}"\n`, 'APP_NAME is longer than 100 characters'],
			['APP_VERSION="v1.2"\n', 'APP_VERSION must be a semantic version, or dev'],
		])('rejects %s, keeping what was sent before', (args, message) => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)
			processMessage('CLIENT-INFO NAME="Studio desk"\n')

			processMessage(`CLIENT-INFO ${args}`)

			expect(socket.lastMessage).toBe(`CLIENT-INFO ERROR MESSAGE="${message}"\n`)
			expect(api.getStatus().connections[0].clientInfo.name).toBe('Studio desk')
		})
	})

	describe('status', () => {
		test('lists a plaintext connection once it sends something other than ENCRYPT-START', () => {
			const { api, logger } = createService()
			const { processMessage } = createSocketAndInit(api, logger)
			expect(api.getStatus().connections).toEqual([])

			processMessage('PING\n')

			expect(api.getStatus().connections).toMatchObject([{ encryption: 'plaintext' }])
		})

		test('lists a plaintext connection which sends nothing after 2 seconds', () => {
			vi.useFakeTimers()
			try {
				const { api, logger } = createService()
				createSocketAndInit(api, logger)

				vi.advanceTimersByTime(1999)
				expect(api.getStatus().connections).toEqual([])
				vi.advanceTimersByTime(1)
				expect(api.getStatus().connections).toMatchObject([{ encryption: 'plaintext' }])
			} finally {
				vi.useRealTimers()
			}
		})

		test('lists the surfaces by device id, as a serial need not be unique', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)
			for (const deviceId of ['a', 'b']) {
				const device = mockDeep<SurfaceIPSatellite>(mockOptions)
				Object.defineProperty(device, 'info', { value: { surfaceId: deviceId } })
				surfaceController.addSatelliteDevice.mockReturnValueOnce(device)
				processMessage(`ADD-DEVICE DEVICEID="${deviceId}" SERIAL="panel" SERIAL_IS_UNIQUE=0 PRODUCT_NAME="Panel"\n`)
			}

			expect(socket.lastMessage).toBe('ADD-DEVICE OK DEVICEID="b"\n')
			expect(api.getStatus().connections[0].surfaces).toEqual([
				{ deviceId: 'a', serial: 'panel', productName: 'Panel' },
				{ deviceId: 'b', serial: 'panel', productName: 'Panel' },
			])
		})
	})

	describe('ADD-DEVICE', () => {
		test('error when missing DEVICEID', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE PRODUCT_NAME="Test"\n')

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing DEVICEID')
		})

		test('error when missing PRODUCT_NAME', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1"\n')

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing PRODUCT_NAME')
		})

		test('error for reserved emulator: prefix', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="emulator:1" PRODUCT_NAME="Test"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Reserved DEVICEID')
		})

		test('error for reserved group: prefix', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="group:1" PRODUCT_NAME="Test"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Reserved DEVICEID')
		})

		test('error when device already added on same socket', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')
			socket.clearMessages()

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device already added')
		})

		test('does not run a complete line that exceeds the maximum length', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('PING ' + 'x'.repeat(MAX_LINE_LENGTH) + '\n')

			expect(socket.writtenData.some((m) => m.startsWith('PONG'))).toBe(false)
			expect(socket.lastMessage).toContain('Line too long')
			expect(socket.destroyed).toBe(true)
		})

		test('escapes a DEVICEID containing quotes and backslashes in the reply', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="a\\"b\\\\c" PRODUCT_NAME="Test"\n')

			expect(parseLineParameters(socket.lastMessage!.slice('ADD-DEVICE '.length, -1)).DEVICEID).toBe('a"b\\c')
		})

		test('error when device exists on different socket', () => {
			const { api, logger, surfaceController } = createService()
			const { socket: socket1, processMessage: processMessage1 } = createSocketAndInit(api, logger)
			const { socket: socket2, processMessage: processMessage2 } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage1('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')
			socket1.clearMessages()

			processMessage2('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			// Error is sent to the EXISTING socket (socket1), not the new one
			expect(socket1.lastMessage).toContain('ERROR')
			expect(socket1.lastMessage).toContain('Device exists elsewhere')
			// The requesting socket (socket2) receives no response — intentional protocol behaviour
			expect(socket2.lastMessage).toBeUndefined()
		})

		test('successfully adds device with defaults', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="TestProduct"\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.deviceId).toBe('dev1')
			expect(callArgs.productName).toBe('TestProduct')
			expect(callArgs.supportsBrightness).toBe(true) // default when BRIGHTNESS not specified
			expect(callArgs.supportsLockedState).toBe(false) // default when PINCODE_LOCK not specified
			expect(callArgs.transferVariables).toEqual([]) // default when VARIABLES not specified
			expect(callArgs.gridSize).toEqual({ columns: 8, rows: 4 }) // LEGACY_MAX_BUTTONS=32 / LEGACY_BUTTONS_PER_ROW=8
			expect(callArgs.surfaceManifestFromClient).toBe(false)
			expect(callArgs.bitmapFormat).toBe('rgb') // default when BITMAP_FORMAT not specified
			expect(callArgs.variableEncoding).toBe('string') // default when VARIABLE_ENCODING not specified

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test.each([
			['json', 'json'],
			['string', 'string'],
			['xml', 'string'],
		])('negotiates VARIABLE_ENCODING=%s', (encoding, expected) => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" VARIABLE_ENCODING=${encoding}\n`)

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.variableEncoding).toBe(expected)
		})

		test.each(['png', 'webp'])('negotiates BITMAP_FORMAT=%s', (format) => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAP_FORMAT=${format}\n`)

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.bitmapFormat).toBe(format)
		})

		test.each([
			['', []],
			[' CONTROL_EVENTS=press', ['press']],
			[' CONTROL_EVENTS="press,hold,future"', ['press', 'hold']],
			[' CONTROL_EVENTS=future', []],
		])('reads control event support from ADD-DEVICE%s', (flag, expected) => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"${flag}\n`)

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.controlEvents).toEqual(expected)
		})

		test.each([
			['', null],
			[' DEFAULT_NAME=""', ''],
			[' DEFAULT_NAME="  Studio desk "', 'Studio desk'],
		])('reads the default name from ADD-DEVICE%s', (flag, expected) => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"${flag}\n`)

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.defaultName).toBe(expected)
		})

		test.each([
			['DEFAULT_NAME', 'Missing value for DEFAULT_NAME'],
			[`DEFAULT_NAME="${'x'.repeat(101)}"`, 'DEFAULT_NAME is longer than 100 characters'],
		])('rejects ADD-DEVICE with %s', (flag, error) => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" ${flag}\n`)

			expect(surfaceController.addSatelliteDevice).not.toHaveBeenCalled()
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain(error)
		})

		test('falls back to rgb for an unadvertised BITMAP_FORMAT', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAP_FORMAT=jpeg\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.bitmapFormat).toBe('rgb')
		})

		test('adds device with custom KEYS_TOTAL and KEYS_PER_ROW', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_TOTAL=15 KEYS_PER_ROW=5\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.gridSize).toEqual({ columns: 5, rows: 3 })
		})

		test('error for KEYS_PER_ROW of 0', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_PER_ROW=0\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEYS_PER_ROW')
		})

		test('error for negative KEYS_TOTAL', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_TOTAL=-1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEYS_TOTAL')
		})

		test('error for invalid KEYS_TOTAL', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_TOTAL=abc\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEYS_TOTAL')
		})

		test('error for KEYS_TOTAL of 0', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_TOTAL=0\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEYS_TOTAL')
		})

		test('error for invalid KEYS_PER_ROW', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" KEYS_PER_ROW=abc\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEYS_PER_ROW')
		})

		test('adds device with BITMAPS enabled and custom size', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAPS=96\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.bitmap).toEqual({ w: 96, h: 96 })
		})

		test('BITMAPS defaults to 72 when truthy but not a valid number', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAPS=1\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			// 1 < 5, so fallback to 72
			expect(callArgs.surfaceManifest.stylePresets.default.bitmap).toEqual({ w: 72, h: 72 })
		})

		test('BITMAPS=false produces no bitmap in manifest', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAPS=false\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.bitmap).toBeUndefined()
		})

		test('BITMAPS=0 produces no bitmap in manifest', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BITMAPS=0\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.bitmap).toBeUndefined()
		})

		test('adds device with COLORS=hex', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" COLORS=hex\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.colors).toBe('hex')
		})

		test('adds device with COLORS=rgb', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" COLORS=rgb\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.colors).toBe('rgb')
		})

		test('adds device with BRIGHTNESS=false', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" BRIGHTNESS=false\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.supportsBrightness).toBe(false)
		})

		test('adds device with PINCODE_LOCK=FULL', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" PINCODE_LOCK="FULL"\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.supportsLockedState).toBe(true)
		})

		test('adds device with PINCODE_LOCK=PARTIAL', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" PINCODE_LOCK="PARTIAL"\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.supportsLockedState).toBe(true)
		})

		test('adds device with TEXT and TEXT_STYLE enabled', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" TEXT=true TEXT_STYLE=true\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest.stylePresets.default.text).toBe(true)
			expect(callArgs.surfaceManifest.stylePresets.default.textStyle).toBe(true)
		})

		test('adds device with LAYOUT_MANIFEST', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			const manifest = {
				controls: {
					btn1: { row: 0, column: 0 },
					btn2: { row: 0, column: 1 },
					btn3: { row: 1, column: 0 },
				},
				stylePresets: {
					default: {},
				},
			}
			const encoded = Buffer.from(JSON.stringify(manifest)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" LAYOUT_MANIFEST="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('OK')
			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifestFromClient).toBe(true)
			expect(callArgs.gridSize).toEqual({ columns: 2, rows: 2 })
		})

		test('error for invalid LAYOUT_MANIFEST base64', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" LAYOUT_MANIFEST="not-valid-base64!!!"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid LAYOUT_MANIFEST')
		})

		test('adds device with valid VARIABLES', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			const variables = [{ id: 'var1', type: 'input', name: 'Variable 1' }]
			const encoded = Buffer.from(JSON.stringify(variables)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" VARIABLES="${encoded}"\n`)

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.transferVariables).toEqual([
				{ id: 'var1', type: 'input', name: 'Variable 1', description: undefined },
			])
		})

		test('error for invalid VARIABLES', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const badVars = [{ id: 123, type: 'input', name: 'Bad' }] // id should be string
			const encoded = Buffer.from(JSON.stringify(badVars)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" VARIABLES="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid VARIABLES')
		})

		test('passes SERIAL to addSatelliteDevice', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" SERIAL="streamdeck:ABC123"\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.serial).toBe('streamdeck:ABC123')
			expect(callArgs.serialIsUnique).toBe(true)
		})

		test('passes SERIAL_IS_UNIQUE=false to addSatelliteDevice', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" SERIAL="shared-id" SERIAL_IS_UNIQUE=false\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.serial).toBe('shared-id')
			expect(callArgs.serialIsUnique).toBe(false)
		})

		test('passes SERIAL_IS_UNIQUE=true to addSatelliteDevice', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage(
				'ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" SERIAL="streamdeck:ABC123" SERIAL_IS_UNIQUE=true\n'
			)

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.serial).toBe('streamdeck:ABC123')
			expect(callArgs.serialIsUnique).toBe(true)
		})

		test('serial defaults to deviceId and serialIsUnique defaults to true when not provided', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.serial).toBe('dev1')
			expect(callArgs.serialIsUnique).toBe(true)
		})

		test('adds device with valid CONFIG_FIELDS', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			const configFields = [{ id: 'cfg1', type: 'textinput', label: 'My Config Field' }]
			const encoded = Buffer.from(JSON.stringify(configFields)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" CONFIG_FIELDS="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('OK')
			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.configFields).toMatchObject([
				{ id: 'plugin_cfg_cfg1', type: 'textinput', label: 'My Config Field' },
			])
		})

		test('error for invalid CONFIG_FIELDS JSON', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const encoded = Buffer.from('not valid json').toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" CONFIG_FIELDS="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid CONFIG_FIELDS')
		})

		test('error for CONFIG_FIELDS that fails schema validation', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			// Missing required 'id' and 'label'
			const badFields = [{ type: 'textinput' }]
			const encoded = Buffer.from(JSON.stringify(badFields)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" CONFIG_FIELDS="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid CONFIG_FIELDS')
		})

		test('configFields is undefined when CONFIG_FIELDS not provided', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.configFields).toBeUndefined()
		})

		test('passes CAN_CHANGE_PAGE to addSatelliteDevice', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" CAN_CHANGE_PAGE="swipe"\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.canChangePage).toBe('swipe')
		})

		test('canChangePage defaults to undefined when CAN_CHANGE_PAGE not provided', () => {
			const { api, logger, surfaceController } = createService()
			const { processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			expect(surfaceController.addSatelliteDevice).toHaveBeenCalledTimes(1)
			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.canChangePage).toBeUndefined()
		})

		test('error for LAYOUT_MANIFEST that fails schema validation', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			// Valid base64 + valid JSON but missing required 'controls' and 'stylePresets' fields
			const badManifest = { foo: 'bar' }
			const encoded = Buffer.from(JSON.stringify(badManifest)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" LAYOUT_MANIFEST="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid LAYOUT_MANIFEST')
		})

		test('accepts LAYOUT_MANIFEST with unknown properties, stripping them', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = mockDeep<SurfaceIPSatellite>(mockOptions)
			surfaceController.addSatelliteDevice.mockReturnValueOnce(mockDevice)

			// Properties from a hypothetical newer protocol version must be ignored, not rejected
			const manifest = {
				controls: {
					btn1: { row: 0, column: 0, futureControlProp: 'ignore me' },
				},
				stylePresets: {
					default: { text: true, futurePresetProp: 123 },
				},
				futureRootProp: { anything: true },
			}
			const encoded = Buffer.from(JSON.stringify(manifest)).toString('base64')

			processMessage(`ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test" LAYOUT_MANIFEST="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ADD-DEVICE')
			expect(socket.lastMessage).toContain('OK')

			const callArgs = surfaceController.addSatelliteDevice.mock.calls[0][0]
			expect(callArgs.surfaceManifest).toEqual({
				controls: {
					btn1: { row: 0, column: 0 },
				},
				stylePresets: {
					default: { text: true },
				},
			})
		})
	})

	describe('REMOVE-DEVICE', () => {
		test('error when missing DEVICEID', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('REMOVE-DEVICE\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing DEVICEID')
		})

		test('error when device not found', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('REMOVE-DEVICE DEVICEID="nonexist"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})

		test('successfully removes device', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			surfaceController.removeDevice.mockReturnValue(undefined)

			processMessage('REMOVE-DEVICE DEVICEID="dev1"\n')

			expect(surfaceController.removeDevice).toHaveBeenCalledWith('dev1', { physicallyGone: true })
			expect(socket.lastMessage).toContain('REMOVE-DEVICE')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test('device cannot be used after removal', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			surfaceController.removeDevice.mockReturnValue(undefined)

			processMessage('REMOVE-DEVICE DEVICEID="dev1"\n')
			socket.clearMessages()

			processMessage('KEY-PRESS DEVICEID="dev1" KEY=0 PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})
	})

	describe('KEY-PRESS', () => {
		test('error when missing DEVICEID', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('KEY-PRESS KEY=0 PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing DEVICEID')
		})

		test('error when device not found', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('KEY-PRESS DEVICEID="nonexist" KEY=0 PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})

		describe('legacy mode (no manifest from client)', () => {
			test('error when missing KEY', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

				processMessage('KEY-PRESS DEVICEID="dev1" PRESSED=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing KEY')
			})

			test('error when KEY is invalid', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue(null)

				processMessage('KEY-PRESS DEVICEID="dev1" KEY=999 PRESSED=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Invalid KEY')
			})

			test('error when missing PRESSED', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([0, 0])

				processMessage('KEY-PRESS DEVICEID="dev1" KEY=0\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing PRESSED')
			})

			test('successfully presses key', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([2, 3])
				mockDevice.doButton.mockReturnValue(undefined)

				processMessage('KEY-PRESS DEVICEID="dev1" KEY=5 PRESSED=1\n')

				expect(mockDevice.doButton).toHaveBeenCalledWith(2, 3, true)
				expect(socket.lastMessage).toContain('KEY-PRESS')
				expect(socket.lastMessage).toContain('OK')
			})

			test('successfully releases key', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([1, 1])
				mockDevice.doButton.mockReturnValue(undefined)

				processMessage('KEY-PRESS DEVICEID="dev1" KEY=3 PRESSED=0\n')

				expect(mockDevice.doButton).toHaveBeenCalledWith(1, 1, false)
				expect(socket.lastMessage).toContain('KEY-PRESS')
				expect(socket.lastMessage).toContain('OK')
				expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			})
		})

		describe('manifest mode (manifest from client)', () => {
			test('error when missing CONTROLID', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})

				processMessage('KEY-PRESS DEVICEID="dev1" PRESSED=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing CONTROLID')
			})

			test('error when missing PRESSED', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})

				processMessage('KEY-PRESS DEVICEID="dev1" CONTROLID="btn1"\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing PRESSED')
			})

			test('error when CONTROLID unknown', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})
				mockDevice.doButtonFromId.mockReturnValue(false)

				processMessage('KEY-PRESS DEVICEID="dev1" CONTROLID="unknown" PRESSED=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Unknown CONTROLID')
			})

			test('successfully presses button by CONTROLID', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})
				mockDevice.doButtonFromId.mockReturnValue(true)

				processMessage('KEY-PRESS DEVICEID="dev1" CONTROLID="btn1" PRESSED=1\n')

				expect(mockDevice.doButtonFromId).toHaveBeenCalledWith('btn1', true)
				expect(socket.lastMessage).toContain('KEY-PRESS')
				expect(socket.lastMessage).toContain('OK')
				expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			})
		})
	})

	describe('KEY-ROTATE', () => {
		describe('legacy mode', () => {
			test('error when missing KEY', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

				processMessage('KEY-ROTATE DEVICEID="dev1" DIRECTION=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing KEY')
			})

			test('error when KEY is invalid', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue(null)

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=999 DIRECTION=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Invalid KEY')
			})

			test('error when missing DIRECTION', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([0, 0])

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=0\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing DIRECTION')
			})

			test('successfully rotates clockwise', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([1, 2])
				mockDevice.doRotate.mockReturnValue(undefined)

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=3 DIRECTION=1\n')

				expect(mockDevice.doRotate).toHaveBeenCalledWith(1, 2, 1)
				expect(socket.lastMessage).toContain('KEY-ROTATE')
				expect(socket.lastMessage).toContain('OK')
				expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			})

			test('successfully rotates counter-clockwise', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([0, 0])
				mockDevice.doRotate.mockReturnValue(undefined)

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=0 DIRECTION=0\n')

				expect(mockDevice.doRotate).toHaveBeenCalledWith(0, 0, -1)
				expect(socket.lastMessage).toContain('KEY-ROTATE')
				expect(socket.lastMessage).toContain('OK')
				expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			})

			test('a positive DIRECTION magnitude rotates clockwise by that amount', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([1, 2])
				mockDevice.doRotate.mockReturnValue(undefined)

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=3 DIRECTION=5\n')

				expect(mockDevice.doRotate).toHaveBeenCalledWith(1, 2, 5)
				expect(socket.lastMessage).toContain('OK')
			})

			test('a negative DIRECTION magnitude rotates counter-clockwise by that amount', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([1, 2])
				mockDevice.doRotate.mockReturnValue(undefined)

				processMessage('KEY-ROTATE DEVICEID="dev1" KEY=3 DIRECTION=-3\n')

				expect(mockDevice.doRotate).toHaveBeenCalledWith(1, 2, -3)
				expect(socket.lastMessage).toContain('OK')
			})

			test.each([
				['0.5', 1],
				['-0.5', -1],
				['2.9', 2],
				['-7.25', -7],
				['1e300', 100],
				['-1e300', -100],
				['', -1],
			])('DIRECTION=%s is normalised to %d steps', (direction, expected) => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
				mockDevice.parseKeyParam.mockReturnValue([1, 2])
				mockDevice.doRotate.mockReturnValue(undefined)

				processMessage(`KEY-ROTATE DEVICEID="dev1" KEY=3 DIRECTION=${direction}\n`)

				expect(mockDevice.doRotate).toHaveBeenCalledWith(1, 2, expected)
				expect(socket.lastMessage).toContain('OK')
			})
		})

		describe('manifest mode', () => {
			test('error when missing CONTROLID', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})

				processMessage('KEY-ROTATE DEVICEID="dev1" DIRECTION=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing CONTROLID')
			})

			test('error when missing DIRECTION', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})

				processMessage('KEY-ROTATE DEVICEID="dev1" CONTROLID="knob1"\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Missing DIRECTION')
			})

			test('error when CONTROLID unknown', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})
				mockDevice.doRotateFromId.mockReturnValue(false)

				processMessage('KEY-ROTATE DEVICEID="dev1" CONTROLID="unknown" DIRECTION=1\n')

				expect(socket.lastMessage).toContain('ERROR')
				expect(socket.lastMessage).toContain('Unknown CONTROLID')
			})

			test('successfully rotates by CONTROLID', () => {
				const { api, logger, surfaceController } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1', {
					surfaceManifestFromClient: true,
				})
				mockDevice.doRotateFromId.mockReturnValue(true)

				processMessage('KEY-ROTATE DEVICEID="dev1" CONTROLID="knob1" DIRECTION=1\n')

				expect(mockDevice.doRotateFromId).toHaveBeenCalledWith('knob1', 1)
				expect(socket.lastMessage).toContain('KEY-ROTATE')
				expect(socket.lastMessage).toContain('OK')
				expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			})
		})
	})

	describe('PINCODE-KEY', () => {
		test('error when missing KEY', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('PINCODE-KEY DEVICEID="dev1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing KEY')
		})

		test('error when KEY is not a number', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('PINCODE-KEY DEVICEID="dev1" KEY=abc\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEY')
		})

		test('error when KEY is out of range (> 9)', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('PINCODE-KEY DEVICEID="dev1" KEY=10\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEY')
		})

		test('error when KEY is negative', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('PINCODE-KEY DEVICEID="dev1" KEY=-1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid KEY')
		})

		test('successfully sends pincode key 0', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.doPincodeKey.mockReturnValue(undefined)

			processMessage('PINCODE-KEY DEVICEID="dev1" KEY=0\n')

			expect(mockDevice.doPincodeKey).toHaveBeenCalledWith(0)
			expect(socket.lastMessage).toContain('PINCODE-KEY')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test('successfully sends pincode key 9', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.doPincodeKey.mockReturnValue(undefined)

			processMessage('PINCODE-KEY DEVICEID="dev1" KEY=9\n')

			expect(mockDevice.doPincodeKey).toHaveBeenCalledWith(9)
			expect(socket.lastMessage).toContain('PINCODE-KEY')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})
	})

	describe('SET-VARIABLE-VALUE', () => {
		test('error when missing VARIABLE', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			const encoded = Buffer.from('hello').toString('base64')
			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VALUE="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing VARIABLE')
		})

		test('error when missing VALUE', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing VALUE')
		})

		test('successfully sets variable value', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.setVariableValue.mockReturnValue(undefined)

			const value = 'hello world'
			const encoded = Buffer.from(value).toString('base64')

			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar" VALUE="${encoded}"\n`)

			expect(mockDevice.setVariableValue).toHaveBeenCalledWith('myvar', 'hello world')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('VARIABLE="myvar"')
		})

		test('a json value without ENCODING=json is taken as a string', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.setVariableValue.mockReturnValue(undefined)

			const encoded = Buffer.from('123').toString('base64')
			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar" VALUE="${encoded}" ENCODING=string\n`)

			expect(mockDevice.setVariableValue).toHaveBeenCalledWith('myvar', '123')
			expect(socket.lastMessage).toContain('OK')
		})

		test.each([123, 1.5, true, null, 'text', [1, 'two'], { a: { b: 1 } }])('decodes %j with ENCODING=json', (value) => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.setVariableValue.mockReturnValue(undefined)

			const encoded = Buffer.from(JSON.stringify(value)).toString('base64')
			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar" VALUE="${encoded}" ENCODING=json\n`)

			expect(mockDevice.setVariableValue).toHaveBeenCalledWith('myvar', value)
			expect(socket.lastMessage).toContain('OK')
		})

		test('error when ENCODING=json and VALUE is not json', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			const encoded = Buffer.from('not json').toString('base64')
			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar" VALUE="${encoded}" ENCODING=json\n`)

			expect(mockDevice.setVariableValue).not.toHaveBeenCalled()
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid VALUE')
		})

		test('error when ENCODING is unknown', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			const encoded = Buffer.from('1').toString('base64')
			processMessage(`SET-VARIABLE-VALUE DEVICEID="dev1" VARIABLE="myvar" VALUE="${encoded}" ENCODING=xml\n`)

			expect(mockDevice.setVariableValue).not.toHaveBeenCalled()
			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid ENCODING')
		})
	})

	describe('FIRMWARE-UPDATE-INFO', () => {
		test('error when device not found', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('FIRMWARE-UPDATE-INFO DEVICEID="nonexist" UPDATE_URL="https://example.com/fw"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})

		test('error when missing UPDATE_URL', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('FIRMWARE-UPDATE-INFO DEVICEID="dev1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing UPDATE_URL')
		})

		test('successfully reports firmware update URL', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.updateFirmwareUpdateInfo.mockReturnValue(undefined)

			processMessage('FIRMWARE-UPDATE-INFO DEVICEID="dev1" UPDATE_URL="https://example.com/fw.bin"\n')

			expect(mockDevice.updateFirmwareUpdateInfo).toHaveBeenCalledWith('https://example.com/fw.bin')
			expect(socket.lastMessage).toContain('FIRMWARE-UPDATE-INFO')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test('empty UPDATE_URL clears firmware update (calls with null)', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.updateFirmwareUpdateInfo.mockReturnValue(undefined)

			processMessage('FIRMWARE-UPDATE-INFO DEVICEID="dev1" UPDATE_URL=""\n')

			expect(mockDevice.updateFirmwareUpdateInfo).toHaveBeenCalledWith(null)
			expect(socket.lastMessage).toContain('OK')
		})
	})

	describe('DEVICE-APPEARANCE', () => {
		const layout = {
			controls: {
				btn1: { row: 0, column: 0 },
				strip: { row: 1, column: 0 },
			},
			stylePresets: { default: {} },
		}
		const appearance = {
			size: { width: 120, height: 200 },
			bodyColor: '#1c1c1c',
			controls: {
				btn1: { x: 10, y: 10, width: 96, height: 96, shape: { shape: 'rect', cornerRadius: 12 } },
				strip: { x: 0, y: 120, width: 120, height: 16, kind: 'lcd-segment' },
			},
		}
		const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64')

		function setupDevice(surfaceLayout: unknown = layout) {
			const service = createService()
			const { socket, processMessage } = createSocketAndInit(service.api, service.logger)
			const mockDevice = addDeviceToSocket(
				service.api,
				service.logger,
				service.surfaceController,
				socket,
				processMessage,
				'dev1'
			)
			Object.defineProperty(mockDevice, 'surfaceLayout', { value: surfaceLayout })
			mockDevice.updateAppearance.mockReturnValue(undefined)

			return { ...service, socket, processMessage, mockDevice }
		}

		test('error when device not found', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage(`DEVICE-APPEARANCE DEVICEID="nonexist" APPEARANCE="${encode(appearance)}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})

		test('error when missing APPEARANCE', () => {
			const { socket, processMessage, mockDevice } = setupDevice()

			processMessage('DEVICE-APPEARANCE DEVICEID="dev1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing APPEARANCE')
			expect(mockDevice.updateAppearance).not.toHaveBeenCalled()
		})

		test('applies the appearance the surface describes', () => {
			const { socket, processMessage, mockDevice } = setupDevice()

			processMessage(`DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${encode(appearance)}"\n`)

			expect(mockDevice.updateAppearance).toHaveBeenCalledWith(appearance)
			expect(socket.lastMessage).toContain('DEVICE-APPEARANCE')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test('replaces the appearance when sent again', () => {
			const { processMessage, mockDevice } = setupDevice()
			const recoloured = { ...appearance, bodyColor: '#ff0000' }

			processMessage(`DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${encode(appearance)}"\n`)
			processMessage(`DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${encode(recoloured)}"\n`)

			expect(mockDevice.updateAppearance).toHaveBeenCalledTimes(2)
			expect(mockDevice.updateAppearance).toHaveBeenLastCalledWith(recoloured)
		})

		test.each([
			['is not base64 json', 'not-valid-base64!!!', 'Invalid APPEARANCE: it is not base64 encoded JSON'],
			['does not match the schema', encode({ ...appearance, bodyColor: 'red' }), 'bodyColor'],
			[
				'has body art which is not an inline image',
				encode({ ...appearance, bodyImage: 'https://example.com/face.svg' }),
				'bodyImage',
			],
			[
				'is missing a control of the layout',
				encode({ ...appearance, controls: { btn1: appearance.controls.btn1 } }),
				'missing controls: strip',
			],
		])('refuses an appearance which %s, and keeps the current one', (_, value, reason) => {
			const { socket, processMessage, mockDevice } = setupDevice()

			processMessage(`DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${value}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
			expect(socket.lastMessage).toContain(reason)
			expect(mockDevice.updateAppearance).not.toHaveBeenCalled()
			expect(socket.destroyed).toBe(false)
		})

		test('ignores ids the layout does not have', () => {
			const { processMessage, mockDevice } = setupDevice()
			const extra = {
				...appearance,
				controls: { ...appearance.controls, ghost: { x: 0, y: 0, width: 1, height: 1 } },
			}

			processMessage(`DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${encode(extra)}"\n`)

			expect(mockDevice.updateAppearance).toHaveBeenCalledWith(extra)
		})

		test('the largest appearance fits within the line length limit', () => {
			// Every control of the largest layout, with the largest body image the schema accepts
			const controlIds = Array.from({ length: MAX_KEYS_TOTAL }, (_, i) => `${Math.floor(i / 100)}/${i % 100}`)
			const largeLayout = {
				controls: Object.fromEntries(controlIds.map((id) => [id, { row: 0, column: 0 }])),
				stylePresets: { default: {} },
			}
			const imagePrefix = 'data:image/png;base64,'
			const largest = {
				size: { width: 123456.789, height: 123456.789 },
				bodyColor: '#1c1c1c',
				bodyImage: imagePrefix + 'A'.repeat(Math.floor((512 * 1024 - imagePrefix.length) / 4) * 4),
				controls: Object.fromEntries(
					controlIds.map((id) => [
						id,
						{
							x: 123456.789,
							y: 123456.789,
							width: 123456.789,
							height: 123456.789,
							shape: { shape: 'rect', cornerRadius: 123456.789 },
							kind: 'lcd-segment',
							label: 'L'.repeat(64),
						},
					])
				),
			}
			const { socket, processMessage, mockDevice } = setupDevice(largeLayout)

			const line = `DEVICE-APPEARANCE DEVICEID="dev1" APPEARANCE="${encode(largest)}"`
			expect(line.length).toBeLessThan(MAX_LINE_LENGTH)

			processMessage(`${line}\n`)

			expect(socket.lastMessage).toContain('OK')
			expect(mockDevice.updateAppearance).toHaveBeenCalledWith(largest)
		})
	})

	describe('CHANGE-PAGE', () => {
		test('error when device not found', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('CHANGE-PAGE DEVICEID="nonexist" DIRECTION=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Device not found')
		})

		test('error when missing DIRECTION', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')

			processMessage('CHANGE-PAGE DEVICEID="dev1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing DIRECTION')
		})

		test('successfully navigates forward', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.doChangePage.mockReturnValue(undefined)

			processMessage('CHANGE-PAGE DEVICEID="dev1" DIRECTION=1\n')

			expect(mockDevice.doChangePage).toHaveBeenCalledWith(true)
			expect(socket.lastMessage).toContain('CHANGE-PAGE')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('DEVICEID="dev1"')
		})

		test('successfully navigates backward', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockDevice = addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			mockDevice.doChangePage.mockReturnValue(undefined)

			processMessage('CHANGE-PAGE DEVICEID="dev1" DIRECTION=0\n')

			expect(mockDevice.doChangePage).toHaveBeenCalledWith(false)
			expect(socket.lastMessage).toContain('OK')
		})
	})

	describe('BITMAP-CACHE', () => {
		test('opts in to caching with the given budget', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=100000\n')

			expect(socket.writtenData).toEqual(['BITMAP-CACHE OK BYTES=100000\n'])
			expect(socket.bitmapCache?.budgetBytes).toBe(100000)
		})

		test('shrinking evicts the least recently used bitmaps before the OK', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=300\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.bitmapCache!.store('b', 5, 5)
			socket.bitmapCache!.store('c', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-CACHE BYTES=200\n')

			expect(socket.writtenData).toEqual(['BITMAP-EVICT BITMAP_IDS="a"\n', 'BITMAP-CACHE OK BYTES=200\n'])
			expect(socket.bitmapCache?.entryCount).toBe(2)
		})

		test('growing keeps every bitmap', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=100\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-CACHE BYTES=1000\n')

			expect(socket.writtenData).toEqual(['BITMAP-CACHE OK BYTES=1000\n'])
			expect(socket.bitmapCache?.has('a')).toBe(true)
		})

		test('shrinking past every bitmap evicts them all at once', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=200\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.bitmapCache!.store('b', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-CACHE BYTES=50\n')

			expect(socket.writtenData).toEqual(['BITMAP-EVICT ALL=1\n', 'BITMAP-CACHE OK BYTES=50\n'])
			expect(socket.bitmapCache?.entryCount).toBe(0)
		})

		test('a budget of 0 evicts everything, then turns caching off', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=200\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-CACHE BYTES=0\n')

			expect(socket.writtenData).toEqual(['BITMAP-EVICT ALL=1\n', 'BITMAP-CACHE OK BYTES=0\n'])
			expect(socket.bitmapCache).toBeNull()
		})

		test('a budget of 0 when not caching just replies OK', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=0\n')

			expect(socket.writtenData).toEqual(['BITMAP-CACHE OK BYTES=0\n'])
			expect(socket.bitmapCache).toBeNull()
		})

		test.each(['', 'BYTES=abc', 'BYTES=-1', 'BYTES=1.5', 'BYTES', 'BYTES=', 'BYTES=0x10', 'BYTES=1e3'])(
			'rejects an invalid budget: %s',
			(args) => {
				const { api, logger } = createService()
				const { socket, processMessage } = createSocketAndInit(api, logger)

				processMessage(`BITMAP-CACHE ${args}\n`)

				expect(socket.lastMessage).toContain('BITMAP-CACHE ERROR')
				expect(socket.lastMessage).toContain('Invalid BYTES')
				expect(socket.bitmapCache).toBeNull()
			}
		)
	})

	describe('BITMAP-COST', () => {
		test('a lower cost changes nothing the client can see', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=200\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-COST BITMAP_ID=a BYTES=10\n')

			expect(socket.writtenData).toEqual([])
			expect(socket.bitmapCache?.usedBytes).toBe(10)
		})

		test('a higher cost evicts bitmaps to get back within budget', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-CACHE BYTES=200\n')
			socket.bitmapCache!.store('a', 5, 5)
			socket.bitmapCache!.store('b', 5, 5)
			socket.clearMessages()

			processMessage('BITMAP-COST BITMAP_ID=b BYTES=150\n')

			expect(socket.writtenData).toEqual(['BITMAP-EVICT BITMAP_IDS="a"\n'])
		})

		test('is ignored for a bitmap which has been evicted, or when not caching', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('BITMAP-COST BITMAP_ID=a BYTES=10\n')
			processMessage('BITMAP-CACHE BYTES=200\n')
			socket.clearMessages()
			processMessage('BITMAP-COST BITMAP_ID=a BYTES=10\n')

			expect(socket.writtenData).toEqual([])
		})

		test.each([
			['BYTES=10', 'Missing BITMAP_ID'],
			['BITMAP_ID=a', 'Invalid BYTES'],
			['BITMAP_ID=a BYTES=-5', 'Invalid BYTES'],
			['BITMAP_ID=a BYTES=', 'Invalid BYTES'],
		])('rejects invalid params: %s', (args, error) => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage(`BITMAP-COST ${args}\n`)

			expect(socket.lastMessage).toContain('BITMAP-COST ERROR')
			expect(socket.lastMessage).toContain(error)
		})
	})

	describe('ADD-SUB', () => {
		test('error when subscriptions not enabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: false })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Subscriptions not enabled')
		})

		test('error when missing SUBID', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB LOCATION="1/2/3"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing SUBID')
		})

		test('error when SUBID contains invalid characters', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB SUBID="bad chars!" LOCATION="1/2/3"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid SUBID')
		})

		test('error when missing LOCATION', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing LOCATION')
		})

		test('error when LOCATION is invalid format', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="invalid"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid LOCATION')
		})

		test('error when LOCATION has only two parts', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid LOCATION')
		})

		test('error when SUBID already in use', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('ADD-SUB SUBID="sub1" LOCATION="4/5/6"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('SUBID already in use')
		})

		test('error for invalid STYLE', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const badStyle = Buffer.from('not valid json').toString('base64')

			processMessage(`ADD-SUB SUBID="sub1" LOCATION="1/2/3" STYLE="${badStyle}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid STYLE')
		})

		test('error for a STYLE that is JSON but not a style', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const badStyle = Buffer.from(JSON.stringify({ bitmap: 'big', colors: 'cmyk' })).toString('base64')

			processMessage(`ADD-SUB SUBID="sub1" LOCATION="1/2/3" STYLE="${badStyle}"\n`)

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Invalid STYLE')
			expect(serviceApi.acquireDisplayedLocation).not.toHaveBeenCalled()
		})

		test('successfully adds subscription', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')

			expect(socket.lastMessage).toContain('ADD-SUB')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')

			expect(serviceApi.getCachedRenderOrGeneratePlaceholder).toHaveBeenCalledWith({
				pageNumber: 1,
				row: 2,
				column: 3,
			})
		})

		test('successfully adds subscription with BITMAP', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3" BITMAP=128\n')

			expect(socket.lastMessage).toContain('ADD-SUB')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')
		})

		test('counts a STYLE bitmap as shown at its own size, keeping its shape however large, but not a size of nothing', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { processMessage } = createSocketAndInit(api, logger)
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mock<ImageResult>())
			const addSub = (subId: string, bitmap: { w: number; h: number }) => {
				const style = Buffer.from(JSON.stringify({ bitmap })).toString('base64')
				processMessage(`ADD-SUB SUBID="${subId}" LOCATION="1/2/3" STYLE="${style}"\n`)
			}

			addSub('sub1', { w: 4096, h: 1024 })
			expect(serviceApi.acquireDisplayedLocation).toHaveBeenCalledWith(
				{ pageNumber: 1, row: 2, column: 3 },
				{ width: 4096, height: 1024 }
			)

			serviceApi.acquireDisplayedLocation.mockClear()
			addSub('sub2', { w: 0, h: 100000 })
			expect(serviceApi.acquireDisplayedLocation).not.toHaveBeenCalled()
		})

		test('negotiates BITMAP_FORMAT and sends the encoded data url in SUB-STATE', async () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			mockRender.drawNativeEncoded.mockResolvedValue('data:image/webp;base64,AQIDBA==')
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3" BITMAP=72 BITMAP_FORMAT=webp\n')

			await expect.poll(() => socket.writtenData.some((m) => m.includes('SUB-STATE'))).toBe(true)

			expect(mockRender.drawNativeEncoded).toHaveBeenCalledWith(72, 72, null, 'webp')
			const subState = socket.writtenData.find((m) => m.includes('SUB-STATE'))
			expect(subState).toContain('BITMAP="data:image/webp;base64,AQIDBA=="')
		})

		test('counts the location as shown at the bitmap size while subscribed', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { processMessage, cleanupDevices } = createSocketAndInit(api, logger)

			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mock<ImageResult>())
			const releases = [vi.fn(), vi.fn()]
			serviceApi.acquireDisplayedLocation.mockReturnValueOnce(releases[0]).mockReturnValueOnce(releases[1])

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3" BITMAP=128\n')
			processMessage('ADD-SUB SUBID="sub2" LOCATION="1/2/4" BITMAP=72\n')
			// Without a bitmap, nothing is drawn for it
			processMessage('ADD-SUB SUBID="sub3" LOCATION="1/2/5"\n')
			expect(serviceApi.acquireDisplayedLocation.mock.calls).toEqual([
				[
					{ pageNumber: 1, row: 2, column: 3 },
					{ width: 128, height: 128 },
				],
				[
					{ pageNumber: 1, row: 2, column: 4 },
					{ width: 72, height: 72 },
				],
			])

			processMessage('REMOVE-SUB SUBID="sub1"\n')
			expect(releases[0]).toHaveBeenCalled()
			expect(releases[1]).not.toHaveBeenCalled()

			cleanupDevices()
			expect(releases[1]).toHaveBeenCalled()
		})

		test('successfully adds subscription with base64 STYLE', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			const style = { bitmap: { w: 64, h: 64 }, text: true }
			const encoded = Buffer.from(JSON.stringify(style)).toString('base64')

			processMessage(`ADD-SUB SUBID="sub1" LOCATION="1/2/3" STYLE="${encoded}"\n`)

			expect(socket.lastMessage).toContain('ADD-SUB')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')
		})
	})

	describe('REMOVE-SUB', () => {
		test('error when subscriptions not enabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: false })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('REMOVE-SUB SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Subscriptions not enabled')
		})

		test('error when missing SUBID', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('REMOVE-SUB\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing SUBID')
		})

		test('error when SUBID unknown', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('REMOVE-SUB SUBID="nonexist"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Unknown SUBID')
		})

		test('successfully removes subscription', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('REMOVE-SUB SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('REMOVE-SUB')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')
		})

		test('after removal, SUBID is unknown', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			processMessage('REMOVE-SUB SUBID="sub1"\n')
			socket.clearMessages()

			processMessage('REMOVE-SUB SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Unknown SUBID')
		})
	})

	describe('SUB-PRESS', () => {
		test('error when subscriptions not enabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: false })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-PRESS SUBID="sub1" PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Subscriptions not enabled')
		})

		test('error when missing SUBID', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-PRESS PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing SUBID')
		})

		test('error when SUBID unknown', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-PRESS SUBID="nonexist" PRESSED=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Unknown SUBID')
		})

		test('error when missing PRESSED', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-PRESS SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing PRESSED')
		})

		test('successfully presses subscribed control', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)
			serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('ctrl-abc'))
			serviceApi.pressControl.mockReturnValue(true)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-PRESS SUBID="sub1" PRESSED=1\n')

			expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
				pageNumber: 1,
				row: 2,
				column: 3,
			})
			expect(serviceApi.pressControl).toHaveBeenCalledWith(
				CreateBankControlId('ctrl-abc'),
				true,
				expect.stringContaining('satellite-sub:')
			)
			expect(socket.lastMessage).toContain('SUB-PRESS')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')
		})

		test('still succeeds when no control at location', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)
			serviceApi.getControlIdAt.mockReturnValue(null)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-PRESS SUBID="sub1" PRESSED=1\n')

			expect(serviceApi.pressControl).not.toHaveBeenCalled()
			expect(socket.lastMessage).toContain('OK')
		})
	})

	describe('SUB-ROTATE', () => {
		test('error when subscriptions not enabled', () => {
			const { api, logger } = createService({ subscriptionsEnabled: false })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-ROTATE SUBID="sub1" DIRECTION=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Subscriptions not enabled')
		})

		test('error when missing SUBID', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-ROTATE DIRECTION=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing SUBID')
		})

		test('error when SUBID unknown', () => {
			const { api, logger } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('SUB-ROTATE SUBID="nonexist" DIRECTION=1\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Unknown SUBID')
		})

		test('error when missing DIRECTION', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-ROTATE SUBID="sub1"\n')

			expect(socket.lastMessage).toContain('ERROR')
			expect(socket.lastMessage).toContain('Missing DIRECTION')
		})

		test('successfully rotates subscribed control', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)
			serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('ctrl-abc'))
			serviceApi.rotateControl.mockReturnValue(true)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-ROTATE SUBID="sub1" DIRECTION=1\n')

			expect(serviceApi.rotateControl).toHaveBeenCalledWith(
				CreateBankControlId('ctrl-abc'),
				1,
				expect.stringContaining('satellite-sub:')
			)
			expect(socket.lastMessage).toContain('SUB-ROTATE')
			expect(socket.lastMessage).toContain('OK')
			expect(socket.lastMessage).toContain('SUBID="sub1"')
		})

		test('a signed DIRECTION magnitude carries the rotation amount', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)
			serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('ctrl-abc'))
			serviceApi.rotateControl.mockReturnValue(true)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-ROTATE SUBID="sub1" DIRECTION=-4\n')

			expect(serviceApi.rotateControl).toHaveBeenCalledWith(
				CreateBankControlId('ctrl-abc'),
				-4,
				expect.stringContaining('satellite-sub:')
			)
			expect(socket.lastMessage).toContain('OK')
		})

		test('still succeeds when no control at location', () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)
			serviceApi.getControlIdAt.mockReturnValue(null)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			socket.clearMessages()

			processMessage('SUB-ROTATE SUBID="sub1" DIRECTION=0\n')

			expect(serviceApi.rotateControl).not.toHaveBeenCalled()
			expect(socket.lastMessage).toContain('OK')
		})
	})

	describe('updateUserConfig', () => {
		test('destroys all sockets when satellite_subscriptions_enabled is toggled', () => {
			const { api, logger } = createService()
			const socket1 = new TestSocketWrapper()
			const socket2 = new TestSocketWrapper()
			api.initSocket(logger, socket1)
			api.initSocket(logger, socket2)

			api.updateUserConfig({ key: 'satellite_subscriptions_enabled', value: true })

			expect(socket1.destroyed).toBe(true)
			expect(socket2.destroyed).toBe(true)
		})

		test('does not destroy sockets for unrelated config keys', () => {
			const { api, logger } = createService()
			const socket = new TestSocketWrapper()
			api.initSocket(logger, socket)

			api.updateUserConfig({ key: 'tcp_enabled', value: true })

			expect(socket.destroyed).toBe(false)
		})
	})

	describe('cleanupDevices', () => {
		test('removes all devices for a socket', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage, cleanupDevices } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev1')
			addDeviceToSocket(api, logger, surfaceController, socket, processMessage, 'dev2')
			surfaceController.removeDevice.mockReturnValue(undefined)

			const count = cleanupDevices()

			expect(count).toBe(2)
			expect(surfaceController.removeDevice).toHaveBeenCalledWith('dev1', { physicallyGone: true })
			expect(surfaceController.removeDevice).toHaveBeenCalledWith('dev2', { physicallyGone: true })
		})

		test('returns 0 when no devices', () => {
			const { api, logger } = createService()
			const { cleanupDevices } = createSocketAndInit(api, logger)

			const count = cleanupDevices()

			expect(count).toBe(0)
		})

		test('does not remove devices from other sockets', () => {
			const { api, logger, surfaceController } = createService()
			const { socket: socket1, processMessage: pm1, cleanupDevices: cleanup1 } = createSocketAndInit(api, logger)
			const { socket: socket2, processMessage: pm2 } = createSocketAndInit(api, logger)

			addDeviceToSocket(api, logger, surfaceController, socket1, pm1, 'dev1')
			addDeviceToSocket(api, logger, surfaceController, socket2, pm2, 'dev2')
			surfaceController.removeDevice.mockReturnValue(undefined)

			const count = cleanup1()

			expect(count).toBe(1)
			expect(surfaceController.removeDevice).toHaveBeenCalledWith('dev1', { physicallyGone: true })
			expect(surfaceController.removeDevice).not.toHaveBeenCalledWith('dev2', { physicallyGone: true })
		})

		test('cleans up subscriptions for the socket', async () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage, cleanupDevices } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')
			await expect.poll(() => socket.writtenData.some((m) => m.includes('SUB-STATE'))).toBe(true)

			cleanupDevices()
			socket.clearMessages()

			// After cleanup, onButtonDrawn at the previously subscribed location should produce no output
			api.onButtonDrawn({ pageNumber: 1, row: 2, column: 3 }, mockRender)
			await new Promise<void>((resolve) => setTimeout(resolve, 20))

			expect(socket.writtenData).toHaveLength(0)
		})
	})

	describe('onButtonDrawn', () => {
		test('routes render to matching subscriptions', async () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')

			// Wait for the initial SUB-STATE from ADD-SUB to be delivered
			await expect.poll(() => socket.writtenData.some((m) => m.includes('SUB-STATE'))).toBe(true)
			socket.clearMessages()

			// Trigger a button draw at the matching location
			api.onButtonDrawn({ pageNumber: 1, row: 2, column: 3 }, mockRender)

			await expect
				.poll(() => socket.writtenData.some((m) => m.includes('SUB-STATE') && m.includes('SUBID="sub1"')))
				.toBe(true)
		})

		test('does not route to non-matching subscriptions', async () => {
			const { api, logger, serviceApi } = createService({ subscriptionsEnabled: true })
			const { socket, processMessage } = createSocketAndInit(api, logger)

			const mockRender = mock<ImageResult>()
			serviceApi.getCachedRenderOrGeneratePlaceholder.mockReturnValue(mockRender)

			processMessage('ADD-SUB SUBID="sub1" LOCATION="1/2/3"\n')

			// Wait for the initial SUB-STATE from ADD-SUB to settle, then record message count
			await expect.poll(() => socket.writtenData.some((m) => m.includes('SUB-STATE'))).toBe(true)
			const messageCount = socket.writtenData.length

			// Trigger at a non-matching location — the queue should not receive anything
			api.onButtonDrawn({ pageNumber: 99, row: 99, column: 99 }, mockRender)
			await new Promise<void>((resolve) => setTimeout(resolve, 20))

			expect(socket.writtenData).toHaveLength(messageCount)
		})
	})

	describe('SatelliteSocketWrapper', () => {
		test('sendMessage formats string messages correctly', () => {
			const socket = new TestSocketWrapper()

			socket.sendMessage('TEST', 'OK', 'dev1', { KEY: 'value', NUM: 42, BOOL: true })

			expect(socket.lastMessage).toBe('TEST OK DEVICEID="dev1" KEY="value" NUM=42 BOOL=1\n')
		})

		test('sendMessage handles null status and deviceId', () => {
			const socket = new TestSocketWrapper()

			socket.sendMessage('PONG', null, null, {})

			expect(socket.lastMessage).toBe('PONG\n')
		})

		test('sendMessage formats boolean false as 0', () => {
			const socket = new TestSocketWrapper()

			socket.sendMessage('TEST', null, null, { FLAG: false })

			expect(socket.lastMessage).toBe('TEST FLAG=0\n')
		})

		test('sendMessage with ERROR status', () => {
			const socket = new TestSocketWrapper()

			socket.sendMessage('CMD', 'ERROR', 'dev1', { MESSAGE: 'Something went wrong' })

			expect(socket.lastMessage).toBe('CMD ERROR DEVICEID="dev1" MESSAGE="Something went wrong"\n')
		})
	})

	describe('error handling in processMessage', () => {
		test('catches and logs errors from command handlers', () => {
			const { api, logger, surfaceController } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			// Make addSatelliteDevice throw
			surfaceController.addSatelliteDevice.mockImplementation(() => {
				throw new Error('unexpected error')
			})

			// This should not throw - errors should be caught
			processMessage('ADD-DEVICE DEVICEID="dev1" PRODUCT_NAME="Test"\n')

			expect(logger.error).toHaveBeenCalled()
			// No socket response is sent when an unhandled exception escapes a command handler
			expect(socket.lastMessage).toBeUndefined()
		})
	})

	describe('case insensitivity', () => {
		test('commands are case insensitive', () => {
			const { api, logger } = createService()
			const { socket, processMessage } = createSocketAndInit(api, logger)

			processMessage('ping test\n')

			expect(socket.lastMessage).toContain('PONG')
		})
	})
})
