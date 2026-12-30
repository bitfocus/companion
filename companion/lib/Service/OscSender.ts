import type { OscArgumentInput } from '@companion-app/osc'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import { ServiceOscBase } from './OscBase.js'

/**
 * Class providing OSC send services.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 1.0.7
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ServiceOscSender extends ServiceOscBase {
	constructor(userconfig: DataUserConfig) {
		super(userconfig, 'Service/OscSender', null, null)

		this.port = 0

		this.init()
	}

	/**
	 * Process an incoming message from a client
	 */
	protected override processIncoming(): void {}

	/**
	 * Send an OSC command to a host
	 * @param host - the receiving host
	 * @param port - the receiving port
	 * @param path - the OSC path
	 * @param args - arguments to include
	 */
	send(host: string, port: number, path: string, args: OscArgumentInput | OscArgumentInput[]): void {
		if (this.server !== undefined) {
			this.server.sendAsync({ address: path, args: args }, host, port).catch((e: unknown) => {
				this.logger.warn(`Failed to send to ${host}:${port} ${path}: ${stringifyError(e)}`)
			})
		}
	}
}
