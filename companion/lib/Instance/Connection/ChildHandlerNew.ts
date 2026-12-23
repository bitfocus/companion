import type express from 'express'
import semver from 'semver'
import { IpcWrapper, type IpcEventHandlers, type IpcMessagePacket } from 'thread-tools'
import { isControlIdOfKind, type SomeControlId } from '@companion-app/shared/ControlId.js'
import {
	EntityModelType,
	type ActionEntityModel,
	type FeedbackEntityModel,
	type ReplaceableActionEntityModel,
	type ReplaceableFeedbackEntityModel,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import type { InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import {
	exprVal,
	isExpressionOrValue,
	optionsObjectToExpressionOptions,
	type ExpressionableOptionsObject,
	type SomeCompanionInputField,
	type UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import {
	describeUntrustedCertificateReason,
	formatCertificateFingerprint,
	untrustedCertificateStatus,
} from '@companion-app/shared/TlsTrust.js'
import { assertNever, type CompanionHTTPRequest, type LogLevel, type OSCMetaArgument } from '@companion-module/base'
import type { SharedUdpSocketMessageJoin, SharedUdpSocketMessageLeave } from '@companion-module/base/host-api'
import type { JsonValue } from '@companion-module/host'
import type { ControlEntityInstance } from '../../Controls/Entities/EntityInstance.js'
import type { IControlStore } from '../../Controls/IControlStore.js'
import LogController, { stringifyLogValue, type Logger } from '../../Log/Controller.js'
import type { DataChannelServer } from '../Common/DataChannelServer.js'
import { HostFramedTransport } from '../Common/FramedMessageChannel.js'
import type { ChildProcessHandlerBase } from '../ProcessManager.js'
import { ActionEntityManager } from './ActionEntityManager.js'
import { getActionExecutionTimeout } from './ActionExecutionTimeout.js'
import type {
	ConnectionChildHandlerApi,
	ConnectionChildHandlerDependencies,
	RunActionExtras,
} from './ChildHandlerApi.js'
import { ConfigPanelSessionState, type ConfigPanelOverlay } from './ConfigPanelOverlay.js'
import type { EntityManagerAdapter, EntityManagerEntity, EntityManagerUpgradeEntity } from './EntityManagerBase.js'
import { FeedbackEntityManager } from './FeedbackEntityManager.js'
import { getFeedbackImageSizeForControl } from './FeedbackImageSize.js'
import type {
	LogMessageMessage,
	ModuleIpcWrapper,
	ModuleToHostEventsNew,
	RecordActionMessage,
	ReportUntrustedCertificateMessage,
	SaveConfigMessage,
	SendOscMessage,
	SetActionDefinitionsMessage,
	SetCompositeElementDefinitionsMessage,
	SetCustomVariableMessage,
	SetFeedbackDefinitionsMessage,
	SetPresetDefinitionsMessage,
	SetStatusMessage,
	SetVariableDefinitionsMessage,
	SetVariableValuesMessage,
	SharedUdpSocketMessageSend,
	UpdateActionInstancesMessage,
	UpdateConfigPanelMessage,
	UpdateFeedbackInstancesMessage,
	UpdateFeedbackValuesMessage,
} from './IpcTypesNew.js'
import { UntrustedCertificateReports } from './UntrustedCertificates.js'

/**
 * How long a press of a config panel button may run, such as a scan of the network. It also ends when the session or
 * the process does
 */
const CONFIG_PANEL_BUTTON_PRESS_TIMEOUT = 5 * 60 * 1000

export class ConnectionChildHandlerNew implements ChildProcessHandlerBase, ConnectionChildHandlerApi {
	logger: Logger

	readonly #ipcWrapper: ModuleIpcWrapper

	readonly #deps: ConnectionChildHandlerDependencies

	readonly connectionId: string

	/** The key to store the module's static config fields under, or null when they must not be stored */
	readonly #configFieldsCacheKey: string | null

	#hasHttpHandler = false

	hasRecordActionsHandler: boolean = false
	usesNewConfigLayout: boolean = true

	/** The fields from the module's `ConfigFields` export, or null when they must be requested from the module */
	#staticConfigFields: SomeCompanionInputField[] | null = null

	/** The config panel session, when the module supports them */
	#configPanel: ConfigPanelSessionState | null = null

	readonly #untrustedCertificates = new UntrustedCertificateReports()
	/**
	 * The latest report of each field which arrived while the module was initialising, before its config fields were
	 * known. Null once they are
	 */
	#pendingCertificateReports: Map<string, ReportUntrustedCertificateMessage> | null = new Map()

	readonly #actionManager: ActionEntityManager
	readonly #feedbackManager: FeedbackEntityManager

	/**
	 * Current label of the connection
	 */
	#label: string

	/**
	 * Unsubscribe listeners, for use during cleanup
	 */
	#unsubListeners: () => void

	constructor(
		deps: ConnectionChildHandlerDependencies,
		dataChannel: DataChannelServer,
		connectionId: string,
		apiVersion0: string,
		configFieldsCacheKey: string | null,
		onRegister: (verificationToken: string) => Promise<void>
	) {
		this.logger = LogController.createLogger(`Instance/Connection/${connectionId}`)

		const apiVersion = semver.parse(apiVersion0)
		if (!apiVersion) throw new Error(`Failed to parse apiVersion "${apiVersion0}"`)

		this.#deps = deps

		this.connectionId = connectionId
		this.#configFieldsCacheKey = configFieldsCacheKey
		this.#label = connectionId // Give a default label until init is called

		const funcs: IpcEventHandlers<ModuleToHostEventsNew> = {
			register: async (msg) => {
				// Call back to ProcessManager to handle registration
				await onRegister(msg.verificationToken)

				return {
					connectionId: this.connectionId,
					moduleApiVersion: apiVersion0,
				}
			},
			'log-message': this.#handleLogMessage.bind(this),
			'set-status': this.#handleSetStatus.bind(this),
			setActionDefinitions: this.#handleSetActionDefinitions.bind(this),
			setFeedbackDefinitions: this.#handleSetFeedbackDefinitions.bind(this),
			setVariableDefinitions: this.#handleSetVariableDefinitions.bind(this),
			setPresetDefinitions: this.#handleSetPresetDefinitions.bind(this),
			setCompositeElementDefinitions: this.#handleSetCompositeElementDefinitions.bind(this),
			setVariableValues: this.#handleSetVariableValues.bind(this),
			updateFeedbackValues: this.#handleUpdateFeedbackValues.bind(this),
			saveConfig: this.#handleSaveConfig.bind(this),
			'send-osc': this.#handleSendOsc.bind(this),
			recordAction: this.#handleRecordAction.bind(this),
			setCustomVariable: this.#handleSetCustomVariable.bind(this),
			updateConfigPanel: this.#handleUpdateConfigPanel.bind(this),
			reportUntrustedCertificate: this.#handleReportUntrustedCertificate.bind(this),
			sharedUdpSocketJoin: this.#handleSharedUdpSocketJoin.bind(this),
			sharedUdpSocketLeave: this.#handleSharedUdpSocketLeave.bind(this),
			sharedUdpSocketSend: this.#handleSharedUdpSocketSend.bind(this),
		}

		// Framed message transport over the child's data channel socket. Owning the serialization means one
		// JSON.stringify per message and an exact wire byte count for metrics - no object-mode double-encode.
		// Created before the IpcWrapper: its onMessage uses #ipcWrapper lazily (no message arrives until the
		// child connects, after this constructor), so it only arms its listeners now.
		const transport = new HostFramedTransport(
			dataChannel,
			(msg, bytes) => {
				this.#deps.trackIpcMessage(this.connectionId, 'received', bytes)
				this.#ipcWrapper.receivedMessage(msg as IpcMessagePacket)
			},
			() => this.#rejectPendingIpc()
		)

		this.#ipcWrapper = new IpcWrapper(
			funcs,
			(msg) => {
				const bytes = transport.send(msg)
				if (bytes > 0) this.#deps.trackIpcMessage(this.connectionId, 'sent', bytes)
			},
			5000
		)

		this.#actionManager = new ActionEntityManager(
			new ConnectionNewActionManagerAdapter(this.#ipcWrapper),
			this.#deps.controls,
			this.connectionId,
			this.#deps.variables.dependencies
		)
		this.#feedbackManager = new FeedbackEntityManager(
			new ConnectionNewFeedbackManagerAdapter(this.#ipcWrapper, this.#deps.controls),
			this.#deps.controls,
			this.connectionId,
			this.#deps.variables.dependencies,
			this.#deps.renderClock
		)

		this.#unsubListeners = () => transport.destroy()
	}

	/** The manager of the entities of a type */
	#getEntityManager(entityType: EntityModelType): ActionEntityManager | FeedbackEntityManager {
		switch (entityType) {
			case EntityModelType.Action:
				return this.#actionManager
			case EntityModelType.Feedback:
				return this.#feedbackManager
			default:
				assertNever(entityType)
				throw new Error(`Unknown entity type ${entityType}`)
		}
	}

	/**
	 * Initialise the instance class running in the child process
	 */
	async init(config: InstanceConfig): Promise<void> {
		this.logger = LogController.createLogger(`Instance/Connection/${config.label}`)
		this.#label = config.label
		this.#untrustedCertificates.configChanged(config.config)

		// Ensure each entity knows its upgradeIndex
		const allControls = this.#deps.controls.getAllControls()
		for (const [controlId, control] of allControls.entries()) {
			if (!control.supportsEntities) continue

			for (const entity of control.entities.getAllEntitiesWithTransient()) {
				if (entity.connectionId !== this.connectionId) continue

				if (entity.upgradeIndex === undefined) {
					entity.setMissingUpgradeIndex(config.lastUpgradeIndex)
				}

				this.#getEntityManager(entity.type).trackEntity(entity, controlId)
			}
		}

		const msg = await this.#ipcWrapper.sendWithCb(
			'init',
			{
				label: config.label,
				isFirstInit: config.isFirstInit,
				config: config.config,
				secrets: config.secrets,

				lastUpgradeIndex: config.lastUpgradeIndex,
			},
			undefined,
			10000 // Allow more time before timeout, as init is likely to have a lot to do or high cpu contention
		)

		// Save the resulting values
		this.#hasHttpHandler = !!msg.hasHttpHandler
		this.hasRecordActionsHandler = !!msg.hasRecordActionsHandler
		this.usesNewConfigLayout = !msg.disableNewConfigLayout
		this.#staticConfigFields = msg.configFields ?? null
		if (this.#configFieldsCacheKey)
			this.#deps.configFieldsCache.update(this.#configFieldsCacheKey, this.#staticConfigFields)
		this.#configPanel =
			msg.configFields && msg.hasConfigPanelHandler ? new ConfigPanelSessionState(msg.configFields) : null
		config.lastUpgradeIndex = msg.newUpgradeIndex
		// The upgrade scripts may have changed the config
		if (msg.updatedConfig && this.#untrustedCertificates.configChanged(msg.updatedConfig as InstanceConfig['config'])) {
			this.#untrustedCertificatesChanged()
		}
		this.#deps.setConnectionConfig(this.connectionId, msg.updatedConfig, msg.updatedSecrets, msg.newUpgradeIndex)

		const pendingCertificateReports = this.#pendingCertificateReports
		this.#pendingCertificateReports = null
		for (const report of pendingCertificateReports?.values() ?? []) this.#applyCertificateReport(report)

		this.#actionManager.start(config.lastUpgradeIndex)
		this.#feedbackManager.start(config.lastUpgradeIndex)

		// Inform action recorder
		this.#deps.actionRecorder.connectionAvailabilityChange(this.connectionId, true)
	}

	/**
	 * Forward an updated config object to the instance class
	 */
	async updateConfigAndLabel(config: InstanceConfig): Promise<void> {
		this.logger = LogController.createLogger(`Instance/Connection/${config.label}`)
		this.#label = config.label

		if (this.#untrustedCertificates.configChanged(config.config)) this.#untrustedCertificatesChanged()

		await this.#ipcWrapper.sendWithCb('updateConfig', {
			config: config.config,
			secrets: config.secrets,
			label: config.label,
		})
	}

	/**
	 * Fetch the config fields from the instance to show in the ui
	 */
	async requestConfigFields(): Promise<SomeCompanionInputField[]> {
		if (this.#staticConfigFields) return this.#staticConfigFields

		try {
			const res = await this.#ipcWrapper.sendWithCb('getConfigFields', {})
			return res.fields
		} catch (e) {
			this.logger.warn('Error getting config fields: ' + stringifyError(e))
			this.#sendToModuleLog('error', 'Error getting config fields: ' + stringifyError(e))

			throw e
		}
	}

	get hasConfigPanelHandler(): boolean {
		return !!this.#configPanel
	}

	startConfigPanelSession(): void {
		const sessionId = this.#configPanel?.start() ?? null
		if (sessionId === null) return

		this.#ipcWrapper.sendWithCb('startConfigPanel', { sessionId }).catch((e) => {
			this.logger.warn(`Error starting config panel session: ${stringifyError(e)}`)
			// Forget it, so that the next panel to open tries again
			if (!this.#configPanel?.abandon(sessionId)) return
			// Anything it sent before failing is gone, so the open panels must re-read
			this.#deps.configPanelUpdated(this.connectionId)

			// It may have started, with only the reply lost (eg a timeout), so stop it in the module too. The module ignores a
			// stop for any session other than its running one
			this.#ipcWrapper.sendWithCb('stopConfigPanel', { sessionId }).catch((e) => {
				this.logger.warn(`Error stopping a config panel session which failed to start: ${stringifyError(e)}`)
			})
		})
	}

	stopConfigPanelSession(): void {
		const sessionId = this.#configPanel?.stop() ?? null
		if (sessionId === null) return

		this.#deps.configPanelUpdated(this.connectionId)

		this.#ipcWrapper.sendWithCb('stopConfigPanel', { sessionId }).catch((e) => {
			this.logger.warn(`Error stopping config panel session: ${stringifyError(e)}`)
		})
	}

	getConfigPanelOverlay(): ConfigPanelOverlay | null {
		return this.#configPanel?.overlay ?? null
	}

	async pressConfigPanelButton(fieldId: string): Promise<void> {
		const press = this.#configPanel?.beginPress(fieldId) ?? null
		if (!press) throw new Error('The button can not be pressed now')
		const { sessionId, sessionEnded } = press

		// Show it as running in every open panel
		this.#deps.configPanelUpdated(this.connectionId)

		try {
			await this.#ipcWrapper.sendWithCb(
				'pressConfigPanelButton',
				{ sessionId, fieldId },
				undefined,
				CONFIG_PANEL_BUTTON_PRESS_TIMEOUT,
				sessionEnded
			)
		} finally {
			if (this.#configPanel?.endPress(sessionId, fieldId)) this.#deps.configPanelUpdated(this.connectionId)
		}
	}

	getUntrustedCertificates(): ReadonlyMap<string, UntrustedCertificate> {
		return this.#untrustedCertificates.certificates
	}

	/**
	 * Handle a report from the child process of a certificate it did not trust, or of one being trusted
	 */
	async #handleReportUntrustedCertificate(msg: ReportUntrustedCertificateMessage): Promise<void> {
		// A module may connect during init, before the fields to check the report against are known
		if (this.#pendingCertificateReports) {
			this.#pendingCertificateReports.set(msg.fieldId, msg)
			return
		}

		this.#applyCertificateReport(msg)
	}

	#applyCertificateReport(msg: ReportUntrustedCertificateMessage): void {
		const result = this.#untrustedCertificates.report(this.#staticConfigFields, msg)
		switch (result.type) {
			case 'unchanged':
				return
			case 'rejected':
				this.logger.warn(`Ignoring a certificate report: ${result.reason}`)
				return
			case 'reported': {
				const certificate = result.certificate
				this.#sendToModuleLog(
					'warn',
					`The TLS certificate of ${certificate.host}:${certificate.port} is not trusted: ${describeUntrustedCertificateReason(certificate)}. SHA-256 ${formatCertificateFingerprint(certificate.fingerprint)}`
				)
				break
			}
			case 'cleared':
				break
			default:
				assertNever(result)
				return
		}

		this.#untrustedCertificatesChanged()
	}

	#untrustedCertificatesChanged(): void {
		this.#deps.instanceStatus.setErrorOverride(
			this.connectionId,
			untrustedCertificateStatus(this.#untrustedCertificates.certificates.values())
		)
		// The config panels show the certificates
		this.#deps.configPanelUpdated(this.connectionId)
	}

	/**
	 * Handle new content for the config panel session from the child process
	 */
	async #handleUpdateConfigPanel(msg: UpdateConfigPanelMessage): Promise<void> {
		if (!this.#configPanel) return

		const { changed, rejectedIds } = this.#configPanel.applyUpdate(msg)
		if (rejectedIds.length > 0) {
			this.#sendToModuleLog(
				'warn',
				`Ignoring config panel updates for fields which are not dynamic: ${rejectedIds.join(', ')}`
			)
		}
		if (changed) this.#deps.configPanelUpdated(this.connectionId)
	}

	/**
	 * Send all feedback instances to the child process
	 * @access public - needs to be re-run when the topbar setting changes
	 */
	async sendAllFeedbackInstances(): Promise<void> {
		this.#feedbackManager.resendFeedbacks()
	}

	async entityUpdate(entity: ControlEntityInstance, controlId: SomeControlId): Promise<void> {
		if (entity.connectionId !== this.connectionId) throw new Error(`Feedback is for a different connection`)

		this.#getEntityManager(entity.type).trackEntity(entity, controlId)
	}

	/**
	 *
	 */
	async entityLearnValues(
		entity: SomeEntityModel,
		controlId: SomeControlId,
		signal: AbortSignal
	): Promise<ExpressionableOptionsObject | undefined | void> {
		if (entity.connectionId !== this.connectionId) throw new Error(`Entity is for a different connection`)

		if (signal.aborted) return

		try {
			const entityDefinition = this.#deps.instanceDefinitions.getEntityDefinition(
				entity.type,
				this.connectionId,
				entity.definitionId
			)
			if (!entityDefinition) {
				this.logger.warn(`Cannot learn values for unknown entity definition ${entity.definitionId}`)
				return undefined
			}
			const learnTimeout = entityDefinition.learnTimeout

			const parser = this.#deps.controls.createVariablesAndExpressionParser(controlId, null)
			const parseRes = parser.parseEntityOptions(entityDefinition, entity.options, controlId)
			if (!parseRes.ok) {
				this.logger.warn(
					`Failed to parse action options for ${entity.type} ${entity.definitionId}: ${JSON.stringify(parseRes.optionErrors)}`
				)
				throw new Error(`Failed to parse ${entity.type} options. One or more options were invalid`)
			}

			if (signal.aborted) return

			switch (entity.type) {
				case EntityModelType.Action: {
					const msg = await this.#ipcWrapper.sendWithCb(
						'learnAction',
						{
							action: {
								// The module knows the entity by its subscription, if it has one
								id: this.#getEntityManager(entity.type).getSubscriptionId(entity.id) ?? entity.id,
								controlId: controlId,
								actionId: entity.definitionId,
								options: parseRes.parsedOptions,
							},
						},
						undefined,
						learnTimeout,
						signal
					)

					if (!msg.options || signal.aborted) return undefined

					return {
						...entity.options,
						...optionsObjectToExpressionOptions(msg.options, false),
					}
				}
				case EntityModelType.Feedback: {
					const control = this.#deps.controls.getControl(controlId)

					const msg = await this.#ipcWrapper.sendWithCb(
						'learnFeedback',
						{
							feedback: {
								// The module knows the entity by its subscription, if it has one
								id: this.#getEntityManager(entity.type).getSubscriptionId(entity.id) ?? entity.id,
								controlId: controlId,
								feedbackId: entity.definitionId,
								options: parseRes.parsedOptions,

								image: getFeedbackImageSizeForControl(control),
							},
						},
						undefined,
						learnTimeout,
						signal
					)

					if (!msg.options || signal.aborted) return undefined

					return {
						...entity.options,
						...optionsObjectToExpressionOptions(msg.options, false),
					}
				}
				default:
					assertNever(entity)
					break
			}
		} catch (e) {
			// A cancelled learn is not an error
			if (signal.aborted) return

			this.logger.warn('Error learning options: ' + stringifyError(e))
			this.#sendToModuleLog('error', 'Error learning options: ' + stringifyError(e))
		}
	}

	/**
	 * Inform the child instance class about an entity that has been deleted
	 */
	async entityDelete(oldEntity: SomeEntityModel): Promise<void> {
		this.#getEntityManager(oldEntity.type).forgetEntity(oldEntity.id)
	}

	/**
	 * Tell the child instance class to execute an action
	 */
	async actionRun(action: ActionEntityModel, extras: RunActionExtras): Promise<JsonValue | undefined> {
		if (action.connectionId !== this.connectionId) throw new Error(`Action is for a different connection`)
		if (action.disabled) return undefined

		try {
			// This means the new flow is being done, and the options must be parsed at this stage
			const actionDefinition = this.#deps.instanceDefinitions.getEntityDefinition(
				EntityModelType.Action,
				this.connectionId,
				action.definitionId
			)
			if (!actionDefinition) throw new Error(`Failed to find action definition for ${action.definitionId}`)

			// Note: for actions, this doesn't need to be reactive
			const parser = this.#deps.controls.createActionExecutionParser(extras)
			const parseRes = parser.parseEntityOptions(actionDefinition, action.options, extras.controlId)
			if (!parseRes.ok) {
				let location = 'Unknown'

				if (extras.surfaceId && extras.surfaceId.startsWith('trigger'))
					location = `Trigger ${extras.surfaceId.split(':')[1]}`

				if (isControlIdOfKind(extras.controlId, 'bank') && extras.location)
					location = `Button ${extras.location.pageNumber}/${extras.location.row}/${extras.location.column}`

				this.logger.warn(
					`Failed to parse action options for action ${action.definitionId}: ${JSON.stringify(parseRes.optionErrors)}`
				)
				throw new Error(
					`Failed to parse action options. One or more options were invalid\nAction: ${actionDefinition.label} - Location: ${location} - Errors: ${JSON.stringify(parseRes.optionErrors)}`
				)
			}

			const result = await this.#ipcWrapper.sendWithCb(
				'executeAction',
				{
					action: {
						// The module knows the action by its subscription, if it has one
						id: this.#actionManager.getSubscriptionId(action.id) ?? action.id,
						controlId: extras?.controlId,
						actionId: action.definitionId,
						options: parseRes.parsedOptions,
					},

					surfaceId: extras?.surfaceId,
				},
				undefined,
				getActionExecutionTimeout(actionDefinition),
				// Aborting the chain this action belongs to cancels it inside the module too
				extras.abortDelayed
			)

			if (result.success) {
				return result.result
			}

			const message = result.errorMessage || 'Unknown error'
			this.logger.warn(`Error executing action: ${message}`)
			this.#sendToModuleLog('error', `Error executing action: ${message}`)
		} catch (e) {
			// The user aborted the chain, so the action stopping is expected rather than an error
			if (extras.abortDelayed.aborted) return undefined

			this.logger.warn(`Error executing action: ${stringifyError(e)}`)

			this.#sendToModuleLog('error', `Error executing action: ${stringifyError(e, true)}`)

			throw e
		}

		return undefined
	}

	/**
	 * Tell the child instance class to 'destroy' itself
	 */
	async destroy(): Promise<void> {
		// Stop sending entity updates first, so a variable change while the module shuts down can't reach it
		this.#actionManager.destroy()
		this.#feedbackManager.destroy()

		try {
			await this.#ipcWrapper.sendWithCb('destroy', {})
		} catch (e) {
			console.warn(`Destroy for "${this.connectionId}" errored: ${stringifyError(e)}`)
		}

		// Stop ipc commands being received
		this.#unsubListeners()

		// Cleanup any db collections
		// Future: for use in refactoring
		this.cleanup()
	}

	/**
	 * Perform any cleanup
	 */
	cleanup(): void {
		this.#rejectPendingIpc()

		// The module reports them again once it is running. The next process's reports are held until its init returns
		if (this.#untrustedCertificates.clear()) this.#untrustedCertificatesChanged()
		this.#pendingCertificateReports = new Map()

		this.#deps.actionRecorder.connectionAvailabilityChange(this.connectionId, false)
		this.#deps.sharedUdpManager.leaveAllFromOwner(this.connectionId)

		this.#actionManager.destroy()
		this.#feedbackManager.destroy()

		this.#deps.instanceDefinitions.forgetConnection(this.connectionId)
		this.#deps.variables.values.forgetConnection(this.connectionId, this.#label)
		this.#deps.variables.definitions.forgetConnection(this.connectionId, this.#label)
		this.#deps.controls.clearConnectionState(this.connectionId)
	}

	/**
	 * The child has gone away (or been replaced), so nothing sent to it can be answered any more. Fail those
	 * calls now, rather than leaving each to run out its own timeout.
	 */
	#rejectPendingIpc(): void {
		this.#ipcWrapper.rejectAllPending(new Error('Module process is no longer running'))
	}

	/**
	 *
	 */
	executeHttpRequest(req: express.Request, res: express.Response): void {
		if (this.#hasHttpHandler) {
			const requestData: CompanionHTTPRequest = {
				baseUrl: req.baseUrl,
				body: req.body,
				// @ts-expect-error TODO not in types
				headers: req.headers,
				hostname: req.hostname,
				// @ts-expect-error TODO not in types
				ip: req.ip,
				method: req.method,
				originalUrl: req.originalUrl,
				path: req.path,
				// @ts-expect-error TODO not in types
				query: req.query,
			}

			const timeoutMessage = 'handleHttpRequest timeout'

			this.#ipcWrapper
				.sendWithCb(
					'handleHttpRequest',
					{
						request: requestData,
					},
					() => new Error(timeoutMessage)
				)
				.then((msg) => {
					res.status(msg.response.status ?? 200)
					res.set(msg.response.headers ?? {})
					res.send(msg.response.body ?? '')
				})
				.catch((err: unknown) => {
					if (err instanceof Error && err.message.endsWith(timeoutMessage)) {
						res.status(504).send(JSON.stringify({ status: 504, message: 'Gateway Timeout' }))
					} else {
						res.status(500).send(JSON.stringify({ status: 500, message: 'Internal Server Error' }))
					}
				})
		} else {
			res.status(404).send(JSON.stringify({ status: 404, message: 'Not Found' }))
		}
	}

	/**
	 * Handle a log message from the child process
	 */
	async #handleLogMessage(msg: LogMessageMessage): Promise<void> {
		if (msg.level === 'error' || msg.level === 'warn' || msg.level === 'info') {
			// Ignore debug from modules in main log
			const logger = msg.source ? this.logger.child({ source: msg.source }) : this.logger
			logger.log(msg.level, stringifyLogValue(msg.message))
		}

		// Send everything to the 'debug' page
		this.#deps.debugLogLine(this.connectionId, msg.time, msg.source || '', msg.level, stringifyLogValue(msg.message))
	}

	/**
	 * Send a message to the module 'debug' log page
	 */
	#sendToModuleLog(level: LogLevel | 'system', message: string): void {
		this.#deps.debugLogLine(this.connectionId, Date.now(), 'Module', level, message)
	}

	/**
	 * Handle updating instance status from the child process
	 */
	async #handleSetStatus(msg: SetStatusMessage): Promise<void> {
		// this.logger.silly(`Updating status`)

		this.#deps.instanceStatus.updateInstanceStatus(this.connectionId, msg.status, msg.message)

		this.#sendToModuleLog('system', `Status: ${msg.status} - ${msg.message}`)
	}

	/**
	 * Handle settings action definitions from the child process
	 */
	async #handleSetActionDefinitions(msg: SetActionDefinitionsMessage): Promise<void> {
		this.#sendToModuleLog('debug', `Updating action definitions (${Object.keys(msg.actions).length} actions)`)

		this.#deps.instanceDefinitions.setActionDefinitions(this.connectionId, msg.actions)
		this.#actionManager.onEntityDefinitionsChanged()
	}

	/**
	 * Handle settings feedback definitions from the child process
	 */
	async #handleSetFeedbackDefinitions(msg: SetFeedbackDefinitionsMessage): Promise<void> {
		this.#sendToModuleLog('debug', `Updating feedback definitions (${Object.keys(msg.feedbacks).length} feedbacks)`)

		this.#deps.instanceDefinitions.setFeedbackDefinitions(this.connectionId, msg.feedbacks)
		this.#feedbackManager.onEntityDefinitionsChanged()
	}

	/**
	 * Handle updating feedback values from the child process
	 */
	async #handleUpdateFeedbackValues(msg: UpdateFeedbackValuesMessage): Promise<void> {
		this.#deps.trackFeedbackValuesReceived(this.connectionId, msg.values.length)

		// The values are for subscriptions, which can be shared by multiple entities
		this.#feedbackManager.handleFeedbackValues(msg.values)
	}

	/**
	 * Handle updating variable values from the child process
	 */
	async #handleSetVariableValues(msg: SetVariableValuesMessage): Promise<void> {
		if (!this.#label) throw new Error(`Got call to handleSetVariableValues before init was called`)

		this.#deps.trackVariableValuesReceived(this.connectionId, msg.newValues.length)

		this.#deps.variables.values.setVariableValues(this.#label, msg.newValues)
	}

	/**
	 * Handle setting variable definitions from the child process
	 */
	async #handleSetVariableDefinitions(msg: SetVariableDefinitionsMessage): Promise<void> {
		if (!this.#label) throw new Error(`Got call to handleSetVariableDefinitions before init was called`)

		this.#sendToModuleLog('debug', `Updating variable definitions (${msg.variables.length} variables)`)

		this.#deps.variables.definitions.setVariableDefinitions(this.#label, msg.variables)

		this.#deps.trackVariableValuesReceived(this.connectionId, msg.newValues.length)
		this.#deps.variables.values.setVariableValues(this.#label, msg.newValues)
	}

	/**
	 * Handle setting preset definitions from the child process
	 */
	async #handleSetPresetDefinitions(msg: SetPresetDefinitionsMessage): Promise<void> {
		try {
			if (!this.#label) throw new Error(`Got call to handleSetPresetDefinitions before init was called`)

			const presetsMap = new Map(Object.entries(msg.presets))

			// This handler only serves 2.0+ modules, which all support presets being placed as references
			this.#deps.instanceDefinitions.setPresetDefinitions(this.connectionId, presetsMap, msg.uiPresets, true)
		} catch (e) {
			this.logger.error(`setPresetDefinitions: ${stringifyError(e)}`)

			throw new Error(`Failed to set Preset Definitions: ${stringifyError(e)}`)
		}
	}

	async #handleSetCompositeElementDefinitions(msg: SetCompositeElementDefinitionsMessage): Promise<void> {
		try {
			this.#sendToModuleLog('debug', `Updating composite element definitions (${msg.definitions.length} elements)`)

			this.#deps.instanceDefinitions.setCompositeElementDefinitions(this.connectionId, msg.definitions)
		} catch (e) {
			this.logger.error(`setCompositeElementDefinitions: ${stringifyError(e)}`)

			throw new Error(`Failed to set Composite Graphics Element Definitions: ${stringifyError(e)}`)
		}
	}

	/**
	 * Handle saving an updated config and/or secrets object from the child process
	 */
	async #handleSaveConfig(msg: SaveConfigMessage): Promise<void> {
		// The module forgets the report of a field it changed, as for a change from the user
		const config = msg.config
		if (
			typeof config === 'object' &&
			config !== null &&
			!Array.isArray(config) &&
			this.#untrustedCertificates.configChanged(config as InstanceConfig['config'])
		) {
			this.#untrustedCertificatesChanged()
		}

		// Save config and secrets, but do not automatically call this module's updateConfig again
		this.#deps.setConnectionConfig(this.connectionId, msg.config || null, msg.secrets || null, null)
	}

	/**
	 * Handle sending an osc message from the child process
	 */
	async #handleSendOsc(msg: SendOscMessage): Promise<void> {
		const decodedArgs: OSCMetaArgument[] = msg.args.map((arg) => {
			if (arg.type === 'b') {
				return { type: 'b', value: Buffer.from(arg.value, 'base64') }
			} else {
				return arg
			}
		})

		this.#deps.oscSender.send(msg.host, msg.port, msg.path, decodedArgs)
	}

	/**
	 * Handle action recorded by the instance
	 */
	async #handleRecordAction(msg: RecordActionMessage): Promise<void> {
		let delay = msg.delay || 0
		if (isNaN(delay) || delay < 0) delay = 0

		try {
			this.#deps.actionRecorder.receiveAction(
				this.connectionId,
				msg.actionId,
				msg.options,
				delay,
				msg.uniquenessId ?? undefined
			)
		} catch (e) {
			this.logger.error(`Record action failed: ${stringifyError(e)}`)
		}
	}

	/**
	 * Handle the module setting a custom variable
	 */
	async #handleSetCustomVariable(msg: SetCustomVariableMessage): Promise<void> {
		try {
			const failure = this.#deps.variables.custom.setValue(msg.customVariableId, msg.value)
			if (failure) {
				this.logger.warn(`Unable to set the value of variable $(custom:${msg.customVariableId}): ${failure}`)
			}
		} catch (e) {
			this.logger.error(`Set custom variable failed: ${stringifyError(e)}`)
		}
	}

	/**
	 * Inform the child instance class to start or stop recording actions
	 */
	async startStopRecordingActions(recording: boolean): Promise<void> {
		if (!this.hasRecordActionsHandler) throw new Error(`Not supported by connection`)

		await this.#ipcWrapper.sendWithCb('startStopRecordActions', {
			recording: recording,
		})
	}

	/**
	 *
	 */
	async #handleSharedUdpSocketJoin(msg: SharedUdpSocketMessageJoin): Promise<string> {
		const handleId = await this.#deps.sharedUdpManager.joinPort(
			msg.family,
			msg.portNumber,
			this.connectionId,
			(message, rInfo) => {
				this.#ipcWrapper.sendWithNoCb('sharedUdpSocketMessage', {
					handleId,
					portNumber: msg.portNumber,
					message: message.toBase64(),
					source: rInfo,
				})
			},
			(error) => {
				this.#ipcWrapper.sendWithNoCb('sharedUdpSocketError', {
					handleId,
					portNumber: msg.portNumber,
					errorMessage: error.message,
				})
			}
		)
		return handleId
	}
	/**
	 *
	 */
	async #handleSharedUdpSocketLeave(msg: SharedUdpSocketMessageLeave): Promise<void> {
		this.#deps.sharedUdpManager.leavePort(this.connectionId, msg.handleId)
	}
	/**
	 *
	 */
	async #handleSharedUdpSocketSend(msg: SharedUdpSocketMessageSend): Promise<void> {
		this.#deps.sharedUdpManager.sendOnPort(
			this.connectionId,
			msg.handleId,
			msg.address,
			msg.port,
			Buffer.from(msg.message, 'base64')
		)
	}
}

class ConnectionNewActionManagerAdapter implements EntityManagerAdapter<ActionEntityModel> {
	readonly #ipcWrapper: ModuleIpcWrapper

	constructor(ipcWrapper: ModuleIpcWrapper) {
		this.#ipcWrapper = ipcWrapper
	}

	async update(actions: Map<string, EntityManagerEntity<ActionEntityModel> | null>) {
		const updateMessage: UpdateActionInstancesMessage = { actions: {} }

		for (const [id, value] of actions) {
			if (value && !value.entity.disabled) {
				updateMessage.actions[id] = {
					id: id,
					controlId: value.controlId,
					actionId: value.entity.definitionId,
					options: value.parsedOptions,
				}
			} else {
				updateMessage.actions[id] = null
			}
		}

		return this.#ipcWrapper.sendWithCb('updateActions', updateMessage)
	}

	async upgrade(actions: EntityManagerUpgradeEntity<ActionEntityModel>[], currentUpgradeIndex: number) {
		return this.#ipcWrapper
			.sendWithCb('upgradeActions', {
				actions: actions.map((act) => ({
					id: act.entity.id,
					controlId: act.controlId,
					actionId: act.entity.definitionId,
					options: act.entity.options,

					upgradeIndex: act.entity.upgradeIndex ?? null,
				})),
				defaultUpgradeIndex: 0, // Unused
			})
			.then((upgraded) => {
				return upgraded.updatedActions.map(
					(action) =>
						({
							id: action.id,
							type: EntityModelType.Action,
							definitionId: action.actionId,
							options: action.options,
							storeResult: action.storeResult
								? {
										type: 'custom-variable',
										variableName: action.storeResult.variableName,
										createIfNotExists: false,
									}
								: undefined,
							upgradeIndex: currentUpgradeIndex,
						}) satisfies ReplaceableActionEntityModel
				)
			})
	}
}

class ConnectionNewFeedbackManagerAdapter implements EntityManagerAdapter<FeedbackEntityModel> {
	readonly #ipcWrapper: ModuleIpcWrapper
	readonly #controlsStore: IControlStore

	constructor(ipcWrapper: ModuleIpcWrapper, controlsStore: IControlStore) {
		this.#ipcWrapper = ipcWrapper
		this.#controlsStore = controlsStore
	}

	async update(feedbacks: Map<string, EntityManagerEntity<FeedbackEntityModel> | null>) {
		const updateMessage: UpdateFeedbackInstancesMessage = { feedbacks: {} }

		for (const [id, value] of feedbacks) {
			if (value && !value.entity.disabled) {
				const control = this.#controlsStore.getControl(value.controlId)

				updateMessage.feedbacks[id] = {
					id: id,
					controlId: value.controlId,
					feedbackId: value.entity.definitionId,
					options: value.parsedOptions,

					image: getFeedbackImageSizeForControl(control),
				}
			} else {
				updateMessage.feedbacks[id] = null
			}
		}

		return this.#ipcWrapper.sendWithCb('updateFeedbacks', updateMessage)
	}

	async upgrade(feedbacks: EntityManagerUpgradeEntity<FeedbackEntityModel>[], currentUpgradeIndex: number) {
		return this.#ipcWrapper
			.sendWithCb('upgradeFeedbacks', {
				feedbacks: feedbacks.map((fb) => ({
					id: fb.entity.id,
					controlId: fb.controlId,
					feedbackId: fb.entity.definitionId,
					options: fb.entity.options,

					isInverted: isExpressionOrValue(fb.entity.isInverted)
						? fb.entity.isInverted
						: exprVal(!!fb.entity.isInverted),

					upgradeIndex: fb.entity.upgradeIndex ?? null,
				})),
				defaultUpgradeIndex: 0, // Unused
			})
			.then((upgraded) => {
				return upgraded.updatedFeedbacks.map(
					(feedback) =>
						({
							id: feedback.id,
							type: EntityModelType.Feedback,
							definitionId: feedback.feedbackId,
							options: feedback.options,
							style: feedback.style,
							isInverted: isExpressionOrValue(feedback.isInverted)
								? feedback.isInverted
								: exprVal(!!feedback.isInverted),
							upgradeIndex: currentUpgradeIndex,
						}) satisfies ReplaceableFeedbackEntityModel
				)
			})
	}
}
