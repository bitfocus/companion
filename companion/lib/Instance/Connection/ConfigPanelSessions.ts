import type EventEmitter from 'node:events'
import type { InstanceProcessManagerEvents } from '../ProcessManager.js'
import type { ConnectionChildHandlerApi } from './ChildHandlerApi.js'

export interface ConfigPanelSessionsProcessManager extends EventEmitter<InstanceProcessManagerEvents> {
	getConnectionChild(connectionId: string): ConnectionChildHandlerApi | undefined
}

/**
 * Runs one config panel session per connection while any config panel for it is open, from any client.
 * Each open panel is tracked by the signal of its subscription, so a panel is only ever counted once and is
 * forgotten when it closes. When the connection's process restarts while a panel is open, a new session is started
 * on the new process once it is ready; the old session ended with the old process.
 */
export class ConnectionConfigPanelSessions {
	readonly #processManager: ConfigPanelSessionsProcessManager

	/** The signals of the open panels of each connection */
	readonly #panels = new Map<string, Set<AbortSignal>>()

	constructor(processManager: ConfigPanelSessionsProcessManager) {
		this.#processManager = processManager

		processManager.on('childStateChange', (connectionId) => {
			// Starting is a no-op when the child isn't ready, doesn't support sessions, or already runs one
			if (this.#panels.has(connectionId))
				this.#processManager.getConnectionChild(connectionId)?.startConfigPanelSession()
		})
	}

	/** A config panel for the connection is open until `signal` aborts */
	open(connectionId: string, signal: AbortSignal): void {
		if (signal.aborted) return

		let panels = this.#panels.get(connectionId)
		if (!panels) {
			panels = new Set()
			this.#panels.set(connectionId, panels)
		}
		panels.add(signal)

		// Asked for every panel, not just the first, so that a session which failed to start is retried
		this.#processManager.getConnectionChild(connectionId)?.startConfigPanelSession()

		signal.addEventListener('abort', () => this.#close(connectionId, signal), { once: true })
	}

	#close(connectionId: string, signal: AbortSignal): void {
		const panels = this.#panels.get(connectionId)
		if (!panels?.delete(signal) || panels.size > 0) return

		this.#panels.delete(connectionId)
		this.#processManager.getConnectionChild(connectionId)?.stopConfigPanelSession()
	}
}
