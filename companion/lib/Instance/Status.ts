// import LogController from '../Log/Controller.js'
import { EventEmitter } from 'node:events'
import isEqual from 'fast-deep-equal'
import type { InstanceStatusEntry, InstanceStatusUpdate } from '@companion-app/shared/Model/InstanceStatus.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'

export interface InstanceStatusEvents {
	status_change: [statuses: Record<string, InstanceStatusEntry>]
	uiChange: [change: InstanceStatusUpdate]
}

export class InstanceStatus extends EventEmitter<InstanceStatusEvents> {
	/**
	 * The latest statuses object
	 * levels: null = unknown, see updateInstanceStatus for possible values
	 */
	readonly #instanceStatuses: Record<string, InstanceStatusEntry> = {}
	/** The statuses given by updateInstanceStatus, which an override hides */
	readonly #reportedStatuses = new Map<string, InstanceStatusEntry>()
	/** Errors decided by Companion, shown in place of the reported status */
	readonly #errorOverrides = new Map<string, InstanceStatusEntry>()

	// readonly #logger = LogController.createLogger('Instance/Status')

	createTrpcRouter() {
		const self = this
		const selfEvents: EventEmitter<InstanceStatusEvents> = this
		return router({
			watch: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEvents, 'uiChange', signal)

				yield { type: 'init', statuses: self.#instanceStatuses } satisfies InstanceStatusUpdate

				for await (const [change] of changes) {
					yield change
				}
			}),
		})
	}

	/**
	 * Update the status of an instance
	 */
	updateInstanceStatus(instanceId: string, level: string | null, msg: string | null): void {
		let category: string | null = 'warning'

		switch (level) {
			case null:
				category = null
				break
			case 'ok':
				category = 'good'
				break
			case 'connecting':
				category = 'error'
				level = 'Connecting'
				break
			case 'disconnected':
				category = 'error'
				level = 'Disconnected'
				break
			case 'connection_failure':
				category = 'error'
				level = 'Connection Failure'
				break
			case 'crashed':
				category = 'error'
				level = 'Crashed'
				break
			case 'unknown_error':
				category = 'error'
				level = 'ERROR'
				break
			case 'bad_config':
				category = 'warning'
				level = 'Bad Configuration'
				break
			case 'unknown_warning':
				category = 'warning'
				level = 'Warning'
				break
			case 'initializing':
				category = 'warning'
				level = 'Initializing'
				break
			case 'authentication_failure':
				category = 'warning'
				level = 'Authentication Failure'
				break
			case 'insufficient_permissions':
				category = 'warning'
				level = 'Insufficient Permissions'
				break
			case 'system':
				category = 'error'
				break
			default:
				category = 'warning'
				break
		}

		this.#reportedStatuses.set(instanceId, {
			category: category,
			level: level,
			message: msg?.toString?.() ?? null,
		})
		this.#publishStatus(instanceId)
	}

	/**
	 * Show an error decided by Companion in place of the status the instance reports, until it is cleared with null
	 */
	setErrorOverride(instanceId: string, override: { level: string; message: string } | null): void {
		if (override) {
			this.#errorOverrides.set(instanceId, { category: 'error', level: override.level, message: override.message })
		} else if (!this.#errorOverrides.delete(instanceId)) {
			return
		}
		this.#publishStatus(instanceId)
	}

	#publishStatus(instanceId: string): void {
		const newStatusForInstance = this.#errorOverrides.get(instanceId) ?? this.#reportedStatuses.get(instanceId)
		if (!newStatusForInstance) {
			// An override was cleared before the instance reported a status of its own
			if (this.#instanceStatuses[instanceId]) {
				delete this.#instanceStatuses[instanceId]
				this.emit('uiChange', { type: 'remove', instanceId: instanceId })
				this.emit('status_change', this.#instanceStatuses)
			}
			return
		}

		const oldStatusForInstance: InstanceStatusEntry | undefined = this.#instanceStatuses[instanceId]
		this.#instanceStatuses[instanceId] = newStatusForInstance

		if (!oldStatusForInstance || !isEqual(oldStatusForInstance, newStatusForInstance)) {
			this.emit('uiChange', {
				type: 'update',
				instanceId: instanceId,
				status: newStatusForInstance,
			})

			this.emit('status_change', this.#instanceStatuses)
		}
	}

	/**
	 * Get the status of an instance
	 */
	getInstanceStatus(instanceId: string): InstanceStatusEntry | undefined {
		return this.#instanceStatuses[instanceId]
	}

	/**
	 * Forget the status of an instance
	 */
	forgetInstanceStatus(instanceId: string): void {
		delete this.#instanceStatuses[instanceId]
		this.#reportedStatuses.delete(instanceId)
		this.#errorOverrides.delete(instanceId)

		this.emit('uiChange', {
			type: 'remove',
			instanceId: instanceId,
		})

		this.emit('status_change', this.#instanceStatuses)
	}
}
