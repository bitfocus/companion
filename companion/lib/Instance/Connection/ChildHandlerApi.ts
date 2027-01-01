import type express from 'express'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ActionExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { ActionEntityModel, SomeEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import type { InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import type {
	ExpressionableOptionsObject,
	SomeCompanionInputField,
	UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import type { JsonValue } from '@companion-module/host'
import type { CustomActionRunFrame } from '../../Controls/CustomActionRunFrame.js'
import type { ControlEntityInstance } from '../../Controls/Entities/EntityInstance.js'
import type { IControlStore } from '../../Controls/IControlStore.js'
import type { RenderClock } from '../../Controls/RenderClock.js'
import type { Logger } from '../../Log/Controller.js'
import type { ServiceOscSender } from '../../Service/OscSender.js'
import type { VariablesController } from '../../Variables/Controller.js'
import type { ActionRecorder } from '../ActionRecorder.js'
import type { InstanceDefinitions } from '../Definitions.js'
import type { ChildProcessHandlerBase } from '../ProcessManager.js'
import type { InstanceStatus } from '../Status.js'
import type { ConnectionConfigFieldsCache } from './ConfigFieldsCache.js'
import type { ConfigPanelOverlay } from './ConfigPanelOverlay.js'
import type { InstanceSharedUdpManager } from './SharedUdpManager.js'

export interface ConnectionChildHandlerDependencies {
	readonly controls: IControlStore
	readonly actionRecorder: ActionRecorder
	readonly variables: VariablesController
	readonly oscSender: ServiceOscSender

	readonly instanceDefinitions: InstanceDefinitions
	readonly instanceStatus: InstanceStatus
	readonly sharedUdpManager: InstanceSharedUdpManager

	readonly renderClock: RenderClock

	readonly setConnectionConfig: (
		connectionId: string,
		config: unknown | null,
		secrets: unknown | null,
		newUpgradeIndex: number | null
	) => void
	readonly debugLogLine: (
		connectionId: string,
		time: number | null,
		source: string,
		level: string,
		message: string
	) => void

	/** Record feedback values received from the module child (for metrics) */
	readonly trackFeedbackValuesReceived: (connectionId: string, count: number) => void
	/** Record variable values received from the module child (for metrics) */
	readonly trackVariableValuesReceived: (connectionId: string, count: number) => void
	/** Record an IPC message (and its serialized payload byte size) exchanged with the module child (for metrics) */
	readonly trackIpcMessage: (instanceId: string, direction: 'sent' | 'received', bytes: number) => void
	/** The static config fields of each module version */
	readonly configFieldsCache: ConnectionConfigFieldsCache
	/** What the connection's config panels show has changed: the content of its session, or its untrusted certificates */
	readonly configPanelUpdated: (connectionId: string) => void
}

export interface ConnectionChildHandlerApi extends ChildProcessHandlerBase {
	logger: Logger

	readonly connectionId: string

	hasRecordActionsHandler: boolean
	usesNewConfigLayout: boolean

	/**
	 * Forward an updated config object to the instance class
	 */
	updateConfigAndLabel(config: InstanceConfig): Promise<void>
	/**
	 * Fetch the config fields from the instance to show in the ui
	 */
	requestConfigFields(): Promise<SomeCompanionInputField[]>

	/** Whether the module runs a config panel session while a config panel is open */
	readonly hasConfigPanelHandler: boolean
	/** Start the config panel session, if the module supports it and it is not already running. Safe to call repeatedly */
	startConfigPanelSession(): void
	/** Stop the config panel session, if it is running */
	stopConfigPanelSession(): void
	/** The content of the running config panel session, or null when there is none */
	getConfigPanelOverlay(): ConfigPanelOverlay | null
	/**
	 * Press a button of the config panel. Resolves once the module has handled the press
	 * @throws if the button can't be pressed now, or the module failed to handle the press
	 */
	pressConfigPanelButton(fieldId: string): Promise<void>
	/** The certificates the module reported as not trusted, by the id of their tls-trust field */
	getUntrustedCertificates(): ReadonlyMap<string, UntrustedCertificate>

	/**
	 * Send all feedback instances to the child process
	 * @access public - needs to be re-run when the topbar setting changes
	 */
	sendAllFeedbackInstances(): Promise<void>

	/**
	 * Send the list of changed global variables to the child process. Only defined for modules which check
	 * them themselves; the others are told what they read by the variable dependency registry
	 * @access public - called whenever global variables change
	 */
	readonly sendVariablesChanged?: (changedVariableIds: string[]) => void

	entityUpdate(entity: ControlEntityInstance, controlId: SomeControlId): Promise<void>

	/**
	 *
	 */
	entityLearnValues(
		entity: SomeEntityModel,
		controlId: SomeControlId,
		signal: AbortSignal
	): Promise<ExpressionableOptionsObject | undefined | void>

	/**
	 * Inform the child instance class about an entity that has been deleted
	 */
	entityDelete(oldEntity: SomeEntityModel): Promise<void>

	/**
	 * Tell the child instance class to execute an action
	 */
	actionRun(action: ActionEntityModel, extras: RunActionExtras): Promise<JsonValue | undefined>

	/**
	 *
	 */
	executeHttpRequest(req: express.Request, res: express.Response): void

	/**
	 * Inform the child instance class to start or stop recording actions
	 */
	startStopRecordingActions(recording: boolean): Promise<void>
}

export interface RunActionExtras {
	controlId: SomeControlId
	surfaceId: string | undefined
	location: ControlLocation | undefined
	abortDelayed: AbortSignal
	executionMode: ActionExecutionMode
	/**
	 * The signed rotation amount when this execution was triggered by a rotary action (sign is the
	 * direction, magnitude is the number of steps), or `null` for non-rotary executions (press, trigger).
	 * Exposed to expressions as `$(this:delta)`.
	 */
	rotationDelta: number | null
	/**
	 * The run of a custom action that this execution is part of, or `null` when it is not inside a custom action.
	 * Exposes the inputs of the custom action as `$(inputs:x)`, and holds its local variables for the run.
	 */
	frame: CustomActionRunFrame | null
}
