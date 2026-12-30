import net, { type Socket } from 'node:net'
import {
	encodeSatelliteTcpFrameHeader,
	NOISE_MAX_MESSAGE_SIZE,
	SatelliteTcpFrameReader,
} from '@companion-app/satellite-protocol'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import LogController from '../Log/Controller.js'
import { GLOBAL_BIND_ADDRESS } from '../Resources/Constants.js'
import { ServiceBase } from './Base.js'
import { SatelliteSocketWrapper, type ServiceSatelliteApi } from './Satellite/SatelliteApi.js'

/**
 * Class providing the Satellite/Remote Surface api over tcp.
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
export class ServiceSatelliteTcp extends ServiceBase {
	readonly #api: ServiceSatelliteApi

	#server: net.Server | undefined = undefined

	readonly #clients = new Set<Socket>()

	/** The number of currently open satellite connections */
	get clientCount(): number {
		return this.#clients.size
	}

	constructor(api: ServiceSatelliteApi, userconfig: DataUserConfig) {
		super(userconfig, 'Service/SatelliteTcp', null, null)

		this.#api = api

		this.port = 16622

		this.init()
	}

	listen(): void {
		this.#server = net.createServer((socket) => {
			const name = socket.remoteAddress + ':' + socket.remotePort
			const socketLogger = LogController.createLogger(`Service/SatelliteTcp/${name}`)

			this.#clients.add(socket)

			socket.setNoDelay(true)

			let cleanupDevices: (() => number) | undefined

			// Anchor all teardown on the 'close' event, which node guarantees fires exactly once for
			// every socket. Registering it before initSocket() runs ensures the socket is always
			// removed from #clients (and any devices cleaned up) even if initialisation throws -
			// otherwise the set would grow without bound and leak memory.
			socket.on('close', () => {
				this.#clients.delete(socket)

				const count = cleanupDevices?.() ?? 0
				socketLogger.info(`connection closed with ${count} connected surfaces`)
			})

			socket.on('error', (e) => {
				socketLogger.silly('socket error:', e)
			})

			// Drop idle connections. Destroy rather than half-close (end), so that a peer which never
			// sends its own FIN still reaches 'close' and gets pruned from #clients.
			socket.setTimeout(5000, () => {
				socketLogger.debug('socket timeout')
				socket.destroy()
			})

			try {
				const wrapper = new SatelliteTcpSocket(socket)
				const api = this.#api.initSocket(socketLogger, wrapper)
				cleanupDevices = api.cleanupDevices

				// Plaintext is passed on as bytes, which the line buffer decodes, so multi-byte UTF-8 characters split
				// across TCP packets are decoded correctly. Once encrypted, the data is length-prefixed Noise messages
				const frames = new SatelliteTcpFrameReader(NOISE_MAX_MESSAGE_SIZE)
				socket.on('data', (data) => {
					if (!wrapper.usesNoiseFraming) {
						api.processMessage(data)
						return
					}

					// No encoding is set on the socket, so it always gives Buffers
					const { messages, invalid } = frames.push(typeof data === 'string' ? Buffer.from(data) : data)
					for (const message of messages) api.processNoiseMessage(message)
					if (invalid) {
						socketLogger.info('Closing connection: invalid Noise frame')
						socket.destroy()
					}
				})
			} catch (e) {
				socketLogger.error(`Failed to initialise satellite connection: ${stringifyError(e)}`)
				socket.destroy()
			}
		})
		this.#server.on('error', (e) => {
			this.logger.debug(`listen-socket error: ${stringifyError(e)}`)
		})

		try {
			this.#server.listen(this.port, GLOBAL_BIND_ADDRESS)
		} catch (_e) {
			this.logger.debug(`ERROR opening tcp port ${this.port} for companion satellite devices`)
		}
	}

	close(): void {
		if (this.#server) {
			this.#server.close()
			this.#server = undefined
		}

		// Disconnect all clients
		this.#clients.forEach((socket) => {
			try {
				socket.destroy()
			} catch (_e) {
				// Ignore failure
			}
		})
		this.#clients.clear()
	}
}

class SatelliteTcpSocket extends SatelliteSocketWrapper {
	readonly #socket: Socket
	readonly transport = 'tcp'

	protected get socketAddress(): string | undefined {
		return this.#socket.remoteAddress
	}

	constructor(socket: Socket) {
		super()

		this.#socket = socket
	}

	get destroyed(): boolean {
		return this.#socket.destroyed
	}

	destroy(): void {
		this.#socket.destroy()
	}

	protected override write(data: string): void {
		this.#socket.write(data)
	}

	override writeNoiseMessage(message: Uint8Array): void {
		// Corked so the header and message go out in one write, without copying them into one buffer
		this.#socket.cork()
		this.#socket.write(encodeSatelliteTcpFrameHeader(message.length))
		this.#socket.write(message)
		this.#socket.uncork()
	}
}
