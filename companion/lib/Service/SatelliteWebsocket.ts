import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import LogController from '../Log/Controller.js'
import { GLOBAL_BIND_ADDRESS } from '../Resources/Constants.js'
import { ServiceBase } from './Base.js'
import { SatelliteSocketWrapper, type ServiceSatelliteApi } from './Satellite/SatelliteApi.js'

/**
 * Class providing the Satellite/Remote Surface api over websockets.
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
export class ServiceSatelliteWebsocket extends ServiceBase {
	readonly #api: ServiceSatelliteApi

	#server: WebSocketServer | undefined = undefined

	/** The number of currently open satellite connections */
	get clientCount(): number {
		return this.#server?.clients.size ?? 0
	}

	constructor(api: ServiceSatelliteApi, userconfig: DataUserConfig) {
		super(userconfig, 'Service/SatelliteWebsocket', null, null)

		this.#api = api

		this.port = 16623

		this.init()
	}

	listen(): void {
		if (this.#server === undefined) {
			try {
				this.#server = new WebSocketServer({
					host: GLOBAL_BIND_ADDRESS,
					port: this.port,
				})

				this.#server.on('error', (e) => {
					this.logger.debug(`listen-socket error: ${stringifyError(e)}`)
				})

				this.#server.on('connection', (socket, req) => {
					const name = req.socket.remoteAddress + ':' + req.socket.remotePort
					const socketLogger = LogController.createLogger(`Service/SatelliteWs/${name}`)

					let lastReceived = Date.now()
					let cleanupDevices: (() => number) | undefined

					const timeoutCheck = setInterval(() => {
						if (lastReceived < Date.now() - 5000) {
							socketLogger.debug('socket timeout')
							// terminate() forces the socket to 'close', which does the cleanup below
							socket.terminate()
						}
					}, 3000)

					// Anchor teardown on the 'close' event so the per-socket state is always cleaned up
					// and the timeout interval always cleared - even if initSocket throws. Otherwise the
					// state map and the interval would leak for every connection that failed to init.
					socket.on('close', () => {
						const count = cleanupDevices?.() ?? 0
						socketLogger.info(`connection closed with ${count} connected surfaces`)

						clearInterval(timeoutCheck)
					})

					socket.on('error', (e) => {
						socketLogger.silly('socket error:', e)
					})

					try {
						const wrapper = new SatelliteWSSocket(socket, req.socket.remoteAddress)
						const api = this.#api.initSocket(socketLogger, wrapper)
						cleanupDevices = api.cleanupDevices

						socket.on('message', (data, isBinary) => {
							lastReceived = Date.now()

							if (!wrapper.usesNoiseFraming) {
								// eslint-disable-next-line @typescript-eslint/no-base-to-string
								api.processMessage(data.toString())
								return
							}

							// Once encrypted, every frame is one Noise message. A text frame isn't part of the protocol
							if (!isBinary) {
								socketLogger.info('Closing connection: text frame after ENCRYPT-START')
								socket.terminate()
								return
							}
							api.processNoiseMessage(rawDataToBuffer(data))
						})
					} catch (e) {
						socketLogger.error(`Failed to initialise satellite connection: ${stringifyError(e)}`)
						socket.terminate()
					}
				})
			} catch (_e) {
				this.logger.debug(`ERROR opening ws port ${this.port} for companion satellite devices`)
			}
		}
	}

	close(): void {
		if (this.#server) {
			this.logger.info('Shutting down')

			for (const client of this.#server.clients) {
				client.terminate()
			}

			this.#server.close()
			this.#server = undefined
		}
	}
}

class SatelliteWSSocket extends SatelliteSocketWrapper {
	readonly #socket: WebSocket
	protected readonly socketAddress: string | undefined
	readonly transport = 'websocket'

	constructor(socket: WebSocket, socketAddress: string | undefined) {
		super()

		this.#socket = socket
		this.socketAddress = socketAddress
	}

	get destroyed(): boolean {
		return this.#socket.readyState !== WebSocket.OPEN
	}

	destroy(): void {
		this.#socket.terminate()
	}

	protected override write(data: string): void {
		this.#socket.send(data)
	}

	override writeNoiseMessage(message: Uint8Array): void {
		this.#socket.send(message, { binary: true })
	}
}

function rawDataToBuffer(data: RawData): Buffer {
	if (Buffer.isBuffer(data)) return data
	if (Array.isArray(data)) return Buffer.concat(data)
	return Buffer.from(data)
}
