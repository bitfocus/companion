import type { ClientEditInstanceConfigState } from '@companion-app/shared/Model/Common.js'
import type {
	ClientInstanceConfigBase,
	InstanceVersionUpdatePolicy,
	ModuleInstanceType,
} from '@companion-app/shared/Model/Instance.js'
import type { InstanceEditPanelStore } from './InstanceEditPanelStore'

export interface InstanceConfigSubscriptionHandlers {
	onStarted?: () => void
	onData: (state: ClientEditInstanceConfigState) => void
	onError?: (error: unknown) => void
}

export interface InstanceEditPanelService<TConfig extends ClientInstanceConfigBase> {
	readonly moduleType: ModuleInstanceType
	readonly instanceId: string

	readonly moduleTypeDisplayName: string

	/**
	 * Build the tRPC subscription options that stream the config-fields editor state for this instance.
	 * The generic panel passes the result straight to `useSubscription`.
	 */
	watchConfig: (handlers: InstanceConfigSubscriptionHandlers) => any

	/**
	 * Save the label and config. Rejects with the reason when it can't be saved
	 */
	saveConfig: (panelStore: InstanceEditPanelStore<TConfig>) => Promise<void>

	/**
	 * Change the module and/or version for this instance. Rejects with the reason when it can't be changed.
	 * Routed to the connection or surface endpoint by the concrete service implementation.
	 */
	setModuleAndVersion: (
		moduleId: string,
		versionId: string | null,
		updatePolicy: InstanceVersionUpdatePolicy
	) => Promise<void>

	/**
	 * Press a button of the config, which the module handles. Rejects with the reason when it fails.
	 * Null when this kind of instance has no config buttons
	 */
	pressConfigButton: ((fieldId: string) => Promise<void>) | null

	deleteInstance: (currentLabel: string) => void

	closePanel: () => void
}
