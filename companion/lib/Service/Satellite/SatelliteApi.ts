import EventEmitter from 'node:events'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import {
	API_VERSION,
	buildSatelliteNoisePrologue,
	decodeSatelliteVariableValue,
	formatSatelliteLine,
	formatSatelliteMessage,
	isFalsey,
	isTruthy,
	isValidSatelliteAppVersion,
	MAX_CLIENT_INFO_LENGTH,
	MAX_DEFAULT_NAME_LENGTH,
	MAX_KEYS_PER_ROW,
	MAX_KEYS_TOTAL,
	MAX_LINE_LENGTH,
	parseLineParameters,
	parseSatelliteBitmapFormat,
	parseSatelliteControlEvents,
	parseSatelliteMaxMessageSize,
	parseSatelliteVariableEncoding,
	parseStringParamWithBooleanFallback,
	SATELLITE_BITMAP_FORMATS,
	SATELLITE_ENCRYPTION_PLAINTEXT,
	SATELLITE_HANDSHAKE_TIMEOUT_MS,
	SATELLITE_NOISE_PROTOCOLS,
	SatelliteConfigFieldsSchema,
	SatelliteControlStylePresetSchema,
	SatelliteLineBuffer,
	SatelliteSurfaceAppearanceSchema,
	SatelliteSurfaceLayoutSchema,
	splitSatelliteCommand,
	type ParsedParams,
	type SatelliteBitmapFormat,
	type SatelliteConfigFields,
	type SatelliteControlStylePreset,
	type SatelliteMessageArgs,
	type SatelliteSurfaceAppearance,
	type SatelliteSurfaceLayout,
} from '@companion-app/satellite-protocol'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type {
	SatelliteClientApproval,
	SatelliteClientInfo,
	SatelliteClientSurface,
	SatelliteConnectionInfo,
	SatelliteSetupProgress,
	SatelliteStatus,
} from '@companion-app/shared/Model/Satellite.js'
import type { GridSize, SurfaceSchemaLayoutDefinition } from '@companion-app/shared/Model/Surfaces.js'
import type { UserConfigKeyChange } from '@companion-app/shared/Model/UserConfigModel.js'
import type { VariableValue } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { DataUserConfig } from '../../Data/UserConfig.js'
import type { ReleaseDisplayedLocation } from '../../Graphics/DisplayedLocations.js'
import type { ImageResult } from '../../Graphics/ImageResult.js'
import LogController, { type Logger } from '../../Log/Controller.js'
import { LEGACY_BUTTONS_PER_ROW, LEGACY_MAX_BUTTONS } from '../../Resources/Constants.js'
import { ImageWriteQueue } from '../../Resources/ImageWriteQueue.js'
import type { SurfaceController } from '../../Surface/Controller.js'
import type { SatelliteTransferableValue, SurfaceIPSatellite } from '../../Surface/IP/Satellite.js'
import { sanitizePluginConfigFields } from '../../Surface/PluginConfigFields.js'
import { publicProcedure, router, throttleIterator, toIterable } from '../../UI/TRPC.js'
import type { ServiceApi } from '../ServiceApi.js'
import { SatelliteBitmapCache } from './SatelliteBitmapCache.js'
import { translateSatelliteConfigFields } from './SatelliteConfigFields.js'
import { SatelliteNoiseSession } from './SatelliteNoiseSession.js'
import { sendBitmapEvictions, sendSatelliteStyleMessage } from './SatelliteRenderUtil.js'
import { satelliteApiAuthEnabled, setupSatellite, type SatelliteSetupHost } from './SatelliteSetup.js'
import {
	formatSatelliteKeyFingerprintSync,
	satelliteAddressClientId,
	SatelliteClientIdSchema,
	satelliteKeyClientId,
	unmapIPv4Address,
	type SatelliteTrustStore,
} from './SatelliteTrustStore.js'

export abstract class SatelliteSocketWrapper {
	/** The address as the socket reports it */
	protected abstract readonly socketAddress: string | undefined
	abstract readonly transport: 'tcp' | 'websocket'

	get remoteAddress(): string | undefined {
		return unmapIPv4Address(this.socketAddress)
	}

	/** The bitmaps the client is caching for this connection, or null if it has not opted in to caching */
	bitmapCache: SatelliteBitmapCache | null = null

	/** Where lines go once ENCRYPT-START has been accepted. Until its handshake completes, nothing is sent */
	#session: SatelliteNoiseSession | null = null

	/** Write plaintext */
	protected abstract write(data: string): void

	/** Send a whole Noise message, framed for the transport */
	abstract writeNoiseMessage(message: Uint8Array): void

	/**
	 * Whether data in both directions is now Noise messages: set once ENCRYPT-START is accepted, after which the
	 * transport passes what it receives to processNoiseMessage
	 */
	get usesNoiseFraming(): boolean {
		return this.#session !== null
	}

	/** Switch to Noise messages, once ENCRYPT-START OK has been sent */
	startNoiseFraming(session: SatelliteNoiseSession): void {
		this.#session = session
	}

	sendMessage(
		messageName: string,
		status: 'OK' | 'ERROR' | null,
		deviceId: string | null,
		args: SatelliteMessageArgs
	): void {
		this.sendLine(formatSatelliteMessage(messageName, status, deviceId, args))
	}

	/** Send a formatted line, including its terminator */
	sendLine(line: string): void {
		const session = this.#session
		if (!session) {
			this.write(line)
		} else if (session.isComplete) {
			try {
				session.send(line)
			} catch {
				this.destroy()
			}
		}
		// Else the handshake is in progress, and nothing may be sent
	}

	abstract destroy(): void

	/** True once the connection is closing. Nothing more it received is processed */
	abstract readonly destroyed: boolean
}

export interface SatelliteInitSocketResult {
	/** Data received in plaintext */
	processMessage: (data: string | Uint8Array) => void
	/** A whole Noise message received, once the transport uses Noise framing */
	processNoiseMessage: (message: Uint8Array) => void
	cleanupDevices: () => number
}

export interface ServiceSatelliteApiEvents {
	/** Something in the status shown to the user has changed */
	status: []
}

/** In plaintext, these are all that is accepted when encryption is required */
const PLAINTEXT_COMMANDS_WHEN_REQUIRED = new Set(['PING', 'PONG', 'QUIT', 'ENCRYPT-START'])

/**
 * Class providing the Satellite/Remote Surface api.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 2.2.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ServiceSatelliteApi {
	// readonly #logger = LogController.createLogger('Service/SatelliteApi')

	readonly #serviceApi: ServiceApi
	readonly #surfaceController: SurfaceController
	readonly #userconfig: DataUserConfig
	readonly #trust: SatelliteTrustStore
	readonly #setupLogger = LogController.createLogger('Service/SatelliteSetup')

	readonly events = new EventEmitter<ServiceSatelliteApiEvents>()

	/**
	 * The remote devices
	 */
	#devices = new Map<string, SatelliteDevice>()

	/**
	 * Per-socket state for subscriptions
	 */
	readonly #socketStates = new Map<SatelliteSocketWrapper, SatelliteSocketState>()

	constructor(
		serviceApi: ServiceApi,
		surfaceController: SurfaceController,
		userconfig: DataUserConfig,
		trust: SatelliteTrustStore
	) {
		this.#serviceApi = serviceApi
		this.#surfaceController = surfaceController
		this.#userconfig = userconfig
		this.#trust = trust

		this.events.setMaxListeners(0)
		trust.on('changed', () => this.events.emit('status'))
	}

	/**
	 *
	 */
	#addDevice(
		socketLogger: Logger,
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState,
		params: ParsedParams
	): void {
		const messageName = 'ADD-DEVICE'
		if (!params.DEVICEID || params.DEVICEID === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing DEVICEID')
		}
		if (!params.PRODUCT_NAME) {
			return this.#formatAndSendError(socket, messageName, params.DEVICEID, 'Missing PRODUCT_NAME')
		}

		const id = `${params.DEVICEID}`
		const serial = params.SERIAL ? `${params.SERIAL}` : id

		if (serial.startsWith('emulator:') || serial.startsWith('group:')) {
			// Some deviceId values are 'special' and cannot be used by satellite
			return this.#formatAndSendError(socket, messageName, id, params.SERIAL ? 'Reserved SERIAL' : 'Reserved DEVICEID')
		}

		const existing = this.#findDeviceById(id)
		if (existing) {
			if (existing.socket === socket) {
				return this.#formatAndSendError(socket, messageName, id, 'Device already added')
			} else {
				return this.#formatAndSendError(existing.socket, messageName, id, 'Device exists elsewhere')
			}
		}

		let surfaceManifest: SatelliteSurfaceLayout
		let surfaceManifestFromClient: boolean
		let gridSize: GridSize

		if (params.LAYOUT_MANIFEST) {
			surfaceManifestFromClient = true
			try {
				const parsed = SatelliteSurfaceLayoutSchema.safeParse(
					JSON.parse(Buffer.from(String(params.LAYOUT_MANIFEST), 'base64').toString())
				)
				if (!parsed.success) throw new Error(`Failed with errors: ${z.prettifyError(parsed.error)}`)

				surfaceManifest = parsed.data
			} catch (e) {
				socketLogger.error(`Manifest validation failed: ${stringifyError(e)}`)
				return this.#formatAndSendError(socket, messageName, id, 'Invalid LAYOUT_MANIFEST')
			}

			// Find the max bounds of this surface
			gridSize = Object.values(surfaceManifest.controls).reduce(
				(gridSize, control): GridSize => ({
					columns: Math.max(gridSize.columns, control.column + 1),
					rows: Math.max(gridSize.rows, control.row + 1),
				}),
				{ columns: 0, rows: 0 }
			)
		} else {
			// Generate a simple manifest from the old properties. This is an approximation, and will likely result in sending more data than is needed
			surfaceManifestFromClient = false
			surfaceManifest = {
				controls: {},
				stylePresets: {
					default: {},
				},
			}

			const keysTotal = params.KEYS_TOTAL ? Number(params.KEYS_TOTAL) : LEGACY_MAX_BUTTONS
			if (isNaN(keysTotal) || keysTotal <= 0 || keysTotal > MAX_KEYS_TOTAL) {
				return this.#formatAndSendError(socket, messageName, id, 'Invalid KEYS_TOTAL')
			}

			const keysPerRow = params.KEYS_PER_ROW ? Number(params.KEYS_PER_ROW) : LEGACY_BUTTONS_PER_ROW
			if (isNaN(keysPerRow) || keysPerRow <= 0 || keysPerRow > MAX_KEYS_PER_ROW) {
				return this.#formatAndSendError(socket, messageName, id, 'Invalid KEYS_PER_ROW')
			}

			for (let i = 0; i < keysTotal; i++) {
				const row = Math.floor(i / keysPerRow)
				const column = i % keysPerRow

				surfaceManifest.controls[`${row}/${column}`] = {
					row,
					column,
				}
			}

			gridSize = {
				columns: keysPerRow,
				rows: Math.ceil(keysTotal / keysPerRow),
			}

			if (params.BITMAPS !== undefined && !isFalsey(params.BITMAPS)) {
				let streamBitmapSize = Number(params.BITMAPS)
				if (isNaN(streamBitmapSize) || streamBitmapSize < 5) {
					// If it looks like a boolean value, use the old hardcoded size
					streamBitmapSize = 72
				}

				surfaceManifest.stylePresets.default.bitmap = { w: streamBitmapSize, h: streamBitmapSize }
			}

			const streamColors = parseStringParamWithBooleanFallback(['hex', 'rgb'], 'hex', params.COLORS) || undefined
			surfaceManifest.stylePresets.default.colors = streamColors

			surfaceManifest.stylePresets.default.text = params.TEXT !== undefined && isTruthy(params.TEXT)
			surfaceManifest.stylePresets.default.textStyle = params.TEXT_STYLE !== undefined && isTruthy(params.TEXT_STYLE)
		}

		socketLogger.debug(`add surface "${id}"`)

		// Negotiate the bitmap encoding. Defaults to rgb when absent or unknown, so older satellites
		// (and any reporting a format we didn't advertise in CAPS) keep receiving raw rgb pixels.
		const bitmapFormat = parseSatelliteBitmapFormat(params.BITMAP_FORMAT)

		// The encoding of output variable values. Defaults to string when absent or unknown, so older satellites
		// keep receiving the text of each value
		const variableEncoding = parseSatelliteVariableEncoding(params.VARIABLE_ENCODING) ?? 'string'

		const supportsBrightness = params.BRIGHTNESS === undefined || isTruthy(params.BRIGHTNESS)
		const supportsLockedState =
			params.PINCODE_LOCK !== undefined && (params.PINCODE_LOCK === 'FULL' || params.PINCODE_LOCK === 'PARTIAL')
		const canChangePage =
			typeof params.CAN_CHANGE_PAGE === 'string' && params.CAN_CHANGE_PAGE ? params.CAN_CHANGE_PAGE : undefined
		const controlEvents = parseSatelliteControlEvents(params.CONTROL_EVENTS)

		// Present (even empty) to opt in to DEVICE-NAME
		let defaultName: string | null = null
		if (params.DEFAULT_NAME !== undefined) {
			if (params.DEFAULT_NAME === true) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing value for DEFAULT_NAME')
			}
			defaultName = params.DEFAULT_NAME.trim()
			if (defaultName.length > MAX_DEFAULT_NAME_LENGTH) {
				return this.#formatAndSendError(
					socket,
					messageName,
					id,
					`DEFAULT_NAME is longer than ${MAX_DEFAULT_NAME_LENGTH} characters`
				)
			}
		}

		let transferVariables: SatelliteTransferableValue[]
		try {
			transferVariables = parseTransferableValues(params.VARIABLES)
		} catch (_e) {
			return this.#formatAndSendError(socket, messageName, id, 'Invalid VARIABLES')
		}

		let configFields: SatelliteConfigFields | undefined
		if (params.CONFIG_FIELDS) {
			let decoded: unknown
			try {
				decoded = JSON.parse(Buffer.from(String(params.CONFIG_FIELDS), 'base64').toString())

				const parsed = SatelliteConfigFieldsSchema.safeParse(decoded)
				if (!parsed.success) {
					socketLogger.error(`Config fields validation failed: ${z.prettifyError(parsed.error)}`)
					return this.#formatAndSendError(socket, messageName, id, 'Invalid CONFIG_FIELDS')
				}
				configFields = parsed.data
			} catch (_e) {
				return this.#formatAndSendError(socket, messageName, id, 'Invalid CONFIG_FIELDS')
			}
		}

		const processedConfigFields = configFields
			? sanitizePluginConfigFields(socketLogger, translateSatelliteConfigFields(configFields))
			: undefined

		const device = this.#surfaceController.addSatelliteDevice({
			connectionId: socketState.clientId,
			gridSize,
			socket,
			deviceId: id,
			serial: serial,
			serialIsUnique: params.SERIAL_IS_UNIQUE !== undefined ? isTruthy(params.SERIAL_IS_UNIQUE) : true,
			productName: `${params.PRODUCT_NAME}`,
			supportsBrightness,
			transferVariables,
			supportsLockedState,
			surfaceManifestFromClient,
			surfaceManifest,
			configFields: processedConfigFields,
			canChangePage,
			bitmapFormat,
			variableEncoding,
			controlEvents,
			defaultName,
		})

		this.#devices.set(id, {
			id: id,
			socket: socket,
			device: device,
			serial,
			productName: `${params.PRODUCT_NAME}`,
		})

		socket.sendMessage(messageName, 'OK', id, {})
		this.events.emit('status')
	}

	/**
	 *
	 */
	#findDeviceById(id: string): SatelliteDevice | undefined {
		for (const device of this.#devices.values()) {
			if (device.id === id) return device
		}
		return undefined
	}

	/**
	 * Process a command from a client
	 */
	#handleCommand(
		socketLogger: Logger,
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState,
		line: string
	): void {
		if (!line.trim().toUpperCase().startsWith('PING')) {
			socketLogger.silly(`received "${line}"`)
		}

		const { command: cmd, body } = splitSatelliteCommand(line)
		const params = parseLineParameters(body)
		const command = cmd.toUpperCase()

		const encryption = socketState.encryption
		if (
			encryption.state === 'plaintext' &&
			!encryption.options.includes(SATELLITE_ENCRYPTION_PLAINTEXT) &&
			!PLAINTEXT_COMMANDS_WHEN_REQUIRED.has(command)
		) {
			socketLogger.info(`Closing plaintext connection, as encryption is required`)
			this.#formatAndSendError(
				socket,
				command,
				undefined,
				'This Companion requires an encrypted connection. Please update your Satellite client.'
			)
			socket.destroy()
			return
		}
		const approval = this.#connectionApproval(socket, socketState)
		if (approval === 'blocked' && !PLAINTEXT_COMMANDS_WHEN_REQUIRED.has(command)) {
			// A blocked key is closed after the handshake, so this is a blocked address
			socketLogger.info(`Closing plaintext connection from a blocked address`)
			this.#formatAndSendError(socket, command, undefined, 'This satellite is blocked in Companion')
			socket.destroy()
			return
		}
		// Anything but ENCRYPT-START in plaintext means it is staying in plaintext
		if (encryption.state === 'plaintext' && command !== 'ENCRYPT-START') this.#markListed(socketState)
		if (approval === 'pending' && (command === 'ADD-DEVICE' || command === 'ADD-SUB')) {
			if (command === 'ADD-DEVICE') this.#recordAttemptedSurface(socketState, params)
			this.#formatAndSendError(
				socket,
				command,
				typeof params.DEVICEID === 'string' ? params.DEVICEID : undefined,
				'Waiting for approval in Companion'
			)
			return
		}

		switch (command) {
			case 'ENCRYPT-START':
				this.#encryptStart(socketLogger, socket, socketState, line, params)
				break
			case 'ADD-DEVICE':
				this.#addDevice(socketLogger, socket, socketState, params)
				break
			case 'REMOVE-DEVICE':
				this.#removeDevice(socketLogger, socket, params)
				break
			case 'KEY-PRESS':
				this.#keyPress(socket, params)
				break
			case 'KEY-ROTATE':
				this.#keyRotate(socket, params)
				break
			case 'SET-VARIABLE-VALUE':
				this.#setVariableValue(socket, params)
				break
			case 'PINCODE-KEY':
				this.#pincodeKey(socket, params)
				break
			case 'ADD-SUB':
				this.#addSub(socketLogger, socket, socketState, params)
				break
			case 'REMOVE-SUB':
				this.#removeSub(socket, socketState, params)
				break
			case 'SUB-PRESS':
				this.#subPress(socket, socketState, params)
				break
			case 'SUB-ROTATE':
				this.#subRotate(socket, socketState, params)
				break
			case 'FIRMWARE-UPDATE-INFO':
				this.#firmwareUpdateInfo(socket, params)
				break
			case 'CHANGE-PAGE':
				this.#changePage(socket, params)
				break
			case 'DEVICE-APPEARANCE':
				this.#deviceAppearance(socket, params)
				break
			case 'BITMAP-CACHE':
				this.#bitmapCacheSize(socket, params)
				break
			case 'BITMAP-COST':
				this.#bitmapCost(socket, params)
				break
			case 'CLIENT-INFO':
				this.#clientInfo(socket, socketState, params)
				break
			case 'PING':
				// The ping's payload, if any, is echoed back as the rest of the line
				socket.sendMessage(body ? `PONG ${body}` : 'PONG', null, null, {})
				break
			case 'PONG':
				// Nothing to do
				// TODO - track timeouts?
				break
			case 'QUIT':
				socket.destroy()
				break
			default:
				socket.sendMessage('ERROR', null, null, {
					MESSAGE: `Unknown command: ${cmd.toUpperCase()}`,
				})
		}
	}

	/**
	 * Set up a client socket
	 */
	initSocket(socketLogger: Logger, socket: SatelliteSocketWrapper): SatelliteInitSocketResult {
		socketLogger.info(`new connection`)

		const clientId = nanoid()

		const beginLine = this.#formatBegin()
		const options = this.#encryptionOptions()
		const capsLine = this.#formatCaps({ ENCRYPTION: options.join(',') })

		const socketState: SatelliteSocketState = {
			clientId,
			connectedAt: Date.now(),
			clientInfo: { name: null, appName: null, appVersion: null },
			listed: false,
			listTimer: null,
			subscriptions: new Map(),
			writeQueue: new ImageWriteQueue(socketLogger, async (subId: string, image: ImageResult) => {
				const sub = socketState.subscriptions.get(subId)
				if (!sub) return
				try {
					await this.#sendSubState(socket, subId, sub.style, sub.bitmapFormat, image)
				} catch (e) {
					socketLogger.debug(`sendSubState failed: ${stringifyError(e)}`)
				}
			}),
			encryption: { state: 'plaintext', beginLine, capsLine, options },
			attemptedSurfaces: [],
		}
		socket.sendLine(`${beginLine}\n`)
		socket.sendLine(`${capsLine}\n`)

		// Register the per-socket state only once the handshake has been sent, so a failure while
		// sending it doesn't leave an orphaned entry in the map (the caller wires up cleanup around
		// the value returned below).
		this.#socketStates.set(socket, socketState)
		const addressClientId = satelliteAddressClientId(socket.remoteAddress)
		if (addressClientId) this.#trust.touchClient(addressClientId, socket.remoteAddress ?? null)
		socketState.listTimer = setTimeout(() => this.#markListed(socketState), LIST_PLAINTEXT_AFTER_MS)

		const lineBuffer = new SatelliteLineBuffer(MAX_LINE_LENGTH)
		const processLines = (data: string | Uint8Array) => {
			const wasPlaintext = socketState.encryption.state === 'plaintext'
			const { lines, overflow } = lineBuffer.push(data)

			for (const line of lines) {
				if (socket.destroyed) return
				try {
					this.#handleCommand(socketLogger, socket, socketState, line)
				} catch (e) {
					socketLogger.error(`Error processing command: ${stringifyError(e)}`)
				}

				// Anything after ENCRYPT-START is not part of the encrypted session, so is discarded
				if (wasPlaintext && socketState.encryption.state !== 'plaintext') {
					lineBuffer.clear()
					return
				}
			}

			// A client streaming data without ever sending a newline ("buffer bomb")
			if (overflow) {
				socketLogger.warn(`Closing connection: line exceeded ${MAX_LINE_LENGTH} bytes`)
				this.#formatAndSendError(socket, 'ERROR', undefined, 'Line too long')
				socket.destroy()
			}
		}

		return {
			processMessage: (data) => {
				if (socket.destroyed) return
				if (socketState.encryption.state !== 'plaintext') {
					socketLogger.warn('Closing connection: plaintext received after ENCRYPT-START')
					socket.destroy()
					return
				}
				processLines(data)
			},
			processNoiseMessage: (message) => {
				if (socket.destroyed) return
				const encryption = socketState.encryption
				if (encryption.state === 'plaintext') {
					socket.destroy()
					return
				}

				let plaintext: Uint8Array | null
				try {
					plaintext = encryption.session.receive(message)
				} catch (e) {
					// No error is sent: the session can't be trusted any more
					socketLogger.info(`Closing encrypted connection: ${stringifyError(e)}`)
					socket.destroy()
					return
				}

				if (encryption.state === 'handshake') {
					if (encryption.session.isComplete) {
						clearTimeout(encryption.timeout)
						lineBuffer.clear()
						this.#completeHandshake(socketLogger, socket, socketState, encryption.session)
					}
				} else if (plaintext !== null && plaintext.length > 0) {
					processLines(plaintext)
				}
			},
			cleanupDevices: () => {
				let count = 0
				for (const [key, device] of this.#devices.entries()) {
					if (device.socket === socket) {
						this.#surfaceController.removeDevice(device.device.info.surfaceId, { physicallyGone: true })
						this.#devices.delete(key)
						count++
					}
				}
				const socketState = this.#socketStates.get(socket)
				if (socketState) {
					for (const sub of socketState.subscriptions.values()) sub.releaseDisplayed?.()
					if (socketState.encryption.state === 'handshake') clearTimeout(socketState.encryption.timeout)
					if (socketState.listTimer) clearTimeout(socketState.listTimer)
				}
				this.#socketStates.delete(socket)
				this.events.emit('status')
				return count
			},
		}
	}

	#formatBegin(): string {
		return formatSatelliteLine('BEGIN', null, null, {
			CompanionVersion: this.#serviceApi.appInfo.appBuild,
			ApiVersion: API_VERSION,
		})
	}

	#formatCaps(extra: SatelliteMessageArgs): string {
		return formatSatelliteLine('CAPS', null, null, {
			SUBSCRIPTIONS: !!this.#userconfig.getKey('satellite_subscriptions_enabled'),
			NONSQUARE: true,
			BITMAP_FORMATS: SATELLITE_BITMAP_FORMATS.join(','),
			ROTARY_AMOUNT: true,
			BITMAP_CACHE: true,
			...extra,
		})
	}

	/** How a new session may continue, most preferred first */
	#encryptionOptions(): string[] {
		const required = !!this.#userconfig.getKey('satellite_encryption_required')
		return required ? [...SATELLITE_NOISE_PROTOCOLS] : [...SATELLITE_NOISE_PROTOCOLS, SATELLITE_ENCRYPTION_PLAINTEXT]
	}

	#approvalRequired(): boolean {
		return !!this.#userconfig.getKey('satellite_approval_required')
	}

	/** Who the client is: its key once encrypted, else its address. Null during the handshake, or with no address */
	#connectionClientId(socket: SatelliteSocketWrapper, socketState: SatelliteSocketState): string | null {
		switch (socketState.encryption.state) {
			case 'plaintext':
				return satelliteAddressClientId(socket.remoteAddress)
			case 'handshake':
				return null
			case 'encrypted':
				return socketState.encryption.clientId
			default:
				assertNever(socketState.encryption)
				return null
		}
	}

	/** Whether the client is approved. Null when it doesn't need approving */
	#connectionApproval(
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState
	): SatelliteClientApproval | null {
		if (socketState.encryption.state === 'handshake') return null

		const clientId = this.#connectionClientId(socket, socketState)
		const state = clientId ? this.#trust.getClientState(clientId) : null
		if (state) return state
		return this.#approvalRequired() ? 'pending' : null
	}

	/**
	 * Upgrade the connection to an encrypted session
	 */
	#encryptStart(
		socketLogger: Logger,
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState,
		line: string,
		params: ParsedParams
	): void {
		const messageName = 'ENCRYPT-START'
		const encryption = socketState.encryption
		if (encryption.state !== 'plaintext') {
			return this.#formatAndSendError(socket, messageName, undefined, 'Encryption has already been started')
		}

		const hasDevices = [...this.#devices.values()].some((device) => device.socket === socket)
		if (hasDevices || socketState.subscriptions.size > 0) {
			return this.#formatAndSendError(
				socket,
				messageName,
				undefined,
				'ENCRYPT-START must come before any device or subscription'
			)
		}

		const protocol = params.PROTOCOL
		if (
			typeof protocol !== 'string' ||
			protocol === SATELLITE_ENCRYPTION_PLAINTEXT ||
			!encryption.options.includes(protocol)
		) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Unsupported PROTOCOL')
		}

		const maxMessageSize = parseSatelliteMaxMessageSize(params.MAX_MESSAGE_SIZE)
		if (maxMessageSize === null) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Invalid MAX_MESSAGE_SIZE')
		}

		socketLogger.debug(`starting encryption with ${protocol}`)

		// The line buffer has already removed the terminator
		const prologue = buildSatelliteNoisePrologue(encryption.beginLine, encryption.capsLine, line)
		const session = new SatelliteNoiseSession(this.#trust.serverKeyPair, prologue, maxMessageSize, (message) =>
			socket.writeNoiseMessage(message)
		)

		// The last plaintext line, after which both directions are Noise messages
		socket.sendMessage(messageName, 'OK', null, {})
		socket.startNoiseFraming(session)

		const timeout = setTimeout(() => {
			socketLogger.info('Closing connection: the encryption handshake timed out')
			socket.destroy()
		}, SATELLITE_HANDSHAKE_TIMEOUT_MS)

		socketState.encryption = { state: 'handshake', session, timeout }
		this.events.emit('status')
	}

	#completeHandshake(
		socketLogger: Logger,
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState,
		session: SatelliteNoiseSession
	): void {
		const remoteKey = session.remoteStaticKey
		if (!remoteKey) {
			socket.destroy()
			return
		}
		const clientId = satelliteKeyClientId(remoteKey)
		const fingerprint = formatSatelliteKeyFingerprintSync(remoteKey)
		const address = socket.remoteAddress ?? null

		const state = this.#trust.getClientState(clientId)
		if (state === 'blocked') {
			socketLogger.info(`Closing connection from blocked satellite ${fingerprint}`)
			socket.destroy()
			return
		}

		if (state) {
			this.#trust.touchClient(clientId, address)
		} else if (!this.#approvalRequired()) {
			// Remembered, so that it is listed while offline, and stays approved if approval is required later
			this.#trust.setClientState(clientId, 'approved', address)
		}

		socketState.encryption = { state: 'encrypted', session, clientId, fingerprint }
		const approval = this.#connectionApproval(socket, socketState)
		socketLogger.info(`encrypted session with ${approval} satellite ${fingerprint}`)

		// Sent again inside the session, as only these copies are protected from tampering
		socket.sendLine(`${this.#formatBegin()}\n`)
		socket.sendLine(`${this.#formatCaps({ APPROVED: approval === 'approved' })}\n`)

		// It may already be listed, if it sent something before ENCRYPT-START
		if (socketState.listed) this.events.emit('status')
		else this.#markListed(socketState)
	}

	/**
	 * Show a connection to the user, once it is encrypted or staying in plaintext. Until then it may be about to start
	 * encrypting, which would change how it is shown, so it would flicker
	 */
	#markListed(socketState: SatelliteSocketState): void {
		if (socketState.listed || socketState.encryption.state === 'handshake') return

		socketState.listed = true
		if (socketState.listTimer) clearTimeout(socketState.listTimer)
		socketState.listTimer = null
		this.events.emit('status')
	}

	#recordAttemptedSurface(socketState: SatelliteSocketState, params: ParsedParams): void {
		const deviceId = params.DEVICEID
		if (typeof deviceId !== 'string' || typeof params.PRODUCT_NAME !== 'string') return
		const serial = typeof params.SERIAL === 'string' ? params.SERIAL : deviceId
		if (socketState.attemptedSurfaces.some((surface) => surface.deviceId === deviceId)) return
		if (socketState.attemptedSurfaces.length >= MAX_ATTEMPTED_SURFACES) return

		socketState.attemptedSurfaces.push({ deviceId, serial, productName: params.PRODUCT_NAME })
		this.events.emit('status')
	}

	/**
	 * Format and send an error message
	 * @param socket - the client socket
	 * @param messageName - the message name
	 * @param deviceId
	 * @param message - the message. this must not contain any newlines
	 */
	#formatAndSendError(
		socket: SatelliteSocketWrapper,
		messageName: string,
		deviceId: string | undefined,
		message: string
	): void {
		socket.sendMessage(messageName, 'ERROR', deviceId ?? null, { MESSAGE: message })
	}

	/**
	 * Process a key press command
	 * @param socket - the client socket
	 * @param messageName - the message name
	 * @param params - the message parameters
	 */
	#parseDeviceFromMessageAndReportError(
		socket: SatelliteSocketWrapper,
		messageName: string,
		params: ParsedParams
	): SatelliteDevice | undefined {
		if (!params.DEVICEID) {
			this.#formatAndSendError(socket, messageName, undefined, 'Missing DEVICEID')
			return
		}
		const id = `${params.DEVICEID}`
		const device = this.#devices.get(id)
		if (device === undefined || device.socket !== socket) {
			this.#formatAndSendError(socket, messageName, id, 'Device not found')
			return
		}

		return device
	}

	/**
	 * Process a key press command
	 */
	#keyPress(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'KEY-PRESS'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		if (device.device.surfaceManifestFromClient) {
			if (!params.CONTROLID) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing CONTROLID')
			}
			const controlId = `${params.CONTROLID}`

			if (!params.PRESSED) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing PRESSED')
			}
			const pressed = !isFalsey(params.PRESSED)

			if (!device.device.doButtonFromId(controlId, pressed)) {
				return this.#formatAndSendError(socket, messageName, id, 'Unknown CONTROLID')
			}
		} else {
			if (!params.KEY) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing KEY')
			}
			const xy = device.device.parseKeyParam(params.KEY.toString())
			if (!xy) {
				return this.#formatAndSendError(socket, messageName, id, 'Invalid KEY')
			}
			if (!params.PRESSED) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing PRESSED')
			}
			const pressed = !isFalsey(params.PRESSED)

			device.device.doButton(...xy, pressed)
		}

		socket.sendMessage(messageName, 'OK', id, {})
	}

	/**
	 * Process a pincode key command
	 */
	#pincodeKey(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'PINCODE-KEY'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		const key = params.KEY
		if (!key) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing KEY')
		}

		const keyNumber = Number(key)
		if (isNaN(keyNumber) || keyNumber < 0 || keyNumber > 9) {
			return this.#formatAndSendError(socket, messageName, id, 'Invalid KEY')
		}

		device.device.doPincodeKey(keyNumber)

		socket.sendMessage(messageName, 'OK', id, {})
	}

	/**
	 * Process a key rotate command
	 */
	#keyRotate(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'KEY-ROTATE'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		if (device.device.surfaceManifestFromClient) {
			if (!params.CONTROLID) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing CONTROLID')
			}
			const controlId = `${params.CONTROLID}`

			if (params.DIRECTION === undefined) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing DIRECTION')
			}
			const delta = parseSatelliteRotationDelta(params)

			if (!device.device.doRotateFromId(controlId, delta)) {
				return this.#formatAndSendError(socket, messageName, id, 'Unknown CONTROLID')
			}
		} else {
			if (!params.KEY) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing KEY')
			}
			const xy = device.device.parseKeyParam(params.KEY.toString())
			if (!xy) {
				return this.#formatAndSendError(socket, messageName, id, 'Invalid KEY')
			}
			if (params.DIRECTION === undefined) {
				return this.#formatAndSendError(socket, messageName, id, 'Missing DIRECTION')
			}

			const delta = parseSatelliteRotationDelta(params)

			device.device.doRotate(...xy, delta)
		}

		socket.sendMessage(messageName, 'OK', id, {})
	}

	/**
	 * Process a set variable value command
	 */
	#setVariableValue(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'SET-VARIABLE-VALUE'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		const variableName = params.VARIABLE
		if (!variableName || variableName === true) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing VARIABLE')
		}

		const encodedValue = params.VALUE
		if (encodedValue === undefined || encodedValue === true) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing VALUE')
		}

		const encoding = parseSatelliteVariableEncoding(params.ENCODING)
		if (!encoding) {
			return this.#formatAndSendError(socket, messageName, id, 'Invalid ENCODING')
		}

		let variableValue: VariableValue
		try {
			variableValue = decodeSatelliteVariableValue(
				Buffer.from(encodedValue, 'base64').toString(),
				encoding
			) as VariableValue
		} catch {
			return this.#formatAndSendError(socket, messageName, id, 'Invalid VALUE')
		}

		device.device.setVariableValue(variableName, variableValue)
		socket.sendMessage(messageName, 'OK', id, { VARIABLE: variableName })
	}

	#firmwareUpdateInfo(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'FIRMWARE-UPDATE-INFO'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		if (params.UPDATE_URL === undefined || params.UPDATE_URL === true) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing UPDATE_URL')
		}

		const updateUrl = `${params.UPDATE_URL}`
		device.device.updateFirmwareUpdateInfo(updateUrl || null)

		socket.sendMessage(messageName, 'OK', id, {})
	}

	/**
	 * Describe how to draw the face of the surface. This is its own message rather than part of ADD-DEVICE, as the
	 * body image can be large, and the line length is limited
	 */
	#deviceAppearance(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'DEVICE-APPEARANCE'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		if (!params.APPEARANCE || params.APPEARANCE === true) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing APPEARANCE')
		}

		let appearance: SatelliteSurfaceAppearance
		try {
			appearance = parseSurfaceAppearance(params.APPEARANCE, device.device.surfaceLayout)
		} catch (e) {
			// The reason may span lines (from zod), which a message value cannot
			const reason = (e instanceof Error ? e.message : String(e)).replace(/\s*[\r\n]+\s*/g, ' ')
			return this.#formatAndSendError(socket, messageName, id, `Invalid APPEARANCE: ${reason}`)
		}

		device.device.updateAppearance(appearance)
		socket.sendMessage(messageName, 'OK', id, {})
	}

	/** The client describes itself, for the user. Each one sent replaces the last */
	#clientInfo(socket: SatelliteSocketWrapper, socketState: SatelliteSocketState, params: ParsedParams): void {
		const messageName = 'CLIENT-INFO'
		const fields = [
			['name', 'NAME'],
			['appName', 'APP_NAME'],
			['appVersion', 'APP_VERSION'],
		] as const

		const clientInfo: SatelliteClientInfo = { name: null, appName: null, appVersion: null }
		for (const [field, key] of fields) {
			const value = params[key]
			if (value === undefined) continue
			if (value === true) return this.#formatAndSendError(socket, messageName, undefined, `Missing value for ${key}`)

			const text = value.trim()
			if (text.length > MAX_CLIENT_INFO_LENGTH) {
				return this.#formatAndSendError(
					socket,
					messageName,
					undefined,
					`${key} is longer than ${MAX_CLIENT_INFO_LENGTH} characters`
				)
			}
			if (key === 'APP_VERSION' && text && !isValidSatelliteAppVersion(text)) {
				return this.#formatAndSendError(
					socket,
					messageName,
					undefined,
					'APP_VERSION must be a semantic version, or dev'
				)
			}
			clientInfo[field] = text || null
		}

		socketState.clientInfo = clientInfo
		socket.sendMessage(messageName, 'OK', null, {})
		this.events.emit('status')
	}

	#changePage(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'CHANGE-PAGE'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		if (params.DIRECTION === undefined) {
			return this.#formatAndSendError(socket, messageName, id, 'Missing DIRECTION')
		}

		const forward = isTruthy(params.DIRECTION)
		device.device.doChangePage(forward)

		socket.sendMessage(messageName, 'OK', id, {})
	}

	#removeDevice(socketLogger: Logger, socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'REMOVE-DEVICE'
		const device = this.#parseDeviceFromMessageAndReportError(socket, messageName, params)
		if (!device) return
		const id = device.id

		socketLogger.info(`remove surface "${id}"`)

		this.#surfaceController.removeDevice(device.device.info.surfaceId, { physicallyGone: true })
		this.#devices.delete(id)
		socket.sendMessage(messageName, 'OK', id, {})
		this.events.emit('status')
	}

	#addSub(
		socketLogger: Logger,
		socket: SatelliteSocketWrapper,
		socketState: SatelliteSocketState,
		params: ParsedParams
	): void {
		const messageName = 'ADD-SUB'

		if (!this.#userconfig.getKey('satellite_subscriptions_enabled')) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Subscriptions not enabled')
		}

		const subId = params.SUBID
		if (!subId || subId === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing SUBID')
		}
		const subIdStr = String(subId)
		if (!/^[a-zA-Z0-9\-/]+$/.test(subIdStr)) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Invalid SUBID')
		}

		if (socketState.subscriptions.has(subIdStr)) {
			return this.#formatAndSendError(socket, messageName, undefined, 'SUBID already in use')
		}

		const locationStr = params.LOCATION
		if (!locationStr || locationStr === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing LOCATION')
		}
		const locationMatch = String(locationStr).match(/^(\d+)\/(\d+)\/(\d+)$/)
		if (!locationMatch) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Invalid LOCATION')
		}
		const location: ControlLocation = {
			pageNumber: Number(locationMatch[1]),
			row: Number(locationMatch[2]),
			column: Number(locationMatch[3]),
		}

		// Parse style
		let style: SatelliteControlStylePreset
		if (params.STYLE && params.STYLE !== true) {
			let parsed
			try {
				parsed = SatelliteControlStylePresetSchema.safeParse(
					JSON.parse(Buffer.from(String(params.STYLE), 'base64').toString())
				)
			} catch (_e) {
				return this.#formatAndSendError(socket, messageName, undefined, 'Invalid STYLE')
			}
			if (!parsed.success) return this.#formatAndSendError(socket, messageName, undefined, 'Invalid STYLE')
			style = parsed.data
		} else {
			style = {}

			if (params.BITMAP !== undefined && !isFalsey(params.BITMAP)) {
				let bitmapSize = Number(params.BITMAP)
				if (isNaN(bitmapSize) || bitmapSize < 5) {
					bitmapSize = 72
				}
				style.bitmap = { w: bitmapSize, h: bitmapSize }
			}

			const colorsResult = parseStringParamWithBooleanFallback(['hex', 'rgb'], 'hex', params.COLORS)
			if (colorsResult) style.colors = colorsResult
			style.text = params.TEXT !== undefined && isTruthy(params.TEXT)
			style.textStyle = params.TEXT_STYLE !== undefined && isTruthy(params.TEXT_STYLE)
		}

		// The bitmap encoding is negotiated per subscription (a subscription has no device to inherit from),
		// validated against what CAPS advertised, defaulting to rgb for clients that don't opt in.
		const bitmapFormat = parseSatelliteBitmapFormat(params.BITMAP_FORMAT)

		const sub: SatelliteSubscription = {
			subId: subIdStr,
			location,
			style,
			bitmapFormat,
			// A STYLE is taken as given, so its size may not be usable. One too large is scaled down by what draws it,
			// keeping its shape
			releaseDisplayed:
				style.bitmap && isUsableBitmapEdge(style.bitmap.w) && isUsableBitmapEdge(style.bitmap.h)
					? this.#serviceApi.acquireDisplayedLocation(location, {
							width: Math.round(style.bitmap.w),
							height: Math.round(style.bitmap.h),
						})
					: null,
		}
		socketState.subscriptions.set(subIdStr, sub)

		socketLogger.debug(`add subscription "${subIdStr}" for ${locationStr}`)

		socket.sendMessage(messageName, 'OK', null, { SUBID: subIdStr })

		// Send initial state
		const render = this.#serviceApi.getCachedRenderOrGeneratePlaceholder(location)
		socketState.writeQueue.queue(subIdStr, render)
	}

	#removeSub(socket: SatelliteSocketWrapper, socketState: SatelliteSocketState, params: ParsedParams): void {
		const messageName = 'REMOVE-SUB'

		if (!this.#userconfig.getKey('satellite_subscriptions_enabled')) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Subscriptions not enabled')
		}

		const subId = params.SUBID
		if (!subId || subId === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing SUBID')
		}
		const subIdStr = String(subId)

		if (!socketState.subscriptions.has(subIdStr)) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Unknown SUBID')
		}

		socketState.subscriptions.get(subIdStr)?.releaseDisplayed?.()
		socketState.subscriptions.delete(subIdStr)

		socket.sendMessage(messageName, 'OK', null, { SUBID: subIdStr })
	}

	#subPress(socket: SatelliteSocketWrapper, socketState: SatelliteSocketState, params: ParsedParams): void {
		const messageName = 'SUB-PRESS'

		if (!this.#userconfig.getKey('satellite_subscriptions_enabled')) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Subscriptions not enabled')
		}

		const subId = params.SUBID
		if (!subId || subId === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing SUBID')
		}
		const subIdStr = String(subId)

		const sub = socketState.subscriptions.get(subIdStr)
		if (!sub) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Unknown SUBID')
		}

		if (!params.PRESSED) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing PRESSED')
		}
		const pressed = !isFalsey(params.PRESSED)

		const controlId = this.#serviceApi.getControlIdAt(sub.location)
		if (controlId) {
			const surfaceId = `satellite-sub:${socketState.clientId}:${subIdStr}`
			this.#serviceApi.pressControl(controlId, pressed, surfaceId)
		}

		socket.sendMessage(messageName, 'OK', null, { SUBID: subIdStr })
	}

	#subRotate(socket: SatelliteSocketWrapper, socketState: SatelliteSocketState, params: ParsedParams): void {
		const messageName = 'SUB-ROTATE'

		if (!this.#userconfig.getKey('satellite_subscriptions_enabled')) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Subscriptions not enabled')
		}

		const subId = params.SUBID
		if (!subId || subId === true) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing SUBID')
		}
		const subIdStr = String(subId)

		const sub = socketState.subscriptions.get(subIdStr)
		if (!sub) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Unknown SUBID')
		}

		if (params.DIRECTION === undefined) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing DIRECTION')
		}
		const delta = parseSatelliteRotationDelta(params)

		const controlId = this.#serviceApi.getControlIdAt(sub.location)
		if (controlId) {
			const surfaceId = `satellite-sub:${socketState.clientId}:${subIdStr}`
			this.#serviceApi.rotateControl(controlId, delta, surfaceId)
		}

		socket.sendMessage(messageName, 'OK', null, { SUBID: subIdStr })
	}

	/**
	 * Set the budget for the bitmaps the client caches for this connection: opting in, resizing or purging the cache.
	 * This must be synchronous, so that no message can be sent between deciding what to evict and telling the client
	 */
	#bitmapCacheSize(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'BITMAP-CACHE'

		const budgetBytes = parseSatelliteByteCount(params.BYTES)
		if (budgetBytes === null) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Invalid BYTES')
		}

		const cache = socket.bitmapCache
		if (budgetBytes === 0) {
			// Purge: everything goes, and the client may drop its cache once it has the OK
			if (cache) socket.sendMessage('BITMAP-EVICT', null, null, { ALL: true })
			socket.bitmapCache = null
		} else if (cache) {
			const evicted = cache.resize(budgetBytes)
			if (evicted.length > 0 && cache.entryCount === 0) {
				socket.sendMessage('BITMAP-EVICT', null, null, { ALL: true })
			} else {
				sendBitmapEvictions(socket, evicted)
			}
		} else {
			socket.bitmapCache = new SatelliteBitmapCache(budgetBytes)
		}

		socket.sendMessage(messageName, 'OK', null, { BYTES: budgetBytes })
	}

	/**
	 * The client reporting what a cached bitmap really costs it to store.
	 * This must be synchronous, so that no message can be sent between deciding what to evict and telling the client
	 */
	#bitmapCost(socket: SatelliteSocketWrapper, params: ParsedParams): void {
		const messageName = 'BITMAP-COST'

		const bitmapId = params.BITMAP_ID
		if (typeof bitmapId !== 'string' || !bitmapId) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Missing BITMAP_ID')
		}
		const bytes = parseSatelliteByteCount(params.BYTES)
		if (bytes === null) {
			return this.#formatAndSendError(socket, messageName, undefined, 'Invalid BYTES')
		}

		// A report for a bitmap which has since been evicted, or after caching was turned off, is harmless
		const evicted = socket.bitmapCache?.setCost(bitmapId, bytes) ?? []
		sendBitmapEvictions(socket, evicted)
	}

	async #sendSubState(
		socket: SatelliteSocketWrapper,
		subId: string,
		style: SatelliteControlStylePreset,
		bitmapFormat: SatelliteBitmapFormat,
		image: ImageResult
	): Promise<void> {
		await sendSatelliteStyleMessage(socket, 'SUB-STATE', null, { SUBID: subId }, image, style, null, bitmapFormat)
	}

	/**
	 * Process an updated userconfig value.
	 * When the subscriptions feature is toggled, close all connections so clients reconnect and re-read CAPS.
	 */
	updateUserConfig({ key }: UserConfigKeyChange): void {
		if (key === 'satellite_subscriptions_enabled') {
			for (const socket of this.#socketStates.keys()) {
				socket.destroy()
			}
		} else if (key === 'satellite_encryption_required') {
			// Those not yet encrypted were told in CAPS whether plaintext is allowed, so must reconnect to be told again
			for (const [socket, socketState] of this.#socketStates) {
				if (socketState.encryption.state !== 'encrypted') socket.destroy()
			}
		} else if (key === 'satellite_approval_required') {
			// Those not approved must reconnect, to be asked for approval or let in
			for (const [socket, socketState] of this.#socketStates) {
				if (socketState.encryption.state === 'handshake') continue
				if (this.#connectionApproval(socket, socketState) !== 'approved') socket.destroy()
			}
			this.events.emit('status')
		}
	}

	createTrpcRouter() {
		const self = this

		return router({
			watchStatus: publicProcedure.subscription(async function* ({ signal }) {
				const changes = throttleIterator(toIterable(self.events, 'status', signal), 200)
				yield self.getStatus()
				for await (const _change of changes) yield self.getStatus()
			}),

			setClientState: publicProcedure
				.input(z.object({ clientId: SatelliteClientIdSchema, state: z.enum(['approved', 'blocked']) }))
				.mutation(({ input }) => self.setClientState(input.clientId, input.state)),

			forgetClient: publicProcedure
				.input(z.object({ clientId: SatelliteClientIdSchema }))
				.mutation(({ input }) => self.forgetClient(input.clientId)),

			regenerateServerKey: publicProcedure.mutation(() => self.regenerateServerKey()),

			/** Whether a discovered satellite app's api needs logging in. Null when it can't be reached */
			setupAuthEnabled: publicProcedure
				.input(
					z.object({
						satelliteAddresses: z.array(z.string().min(1)).min(1, 'Satellite address is required'),
						satellitePort: z.number().int().min(1).max(65535),
					})
				)
				.query(async ({ input, signal }) =>
					satelliteApiAuthEnabled(
						self.#setupLogger,
						input.satelliteAddresses,
						input.satellitePort,
						signal ?? new AbortController().signal
					)
				),

			/**
			 * Point a discovered satellite app at this Companion, and wait for it to connect, sending its progress.
			 * Unsubscribing cancels it
			 */
			setup: publicProcedure
				.input(
					z.object({
						satelliteAddresses: z.array(z.string().min(1)).min(1, 'Satellite address is required'),
						satellitePort: z.number().int().min(1).max(65535),
						announcedFingerprint: z.string().nullable(),
						companionAddress: z.string().min(1, 'Companion address is required'),
						/** For a satellite whose api requires logging in. Used for this setup only, never stored */
						credentials: z.object({ username: z.string(), password: z.string() }).nullable(),
					})
				)
				.subscription(async function* ({ input, signal }) {
					const abort = new AbortController()
					signal?.addEventListener('abort', () => abort.abort(), { once: true })

					const updates = new EventEmitter<{ progress: [SatelliteSetupProgress] }>()
					const progress = toIterable(updates, 'progress', signal)
					void setupSatellite(
						self.#setupLogger,
						self.#setupHost(),
						{
							satellitePort: input.satellitePort,
							satelliteAddresses: input.satelliteAddresses,
							announcedFingerprint: input.announcedFingerprint,
							companionAddress: input.companionAddress,
						},
						input.credentials,
						abort.signal,
						(update) => updates.emit('progress', update)
					)

					try {
						for await (const [update] of progress) {
							yield update
							if (update.result) return
						}
					} finally {
						abort.abort()
					}
				}),
		})
	}

	#setupHost(): SatelliteSetupHost {
		return {
			serverFingerprint: this.#trust.serverFingerprint,
			encryptionRequired: !!this.#userconfig.getKey('satellite_encryption_required'),
			getClientState: (clientId) => this.#trust.getClientState(clientId),
			approveClient: (clientId) => this.setClientState(clientId, 'approved'),
			findPlaintextConnection: (clientIds) => {
				for (const [socket, socketState] of this.#socketStates) {
					if (socketState.encryption.state !== 'plaintext') continue
					const clientId = this.#connectionClientId(socket, socketState)
					if (clientId && clientIds.includes(clientId)) {
						return { approval: this.#connectionApproval(socket, socketState) }
					}
				}
				return undefined
			},
		}
	}

	/** What the user is shown about satellite clients */
	getStatus(): SatelliteStatus {
		const connections: SatelliteConnectionInfo[] = []
		for (const [socket, socketState] of this.#socketStates) {
			if (!socketState.listed) continue
			const encryption = socketState.encryption
			connections.push({
				id: socketState.clientId,
				transport: socket.transport,
				remoteAddress: socket.remoteAddress ?? null,
				connectedAt: socketState.connectedAt,
				encryption: encryption.state,
				clientId: this.#connectionClientId(socket, socketState),
				fingerprint: encryption.state === 'encrypted' ? encryption.fingerprint : null,
				approval: this.#connectionApproval(socket, socketState),
				surfaces: [...this.#devices.values()]
					.filter((device) => device.socket === socket)
					.map((device) => ({ deviceId: device.id, serial: device.serial, productName: device.productName })),
				clientInfo: socketState.clientInfo,
				attemptedSurfaces: [...socketState.attemptedSurfaces],
			})
		}

		return {
			serverFingerprint: this.#trust.serverFingerprint,
			approvalRequired: this.#approvalRequired(),
			connections,
			knownClients: this.#trust.listClients(),
		}
	}

	/** Approve or block a client. Its connections are closed, so it reconnects and is told in CAPS */
	setClientState(clientId: string, state: 'approved' | 'blocked'): void {
		const address = this.#findConnectionAddress(clientId)
		this.#trust.setClientState(clientId, state, address)
		this.#closeClientConnections(clientId)
	}

	/** Forget a client. It is new again the next time it connects */
	forgetClient(clientId: string): void {
		this.#trust.forgetClient(clientId)
		this.#closeClientConnections(clientId)
	}

	/** Replace Companion's key pair. Every encrypted session is closed, so that its client sees the new key */
	regenerateServerKey(): void {
		this.#trust.regenerateServerKey()
		for (const [socket, socketState] of this.#socketStates) {
			if (socketState.encryption.state !== 'plaintext') socket.destroy()
		}
	}

	#findConnectionAddress(clientId: string): string | null {
		for (const [socket, socketState] of this.#socketStates) {
			if (this.#connectionClientId(socket, socketState) === clientId) return socket.remoteAddress ?? null
		}
		return null
	}

	#closeClientConnections(clientId: string): void {
		for (const [socket, socketState] of this.#socketStates) {
			if (this.#connectionClientId(socket, socketState) === clientId) socket.destroy()
		}
	}

	/**
	 * Called when a button is drawn at a location.
	 * Routes the update to any subscriptions that match.
	 */
	onButtonDrawn(location: ControlLocation, render: ImageResult): void {
		for (const socketState of this.#socketStates.values()) {
			for (const sub of socketState.subscriptions.values()) {
				if (
					sub.location.pageNumber === location.pageNumber &&
					sub.location.row === location.row &&
					sub.location.column === location.column
				) {
					socketState.writeQueue.queue(sub.subId, render)
				}
			}
		}
	}
}

interface SatelliteDevice {
	id: string
	socket: SatelliteSocketWrapper
	device: SurfaceIPSatellite
	serial: string
	productName: string
}

interface SatelliteSubscription {
	subId: string
	location: ControlLocation
	style: SatelliteControlStylePreset
	bitmapFormat: SatelliteBitmapFormat
	/** Stops the location counting as shown at the size of the bitmap. Null when no bitmap is sent */
	releaseDisplayed: ReleaseDisplayedLocation | null
}

/**
 * Upper bound on the number of steps a single KEY-ROTATE/SUB-ROTATE can carry, so a client can't hand
 * actions an absurd rotation amount
 */
const MAX_ROTATION_STEPS = 100

/** How long a plaintext connection which sends nothing waits to be listed, giving it time to start encrypting */
const LIST_PLAINTEXT_AFTER_MS = 2000

interface SatelliteSocketState {
	clientId: string
	connectedAt: number
	clientInfo: SatelliteClientInfo
	/** Shown to the user, once it is clear whether it will encrypt. See #markListed */
	listed: boolean
	listTimer: NodeJS.Timeout | null
	subscriptions: Map<string, SatelliteSubscription>
	writeQueue: ImageWriteQueue<string, [ImageResult]>
	encryption: SatelliteSocketEncryption
	/** What the client tried to add while waiting for approval */
	attemptedSurfaces: SatelliteClientSurface[]
}

type SatelliteSocketEncryption =
	| {
			state: 'plaintext'
			/** The BEGIN and CAPS lines as sent, without their terminator, for the prologue */
			beginLine: string
			capsLine: string
			/** The ENCRYPTION options offered in CAPS */
			options: readonly string[]
	  }
	| { state: 'handshake'; session: SatelliteNoiseSession; timeout: NodeJS.Timeout }
	| {
			state: 'encrypted'
			session: SatelliteNoiseSession
			/** `key:<hex>` */
			clientId: string
			fingerprint: string
	  }

/** The most surfaces remembered from a client waiting for approval, so it can't fill memory */
const MAX_ATTEMPTED_SURFACES = 20

/** Whether an edge of a STYLE bitmap is a size it can be drawn at: a whole pixel at least */
function isUsableBitmapEdge(edge: number): boolean {
	return Number.isFinite(edge) && Math.round(edge) >= 1
}

/**
 * Read a BYTES parameter: a whole number of bytes, written as plain digits. Anything else (missing, empty, signed,
 * fractional, hex or padded) is null
 */
function parseSatelliteByteCount(raw: string | true | undefined): number | null {
	if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null
	const bytes = Number(raw)
	return Number.isSafeInteger(bytes) ? bytes : null
}

/**
 * Resolve the signed rotation delta for a KEY-ROTATE/SUB-ROTATE command from the DIRECTION parameter.
 * DIRECTION is a signed number where the sign is the direction and the magnitude is the number of steps
 * (added in API 1.14.0). `0` is kept as -1 (a single counter-clockwise step) for backwards compatibility
 * with clients that used `0`/`1` as a boolean direction. A non-numeric DIRECTION falls back to the legacy
 * "truthy means clockwise" behaviour.
 * The step count is truncated to a whole number of at least one step, and clamped to {@link MAX_ROTATION_STEPS}.
 */
function parseSatelliteRotationDelta(params: ParsedParams): number {
	const raw = params.DIRECTION

	if (typeof raw === 'string') {
		const num = Number(raw)
		if (Number.isFinite(num)) {
			if (num === 0) return -1
			const steps = Math.max(1, Math.min(MAX_ROTATION_STEPS, Math.trunc(Math.abs(num))))
			return num < 0 ? -steps : steps
		}
	}

	return raw !== undefined && raw >= '1' ? 1 : -1
}

/**
 * Read the APPEARANCE of a DEVICE-APPEARANCE: a base64 JSON description of how to draw the face of the surface.
 *
 * Throws when it cannot be used. It is all or nothing, so one which does not place every control of the layout is
 * refused whole, rather than drawing a face with holes in it.
 */
function parseSurfaceAppearance(
	input: string,
	surfaceLayout: SurfaceSchemaLayoutDefinition
): SatelliteSurfaceAppearance {
	let decoded: unknown
	try {
		decoded = JSON.parse(Buffer.from(input, 'base64').toString())
	} catch {
		throw new Error('it is not base64 encoded JSON')
	}

	const parsed = SatelliteSurfaceAppearanceSchema.safeParse(decoded)
	if (!parsed.success) throw new Error(z.prettifyError(parsed.error))

	const appearance = parsed.data
	const uncovered = Object.keys(surfaceLayout.controls).filter(
		(controlId) => !Object.hasOwn(appearance.controls, controlId)
	)
	if (uncovered.length > 0) throw new Error(`it is missing controls: ${uncovered.join(', ')}`)

	return appearance
}

function parseTransferableValues(input: string | true | undefined): SatelliteTransferableValue[] {
	if (typeof input !== 'string') return []

	const decodedInput = JSON.parse(Buffer.from(input, 'base64').toString())
	if (!decodedInput) return []

	const definitions: SatelliteTransferableValue[] = []

	for (const field of decodedInput) {
		const type = field.type
		if (type !== 'input' && type !== 'output') {
			throw new Error('Invalid transferable value definition')
		}

		const id = field.id
		const name = field.name
		const description = field.description

		if (typeof id !== 'string' || typeof name !== 'string') {
			throw new Error('Invalid transferable value definition')
		}
		if (description && typeof description !== 'string') {
			throw new Error('Invalid transferable value definition')
		}

		definitions.push({
			id,
			type,
			name,
			description: description || undefined,
		})
	}

	return definitions
}
