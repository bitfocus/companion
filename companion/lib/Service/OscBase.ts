import { OscUdpPort, type OscMessage } from '@companion-app/osc'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { ServiceBase } from './Base.js'

/**
 * Abstract class providing base functionality for OSC services.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 2.3.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export abstract class ServiceOscBase extends ServiceBase {
	protected server: OscUdpPort | undefined = undefined

	/**
	 * Start the service if it is not already running
	 */
	protected listen(): void {
		if (this.portConfig) {
			this.port = Number(this.userconfig.getKey(this.portConfig))
		}

		if (this.server === undefined) {
			try {
				const server = new OscUdpPort({
					localAddress: '0.0.0.0',
					localPort: this.port,
					broadcast: true,
				})
				this.server = server

				// Socket errors, such as a failure to bind. Failed sends are reported to the sender instead
				server.on('error', this.handleSocketError.bind(this))
				server.on('decodeError', (e, info) => {
					this.logger.warn(`Bad packet from ${info?.address}:${info?.port}: ${stringifyError(e)}`)
				})
				server.on('message', (message) => this.processIncoming(message))

				server.open()
				this.currentState = true

				if (this.port == 0) {
					this.logger.debug('Ready to send OSC commands')
				} else {
					this.logger.info('Listening on port ' + this.port)
				}
			} catch (e) {
				this.logger.error(`Could not launch: ${stringifyError(e)}`)
			}
		}
	}

	protected close(): void {
		if (this.server) {
			this.server.close()
			this.server = undefined
		}
	}

	/**
	 * Process an incoming message from a client
	 * @param message - the incoming message part
	 */
	protected abstract processIncoming(message: OscMessage): void
}
