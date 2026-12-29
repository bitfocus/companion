import type express from 'express'
import semver from 'semver'
import type { RespawnMonitor } from 'thread-tools'
import { isSomeControlId, type SomeControlId } from '@companion-app/shared/ControlId.js'
import { BANNED_PROPS } from '@companion-app/shared/Expressions.js'
import {
	EntityModelType,
	isValidFeedbackEntitySubType,
	type ActionEntityModel,
	type FeedbackEntityModel,
	type ReplaceableActionEntityModel,
	type ReplaceableFeedbackEntityModel,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import type { InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import {
	convertExpressionOptionsWithoutParsing,
	exprVal,
	optionsObjectToExpressionOptions,
	type ExpressionableOptionsObject,
	type SomeCompanionInputField,
	type UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import type { VariableDefinition } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { Complete } from '@companion-module/base'
import type { CompanionHTTPRequest, CompanionInputFieldBase, LogLevel, OptionsObject } from '@companion-module/base-old'
import type {
	HostToModuleEventsV0,
	LogMessageMessage,
	ActionInstance as ModuleActionInstance,
	FeedbackInstance as ModuleFeedbackInstance,
	ModuleToHostEventsV0,
	ParseVariablesInStringMessage,
	ParseVariablesInStringResponseMessage,
	RecordActionMessage,
	SaveConfigMessage,
	SendOscMessage,
	SetActionDefinitionsMessage,
	SetCustomVariableMessage,
	SetFeedbackDefinitionsMessage,
	SetPresetDefinitionsMessage,
	SetStatusMessage,
	SetVariableDefinitionsMessage,
	SetVariableValuesMessage,
	SharedUdpSocketMessageJoin,
	SharedUdpSocketMessageLeave,
	SharedUdpSocketMessageSend,
	UpdateActionInstancesMessage,
	UpdateFeedbackInstancesMessage,
	UpdateFeedbackValuesMessage,
	UpgradedDataResponseMessage,
	// eslint-disable-next-line n/no-missing-import
} from '@companion-module/base-old/dist/host-api/api.js'
import {
	IpcWrapper as IpcWrapperEJSON,
	type IpcEventHandlers,
	// eslint-disable-next-line n/no-missing-import
} from '@companion-module/base-old/dist/host-api/ipc-wrapper.js'
import type {
	ModuleRegisterMessage,
	ModuleToHostEventsInit,
	// eslint-disable-next-line n/no-missing-import
} from '@companion-module/base-old/dist/host-api/versions.js'
import type { CompanionOptionValues as CompanionOptionValuesNew } from '@companion-module/host'
import type { ControlEntityInstance } from '../../Controls/Entities/EntityInstance.js'
import type { IControlStore } from '../../Controls/IControlStore.js'
import LogController, { stringifyLogValue, type Logger } from '../../Log/Controller.js'
import type { ActionDefinition, FeedbackDefinition } from '../Definitions.js'
import type { ChildProcessHandlerBase } from '../ProcessManager.js'
import { ActionEntityManager } from './ActionEntityManager.js'
import { doesModuleExpectLabelUpdates, doesModuleUseSeparateUpgradeMethod } from './ApiVersions.js'
import type {
	ConnectionChildHandlerApi,
	ConnectionChildHandlerDependencies,
	RunActionExtras,
} from './ChildHandlerApi.js'
import { translateConnectionConfigFields, translateEntityInputFields } from './ConfigFieldsLegacy.js'
import type { ConfigPanelOverlay } from './ConfigPanelOverlay.js'
import type { EntityManagerAdapter, EntityManagerEntity, EntityManagerUpgradeEntity } from './EntityManagerBase.js'
import { FeedbackEntityManager } from './FeedbackEntityManager.js'
import { getFeedbackImageSizeForControl } from './FeedbackImageSize.js'
import { ConvertPresetDefinitions } from './PresetsLegacy.js'
import { VariableValueBatcher } from './VariableValueBatcher.js'

export class ConnectionChildHandlerLegacy implements ChildProcessHandlerBase, ConnectionChildHandlerApi {
	logger: Logger

	readonly #ipcWrapper: IpcWrapperEJSON<HostToModuleEventsV0, ModuleToHostEventsV0>

	readonly #deps: ConnectionChildHandlerDependencies

	/**
	 * Coalesce variable value updates from the module, to avoid flooding the render pipeline when a module
	 * pushes values very frequently (e.g. a stopwatch). Legacy modules run in a child process using an
	 * external base library, so unlike the new module system this throttles after the IPC hop rather than before.
	 */
	readonly #variableValuesBatcher = new VariableValueBatcher<SetVariableValuesMessage['newValues'][number]>((values) =>
		this.#deps.variables.values.setVariableValues(this.#label, values)
	)

	readonly connectionId: string

	#hasHttpHandler = false

	hasRecordActionsHandler: boolean = false
	usesNewConfigLayout: boolean = true

	#expectsLabelUpdates: boolean = false

	readonly #usesSeparateUpgradeMethod: boolean
	readonly #actionManager: ActionEntityManager | null
	readonly #feedbackManager: FeedbackEntityManager | null

	readonly sendVariablesChanged: ((changedVariableIds: string[]) => void) | undefined

	#currentUpgradeIndex: number | null = null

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
		monitor: RespawnMonitor,
		connectionId: string,
		apiVersion0: string,
		onRegister: (verificationToken: string) => Promise<void>
	) {
		this.logger = LogController.createLogger(`Instance/Connection/${connectionId}`)

		const apiVersion = semver.parse(apiVersion0)
		if (!apiVersion) throw new Error(`Failed to parse apiVersion "${apiVersion0}"`)

		this.#deps = deps

		this.connectionId = connectionId
		this.#label = connectionId // Give a default label until init is called
		this.#expectsLabelUpdates = doesModuleExpectLabelUpdates(apiVersion)

		const funcs: IpcEventHandlers<ModuleToHostEventsV0 & ModuleToHostEventsInit> = {
			register: async (msg: ModuleRegisterMessage) => {
				// Call back to ProcessManager to handle registration
				await onRegister(msg.verificationToken)
			},
			'log-message': this.#handleLogMessage.bind(this),
			'set-status': this.#handleSetStatus.bind(this),
			setActionDefinitions: this.#handleSetActionDefinitions.bind(this),
			setFeedbackDefinitions: this.#handleSetFeedbackDefinitions.bind(this),
			setVariableDefinitions: this.#handleSetVariableDefinitions.bind(this),
			setPresetDefinitions: this.#handleSetPresetDefinitions.bind(this),
			setVariableValues: this.#handleSetVariableValues.bind(this),
			updateFeedbackValues: this.#handleUpdateFeedbackValues.bind(this),
			saveConfig: this.#handleSaveConfig.bind(this),
			'send-osc': this.#handleSendOsc.bind(this),
			parseVariablesInString: this.#handleParseVariablesInString.bind(this),
			upgradedItems: this.#handleUpgradedItems.bind(this),
			recordAction: this.#handleRecordAction.bind(this),
			setCustomVariable: this.#handleSetCustomVariable.bind(this),
			sharedUdpSocketJoin: this.#handleSharedUdpSocketJoin.bind(this),
			sharedUdpSocketLeave: this.#handleSharedUdpSocketLeave.bind(this),
			sharedUdpSocketSend: this.#handleSharedUdpSocketSend.bind(this),
		}

		this.#ipcWrapper = new IpcWrapperEJSON(
			funcs,
			(msg) => {
				if (monitor.child) {
					monitor.child.send(msg)
					// payload is already an EJSON string (base-old IpcWrapper serializes it); measure for free
					const bytes = 'payload' in msg && typeof msg.payload === 'string' ? Buffer.byteLength(msg.payload, 'utf8') : 0
					this.#deps.trackIpcMessage(this.connectionId, 'sent', bytes)
				} else {
					this.logger.debug(`Child is not running, unable to send message: ${JSON.stringify(msg)}`)
				}
			},
			5000
		)

		this.#usesSeparateUpgradeMethod = doesModuleUseSeparateUpgradeMethod(apiVersion)
		this.#actionManager = this.#usesSeparateUpgradeMethod
			? new ActionEntityManager(
					new ConnectionLegacyActionManagerAdapter(this.#ipcWrapper),
					this.#deps.controls,
					this.connectionId,
					this.#deps.variables.dependencies
				)
			: null
		this.#feedbackManager = this.#usesSeparateUpgradeMethod
			? new FeedbackEntityManager(
					new ConnectionLegacyFeedbackManagerAdapter(this.#ipcWrapper, this.#deps.controls),
					this.#deps.controls,
					this.connectionId,
					this.#deps.variables.dependencies,
					this.#deps.renderClock
				)
			: null
		// With entity managers, the variable dependency registry tells them about the changes they read
		this.sendVariablesChanged = this.#usesSeparateUpgradeMethod ? undefined : this.#sendVariablesChanged.bind(this)

		const messageHandler = (msg: any) => {
			// payload is an EJSON string here (parsed inside receivedMessage); count it before that
			const bytes = typeof msg?.payload === 'string' ? Buffer.byteLength(msg.payload, 'utf8') : 0
			this.#deps.trackIpcMessage(this.connectionId, 'received', bytes)
			this.#ipcWrapper.receivedMessage(msg)
		}
		monitor.on('message', messageHandler)

		this.#unsubListeners = () => {
			monitor.off('message', messageHandler)
		}
	}

	/** The manager of the entities of a type, if the module uses the separate upgrade method */
	#getEntityManager(entityType: EntityModelType): ActionEntityManager | FeedbackEntityManager | null {
		switch (entityType) {
			case EntityModelType.Action:
				return this.#actionManager
			case EntityModelType.Feedback:
				return this.#feedbackManager
			default:
				assertNever(entityType)
				return null
		}
	}

	/**
	 * Initialise the instance class running in the child process
	 */
	async init(config: InstanceConfig): Promise<void> {
		this.logger = LogController.createLogger(`Instance/Connection/${config.label}`)
		this.#label = config.label

		// Ensure each entity knows its upgradeIndex
		const allControls = this.#deps.controls.getAllControls()
		for (const [controlId, control] of allControls.entries()) {
			if (!control.supportsEntities) continue

			for (const entity of control.entities.getAllEntitiesWithTransient()) {
				if (entity.connectionId !== this.connectionId) continue

				if (entity.upgradeIndex === undefined) {
					entity.setMissingUpgradeIndex(config.lastUpgradeIndex)
				}

				this.#getEntityManager(entity.type)?.trackEntity(entity, controlId)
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

				// If using the old flow, pass all actions and feedbacks for upgrading and initial subscribe calls
				actions: this.#actionManager ? {} : this.#getAllActionInstances(),
				feedbacks: this.#feedbackManager ? {} : this.#getAllFeedbackInstances(),
			},
			undefined,
			10000 // Allow more time before timeout, as init is likely to have a lot to do or high cpu contention
		)

		// Save the resulting values
		this.#hasHttpHandler = !!msg.hasHttpHandler
		this.hasRecordActionsHandler = !!msg.hasRecordActionsHandler
		this.usesNewConfigLayout = !msg.disableNewConfigLayout
		this.#currentUpgradeIndex = config.lastUpgradeIndex = msg.newUpgradeIndex
		this.#deps.setConnectionConfig(this.connectionId, msg.updatedConfig, msg.updatedSecrets, msg.newUpgradeIndex)

		this.#actionManager?.start(config.lastUpgradeIndex)
		this.#feedbackManager?.start(config.lastUpgradeIndex)

		// Inform action recorder
		this.#deps.actionRecorder.connectionAvailabilityChange(this.connectionId, true)
	}

	/**
	 * Forward an updated config object to the instance class
	 */
	async updateConfigAndLabel(config: InstanceConfig): Promise<void> {
		this.logger = LogController.createLogger(`Instance/Connection/${config.label}`)
		this.#label = config.label

		if (this.#expectsLabelUpdates) {
			await this.#ipcWrapper.sendWithCb('updateConfigAndLabel', {
				config: config.config,
				secrets: config.secrets,
				label: config.label,
			})
		} else {
			await this.#ipcWrapper.sendWithCb('updateConfig', config.config)
		}
	}

	/** Config panel sessions are not supported by modules of this api */
	readonly hasConfigPanelHandler = false
	startConfigPanelSession(): void {}
	stopConfigPanelSession(): void {}
	async pressConfigPanelButton(_fieldId: string): Promise<void> {
		throw new Error('Config panel buttons are not supported')
	}
	getConfigPanelOverlay(): ConfigPanelOverlay | null {
		return null
	}
	/** tls-trust fields are not supported by modules of this api */
	getUntrustedCertificates(): ReadonlyMap<string, UntrustedCertificate> {
		return new Map()
	}

	/**
	 * Fetch the config fields from the instance to show in the ui
	 */
	async requestConfigFields(): Promise<SomeCompanionInputField[]> {
		try {
			const res = await this.#ipcWrapper.sendWithCb('getConfigFields', {})
			return translateConnectionConfigFields(res.fields)
		} catch (e) {
			this.logger.warn('Error getting config fields: ' + stringifyError(e))
			this.#sendToModuleLog('error', 'Error getting config fields: ' + stringifyError(e))

			throw e
		}
	}

	/**
	 * Get all the feedback instances for this instance
	 */
	#getAllFeedbackInstances(): Record<string, ModuleFeedbackInstance> {
		const allFeedbacks: Record<string, ModuleFeedbackInstance> = {}

		// Find all the feedbacks on controls
		const allControls = this.#deps.controls.getAllControls()
		for (const [controlId, control] of allControls.entries()) {
			if (!control.supportsEntities) continue

			const controlEntities = control.entities.getAllEntities()
			if (!controlEntities || controlEntities.length === 0) continue

			for (const entity of controlEntities) {
				if (entity.connectionId !== this.connectionId) continue
				if (entity.type !== EntityModelType.Feedback) continue

				const entityModel = entity.asEntityModel(false) as FeedbackEntityModel
				allFeedbacks[entityModel.id] = {
					id: entityModel.id,
					controlId: controlId,
					feedbackId: entityModel.definitionId,
					options: convertExpressionOptionsWithoutParsing(entityModel.options) as OptionsObject, // This is fine, there should be no expressions here

					isInverted: typeof entityModel.isInverted?.value === 'boolean' ? entityModel.isInverted.value : false, // This is fine, there should be no expressions here

					upgradeIndex: entityModel.upgradeIndex ?? null,
					disabled: !!entityModel.disabled,

					image: getFeedbackImageSizeForControl(control),
				}
			}
		}

		return allFeedbacks
	}

	/**
	 * Send all feedback instances to the child process
	 * @access public - needs to be re-run when the topbar setting changes
	 */
	async sendAllFeedbackInstances(): Promise<void> {
		if (this.#feedbackManager) {
			this.#feedbackManager.resendFeedbacks()
			return
		}

		const msg = {
			feedbacks: this.#getAllFeedbackInstances(),
		}

		await this.#ipcWrapper.sendWithCb('updateFeedbacks', msg)
	}

	/**
	 * Send the list of changed variables to the child process, for the old flow (without an entity manager)
	 * which checks them itself for anything to invalidate
	 */
	#sendVariablesChanged(changedVariableIds: string[]): void {
		this.#ipcWrapper.sendWithNoCb('variablesChanged', {
			variablesIds: changedVariableIds,
		})
	}

	/**
	 * Get all the action instances for this instance
	 */
	#getAllActionInstances(): Record<string, ModuleActionInstance> {
		const allActions: Record<string, ModuleActionInstance> = {}

		const allControls = this.#deps.controls.getAllControls()
		for (const [controlId, control] of allControls.entries()) {
			if (!control.supportsEntities) continue

			for (const entity of control.entities.getAllEntities()) {
				if (entity.connectionId !== this.connectionId) continue
				if (entity.type !== EntityModelType.Action) continue

				const entityModel = entity.asEntityModel(false)

				allActions[entity.id] = {
					id: entityModel.id,
					controlId: controlId,
					actionId: entityModel.definitionId,
					options: convertExpressionOptionsWithoutParsing(entityModel.options) as OptionsObject, // This is fine, there should be no expressions here

					upgradeIndex: entityModel.upgradeIndex ?? null,
					disabled: !!entityModel.disabled,
				}
			}
		}

		return allActions
	}

	async entityUpdate(entity: ControlEntityInstance, controlId: SomeControlId): Promise<void> {
		const entityManager = this.#getEntityManager(entity.type)
		if (entityManager) {
			if (entity.connectionId !== this.connectionId) throw new Error(`Feedback is for a different connection`)

			entityManager.trackEntity(entity, controlId)
			return
		}

		const entityModel = entity.asEntityModel(false)
		switch (entityModel.type) {
			case EntityModelType.Action:
				return this.#actionUpdate(entityModel, controlId)
			case EntityModelType.Feedback:
				return this.#feedbackUpdate(entityModel, controlId)
		}
	}

	/**
	 * Inform the child instance class about an updated feedback
	 */
	async #feedbackUpdate(feedback: FeedbackEntityModel, controlId: SomeControlId): Promise<void> {
		if (feedback.connectionId !== this.connectionId) throw new Error(`Feedback is for a different connection`)
		if (feedback.disabled) return

		const control = this.#deps.controls.getControl(controlId)

		await this.#ipcWrapper.sendWithCb('updateFeedbacks', {
			feedbacks: {
				[feedback.id]: {
					id: feedback.id,
					controlId: controlId,
					feedbackId: feedback.definitionId,
					options: convertExpressionOptionsWithoutParsing(feedback.options) as OptionsObject, // This is fine, there should be no expressions here

					isInverted: typeof feedback.isInverted?.value === 'boolean' ? feedback.isInverted.value : false, // This is fine, there should be no expressions here

					image: getFeedbackImageSizeForControl(control),

					upgradeIndex: feedback.upgradeIndex ?? null,
					disabled: !!feedback.disabled,
				},
			},
		})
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

		const entityDefinition = this.#deps.instanceDefinitions.getEntityDefinition(
			entity.type,
			this.connectionId,
			entity.definitionId
		)
		const learnTimeout = entityDefinition?.learnTimeout

		try {
			switch (entity.type) {
				case EntityModelType.Action: {
					// The old ipc protocol can't cancel a call, so stop waiting for it instead
					const msg = await rejectOnAbort(
						this.#ipcWrapper.sendWithCb(
							'learnAction',
							{
								action: {
									// The module knows the entity by its subscription, if it has one
									id: this.#getEntityManager(entity.type)?.getSubscriptionId(entity.id) ?? entity.id,
									controlId: controlId,
									actionId: entity.definitionId,
									options: convertExpressionOptionsWithoutParsing(entity.options) as OptionsObject, // This is fine, there should be no expressions here

									upgradeIndex: null,
									disabled: !!entity.disabled,
								},
							},
							undefined,
							learnTimeout
						),
						signal
					)

					// This will replace any user expressions, if they were able to define any
					return optionsObjectToExpressionOptions(msg.options as OptionsObject, false)
				}
				case EntityModelType.Feedback: {
					const control = this.#deps.controls.getControl(controlId)

					// The old ipc protocol can't cancel a call, so stop waiting for it instead
					const msg = await rejectOnAbort(
						this.#ipcWrapper.sendWithCb(
							'learnFeedback',
							{
								feedback: {
									// The module knows the entity by its subscription, if it has one
									id: this.#getEntityManager(entity.type)?.getSubscriptionId(entity.id) ?? entity.id,
									controlId: controlId,
									feedbackId: entity.definitionId,
									options: convertExpressionOptionsWithoutParsing(entity.options) as OptionsObject, // This is fine, there should be no expressions here

									isInverted: !!entity.isInverted?.value, // This is fine, there should be no expressions here

									image: getFeedbackImageSizeForControl(control),

									upgradeIndex: null,
									disabled: !!entity.disabled,
								},
							},
							undefined,
							learnTimeout
						),
						signal
					)

					// This will replace any user expressions, if they were able to define any
					return optionsObjectToExpressionOptions(msg.options as OptionsObject, false)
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
		const entityManager = this.#getEntityManager(oldEntity.type)
		if (entityManager) {
			entityManager.forgetEntity(oldEntity.id)
			return
		}

		if (oldEntity.connectionId !== this.connectionId) throw new Error(`Entity is for a different connection`)

		switch (oldEntity.type) {
			case EntityModelType.Action:
				await this.#ipcWrapper.sendWithCb('updateActions', {
					actions: {
						// Mark as deleted
						[oldEntity.id]: null,
					},
				})
				break
			case EntityModelType.Feedback:
				await this.#ipcWrapper.sendWithCb('updateFeedbacks', {
					feedbacks: {
						// Mark as deleted
						[oldEntity.id]: null,
					},
				})
				break
			default:
				assertNever(oldEntity)
				break
		}
	}

	/**
	 * Inform the child instance class about an updated action
	 */
	async #actionUpdate(action: ActionEntityModel, controlId: SomeControlId): Promise<void> {
		if (action.connectionId !== this.connectionId) throw new Error(`Action is for a different connection`)
		if (action.disabled) return

		await this.#ipcWrapper.sendWithCb('updateActions', {
			actions: {
				[action.id]: {
					id: action.id,
					controlId: controlId,
					actionId: action.definitionId,
					options: convertExpressionOptionsWithoutParsing(action.options) as OptionsObject, // This is fine, there should be no expressions here

					upgradeIndex: action.upgradeIndex ?? null,
					disabled: !!action.disabled,
				},
			},
		})
	}

	/**
	 * Tell the child instance class to execute an action
	 */
	async actionRun(action: ActionEntityModel, extras: RunActionExtras): Promise<undefined> {
		if (action.connectionId !== this.connectionId) throw new Error(`Action is for a different connection`)

		try {
			let actionOptions: CompanionOptionValuesNew
			if (this.#actionManager) {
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
					this.logger.warn(
						`Failed to parse action options for action ${action.definitionId}: ${JSON.stringify(parseRes.optionErrors)}`
					)
					throw new Error(`Failed to parse action options. One or more options were invalid`)
				}
				actionOptions = parseRes.parsedOptions
			} else {
				actionOptions = convertExpressionOptionsWithoutParsing(action.options)
			}

			const result = await this.#ipcWrapper.sendWithCb('executeAction', {
				action: {
					// The module knows the action by its subscription, if it has one
					id: this.#actionManager?.getSubscriptionId(action.id) ?? action.id,
					controlId: extras?.controlId,
					actionId: action.definitionId,
					options: actionOptions as OptionsObject,

					upgradeIndex: null,
					disabled: !!action.disabled,
				},

				surfaceId: extras?.surfaceId,
			})
			if (result && !result.success) {
				const message = result.errorMessage || 'Unknown error'
				this.logger.warn(`Error executing action: ${message}`)
				this.#sendToModuleLog('error', `Error executing action: ${message}`)
			}
		} catch (e) {
			this.logger.warn(`Error executing action: ${stringifyError(e)}`)
			this.#sendToModuleLog('error', `Error executing action: ${stringifyError(e)}`)

			throw e
		}

		// Legacy actions can't return results.
		return undefined
	}

	/**
	 * Tell the child instance class to 'destroy' itself
	 */
	async destroy(): Promise<void> {
		// Stop sending entity updates first, so a variable change while the module shuts down can't reach it
		this.#actionManager?.destroy()
		this.#feedbackManager?.destroy()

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
		this.#variableValuesBatcher.destroy()

		this.#deps.actionRecorder.connectionAvailabilityChange(this.connectionId, false)
		this.#deps.sharedUdpManager.leaveAllFromOwner(this.connectionId)

		this.#actionManager?.destroy()
		this.#feedbackManager?.destroy()

		this.#deps.instanceDefinitions.forgetConnection(this.connectionId)
		this.#deps.variables.values.forgetConnection(this.connectionId, this.#label)
		this.#deps.variables.definitions.forgetConnection(this.connectionId, this.#label)
		this.#deps.controls.clearConnectionState(this.connectionId)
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
					const data = {
						status: 200,
						headers: {},
						body: '',
						...msg.response,
					}

					res.status(data.status)
					res.set(data.headers)
					res.send(data.body)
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
			this.logger.log(msg.level, stringifyLogValue(msg.message))
		}

		// Send everything to the 'debug' page
		this.#sendToModuleLog(msg.level, stringifyLogValue(msg.message))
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
		const actions: Record<string, ActionDefinition> = {}

		this.#sendToModuleLog('debug', `Updating action definitions (${(msg.actions || []).length} actions)`)

		for (const rawAction of msg.actions || []) {
			if (BANNED_PROPS.has(rawAction.id)) continue
			const optionsToIgnoreForSubscribeSet = new Set<string>(rawAction.optionsToIgnoreForSubscribe || [])
			const options = translateEntityInputFields(rawAction.options || [], EntityModelType.Action, !!this.#actionManager)

			actions[rawAction.id] = {
				entityType: EntityModelType.Action,
				label: rawAction.name,
				sortKey: null,
				description: rawAction.description ?? null,
				options: options,
				optionsToMonitorForInvalidations: options
					.map((o) => o.id)
					.filter((o) => !optionsToIgnoreForSubscribeSet.has(o)),
				hasLifecycleFunctions: !this.#actionManager || !!rawAction.hasLifecycleFunctions,
				hasLearn: !!rawAction.hasLearn,
				learnTimeout: rawAction.learnTimeout,

				actionHasResult: false,
				actionExecutionTimeout: undefined, // not supported from 1.x modules
				actionOutputs: null,
				warning: null,

				showButtonPreview: false,
				supportsChildGroups: [],

				hiddenFromPicker: false,
				hiddenForControlTypes: undefined,
				legacyOptions: true, // Expressions not supported from 1.x modules
			} satisfies Complete<ActionDefinition>
		}

		this.#deps.instanceDefinitions.setActionDefinitions(this.connectionId, actions)

		if (this.#actionManager) {
			this.#actionManager.onEntityDefinitionsChanged()
		}
	}

	/**
	 * Handle settings feedback definitions from the child process
	 */
	async #handleSetFeedbackDefinitions(msg: SetFeedbackDefinitionsMessage): Promise<void> {
		const feedbacks: Record<string, FeedbackDefinition> = {}

		this.#sendToModuleLog('debug', `Updating feedback definitions (${(msg.feedbacks || []).length} feedbacks)`)

		for (const rawFeedback of msg.feedbacks || []) {
			if (BANNED_PROPS.has(rawFeedback.id)) continue
			if (!isValidFeedbackEntitySubType(rawFeedback.type)) continue

			feedbacks[rawFeedback.id] = {
				entityType: EntityModelType.Feedback,
				label: rawFeedback.name,
				sortKey: null,
				description: rawFeedback.description ?? null,
				options: translateEntityInputFields(
					rawFeedback.options || [],
					EntityModelType.Feedback,
					!!this.#feedbackManager
				),
				feedbackType: rawFeedback.type,
				feedbackStyle: rawFeedback.defaultStyle,
				hasLearn: !!rawFeedback.hasLearn,
				learnTimeout: rawFeedback.learnTimeout,
				showInvert: rawFeedback.showInvert ?? shouldShowInvertForFeedback(rawFeedback.options || []),

				warning: null,

				feedbackAffectedProperties: undefined,
				feedbackDisableStyleOverrides: false,
				feedbackStyleOverridesUnsupported: false,
				showButtonPreview: false,
				supportsChildGroups: [],
				hiddenFromPicker: false,
				hiddenForControlTypes: undefined,
				legacyOptions: true, // Expressions not supported from 1.x modules
				invertDisableAutoExpression: true, // The module applies the invert itself
			} satisfies Complete<FeedbackDefinition>
		}

		this.#deps.instanceDefinitions.setFeedbackDefinitions(this.connectionId, feedbacks)

		if (this.#feedbackManager) {
			this.#feedbackManager.onEntityDefinitionsChanged()
		}
	}

	/**
	 * Handle updating feedback values from the child process
	 */
	async #handleUpdateFeedbackValues(msg: UpdateFeedbackValuesMessage): Promise<void> {
		this.#deps.trackFeedbackValuesReceived(this.connectionId, msg.values.length)

		if (this.#feedbackManager) {
			// The values are for subscriptions, which can be shared by multiple entities
			this.#feedbackManager.handleFeedbackValues(msg.values)
			return
		}

		this.#deps.controls.updateFeedbackValues(
			this.connectionId,
			// The control ids come back from the module, so are only trusted once checked
			msg.values.flatMap((val) =>
				isSomeControlId(val.controlId)
					? [
							{
								entityId: val.id,
								controlId: val.controlId,
								value: val.value,
							},
						]
					: []
			)
		)
	}

	/**
	 * Handle updating variable values from the child process
	 */
	async #handleSetVariableValues(msg: SetVariableValuesMessage): Promise<void> {
		if (!this.#label) throw new Error(`Got call to handleSetVariableValues before init was called`)

		this.#deps.trackVariableValuesReceived(this.connectionId, msg.newValues.length)

		this.#variableValuesBatcher.add(msg.newValues)
	}

	/**
	 * Handle setting variable definitions from the child process
	 */
	async #handleSetVariableDefinitions(msg: SetVariableDefinitionsMessage): Promise<void> {
		if (!this.#label) throw new Error(`Got call to handleSetVariableDefinitions before init was called`)

		const idCheckRegex = /^([a-zA-Z0-9-_.]+)$/
		const invalidIds = []

		const newVariables: VariableDefinition[] = []
		for (const variable of msg.variables) {
			// Ensure it is correctly formed
			if (variable && typeof variable.name === 'string' && typeof variable.id === 'string') {
				// Ensure the ids are valid
				if (!BANNED_PROPS.has(variable.id) && variable.id.match(idCheckRegex)) {
					newVariables.push({
						description: variable.name,
						name: variable.id,
					})
				} else {
					invalidIds.push(variable.id)
				}
			}
		}

		this.#sendToModuleLog('debug', `Updating variable definitions (${newVariables.length} variables)`)

		this.#deps.variables.definitions.setVariableDefinitions(this.#label, newVariables)

		if (msg.newValues) {
			this.#deps.trackVariableValuesReceived(this.connectionId, msg.newValues.length)
			this.#deps.variables.values.setVariableValues(this.#label, msg.newValues)
		}

		if (invalidIds.length > 0) {
			this.logger.warn(`Got variable definitions with invalid ids: ${JSON.stringify(invalidIds)}`)
			this.#sendToModuleLog('warn', `Got variable definitions with invalid ids: ${JSON.stringify(invalidIds)}`)
		}
	}

	/**
	 * Handle setting preset definitions from the child process
	 */
	async #handleSetPresetDefinitions(msg: SetPresetDefinitionsMessage): Promise<void> {
		try {
			if (!this.#label) throw new Error(`Got call to handleSetPresetDefinitions before init was called`)

			const { presets, uiPresets } = ConvertPresetDefinitions(
				this.logger,
				this.connectionId,
				this.#currentUpgradeIndex ?? undefined,
				msg.presets
			)

			// This legacy handler only serves pre-2.0 modules, which should not be used as references due to ids not being very stable
			this.#deps.instanceDefinitions.setPresetDefinitions(this.connectionId, presets, uiPresets, false)
		} catch (e) {
			this.logger.error(`setPresetDefinitions: ${stringifyError(e)}`)

			throw new Error(`Failed to set Preset Definitions: ${stringifyError(e)}`)
		}
	}

	/**
	 * Handle saving an updated config and/or secrets object from the child process
	 */
	async #handleSaveConfig(msg: SaveConfigMessage): Promise<void> {
		// Save config and secrets, but do not automatically call this module's updateConfig again
		this.#deps.setConnectionConfig(this.connectionId, msg.config || null, msg.secrets || null, null)
	}

	/**
	 * Handle sending an osc message from the child process
	 */
	async #handleSendOsc(msg: SendOscMessage): Promise<void> {
		this.#deps.oscSender.send(msg.host, msg.port, msg.path, msg.args)
	}

	/**
	 * Find the entity the module refers to by an id it was given, including the copies held by calls of custom actions
	 */
	#findEntityForModule(
		controlId: SomeControlId,
		entityType: EntityModelType,
		id: string
	): ControlEntityInstance | undefined {
		// From 1.13 the module knows an entity by its subscription
		const subscribed = this.#getEntityManager(entityType)?.getSubscriptionEntity(id, controlId)
		if (subscribed) return subscribed

		const control = this.#deps.controls.getControl(controlId)
		if (!control?.supportsEntities) return undefined
		return control.entities.getAllEntitiesWithTransient().find((entity) => entity.id === id)
	}

	/**
	 * Handle request to parse variables in a string
	 */
	async #handleParseVariablesInString(
		msg: ParseVariablesInStringMessage
	): Promise<ParseVariablesInStringResponseMessage> {
		try {
			const controlId = msg.controlId && isSomeControlId(msg.controlId) ? msg.controlId : null
			const instance = msg.actionInstanceId
				? { type: EntityModelType.Action, id: msg.actionInstanceId }
				: msg.feedbackInstanceId
					? { type: EntityModelType.Feedback, id: msg.feedbackInstanceId }
					: null
			// An entity in a custom action sees its inputs and local variables, rather than those of the control
			const entity =
				controlId && instance ? this.#findEntityForModule(controlId, instance.type, instance.id) : undefined
			const parser = entity
				? entity.createVariablesAndExpressionParser(null)
				: this.#deps.controls.createVariablesAndExpressionParser(controlId, null)
			const result = parser.parseVariables(msg.text)

			return {
				text: result.text,
				variableIds: Array.from(result.variableIds),
			}
		} catch (e) {
			this.logger.error(`Parse variables failed: ${stringifyError(e)}`)

			throw new Error(`Failed to parse variables in string`)
		}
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
	 * Handle the module informing us of some actions/feedbacks which have been run through upgrade scripts
	 */
	async #handleUpgradedItems(msg: UpgradedDataResponseMessage): Promise<void> {
		if (this.#usesSeparateUpgradeMethod) {
			this.logger.error(`Module should not be using 'upgradedItems' as it uses the new upgrade flow`)
			throw new Error(`Module should not be using 'upgradedItems' as it uses the new upgrade flow`)
		}

		try {
			// TODO - we should batch these changes when there are multiple on one control (to void excessive redrawing)

			for (const feedback of Object.values(msg.updatedFeedbacks)) {
				if (feedback) {
					const control = isSomeControlId(feedback.controlId)
						? this.#deps.controls.getControl(feedback.controlId)
						: undefined
					const found =
						control?.supportsEntities &&
						control.entities.entityReplaceForUpgrade(
							{
								type: EntityModelType.Feedback,
								id: feedback.id,
								definitionId: feedback.feedbackId,
								options: optionsObjectToExpressionOptions(feedback.options, false), // This will replace any user expressions, if they were able to define any
								style: feedback.style,
								isInverted: exprVal(feedback.isInverted),
								upgradeIndex: feedback.upgradeIndex ?? this.#currentUpgradeIndex ?? undefined,
							},
							true
						)
					if (!found) {
						this.logger.silly(`Failed to replace upgraded feedback: ${feedback.id} ${feedback.controlId}`)
					}
				}
			}

			for (const action of Object.values(msg.updatedActions)) {
				if (action) {
					const control = isSomeControlId(action.controlId)
						? this.#deps.controls.getControl(action.controlId)
						: undefined
					const found =
						control?.supportsEntities &&
						control.entities.entityReplaceForUpgrade(
							{
								type: EntityModelType.Action,
								id: action.id,
								definitionId: action.actionId,
								options: optionsObjectToExpressionOptions(action.options, false), // This will replace any user expressions, if they were able to define any
								upgradeIndex: action.upgradeIndex ?? this.#currentUpgradeIndex ?? undefined,
							},
							true
						)
					if (!found) {
						this.logger.silly(`Failed to replace upgraded action: ${action.id} ${action.controlId}`)
					}
				}
			}
		} catch (e) {
			this.logger.error(`Upgrades failed to save: ${stringifyError(e)}`)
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
					message: message,
					source: rInfo,
				})
			},
			(error) => {
				this.#ipcWrapper.sendWithNoCb('sharedUdpSocketError', {
					handleId,
					portNumber: msg.portNumber,
					error: error,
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
		this.#deps.sharedUdpManager.sendOnPort(this.connectionId, msg.handleId, msg.address, msg.port, msg.message)
	}
}

class ConnectionLegacyActionManagerAdapter implements EntityManagerAdapter<ActionEntityModel> {
	readonly #ipcWrapper: IpcWrapperEJSON<HostToModuleEventsV0, ModuleToHostEventsV0>

	constructor(ipcWrapper: IpcWrapperEJSON<HostToModuleEventsV0, ModuleToHostEventsV0>) {
		this.#ipcWrapper = ipcWrapper
	}

	async update(actions: Map<string, EntityManagerEntity<ActionEntityModel> | null>) {
		const updateMessage: UpdateActionInstancesMessage = { actions: {} }

		for (const [id, value] of actions) {
			if (value) {
				updateMessage.actions[id] = {
					id: id,
					controlId: value.controlId,
					actionId: value.entity.definitionId,
					options: value.parsedOptions as OptionsObject,

					upgradeIndex: value.entity.upgradeIndex ?? null,
					disabled: !!value.entity.disabled,
				}
			} else {
				updateMessage.actions[id] = null
			}
		}

		return this.#ipcWrapper.sendWithCb('updateActions', updateMessage)
	}

	async upgrade(actions: EntityManagerUpgradeEntity<ActionEntityModel>[], currentUpgradeIndex: number) {
		return this.#ipcWrapper
			.sendWithCb('upgradeActionsAndFeedbacks', {
				actions: actions.map((act) => ({
					id: act.entity.id,
					controlId: act.controlId,
					actionId: act.entity.definitionId,
					options: convertExpressionOptionsWithoutParsing(act.entity.options) as OptionsObject, // This is fine, there should be no expressions here

					upgradeIndex: act.entity.upgradeIndex ?? null,
					disabled: !!act.entity.disabled,
				})),
				feedbacks: [],
				defaultUpgradeIndex: 0, // Unused
			})
			.then((upgraded) => {
				return upgraded.updatedActions.map(
					(action) =>
						({
							id: action.id,
							type: EntityModelType.Action,
							definitionId: action.actionId,
							options: optionsObjectToExpressionOptions(action.options, false), // This will replace any user expressions, if they were able to define any
							upgradeIndex: currentUpgradeIndex,
						}) satisfies ReplaceableActionEntityModel
				)
			})
	}
}

class ConnectionLegacyFeedbackManagerAdapter implements EntityManagerAdapter<FeedbackEntityModel> {
	readonly #ipcWrapper: IpcWrapperEJSON<HostToModuleEventsV0, ModuleToHostEventsV0>
	readonly #controlsStore: IControlStore

	constructor(ipcWrapper: IpcWrapperEJSON<HostToModuleEventsV0, ModuleToHostEventsV0>, controlsStore: IControlStore) {
		this.#ipcWrapper = ipcWrapper
		this.#controlsStore = controlsStore
	}

	async update(feedbacks: Map<string, EntityManagerEntity<FeedbackEntityModel> | null>) {
		const updateMessage: UpdateFeedbackInstancesMessage = { feedbacks: {} }

		for (const [id, value] of feedbacks) {
			if (value) {
				const control = this.#controlsStore.getControl(value.controlId)

				updateMessage.feedbacks[id] = {
					id: id,
					controlId: value.controlId,
					feedbackId: value.entity.definitionId,
					options: value.parsedOptions as OptionsObject,

					image: getFeedbackImageSizeForControl(control),

					isInverted: typeof value.entity.isInverted?.value === 'boolean' ? value.entity.isInverted.value : false, // This is fine, there should be no expressions here

					upgradeIndex: value.entity.upgradeIndex ?? null,
					disabled: !!value.entity.disabled,
				}
			} else {
				updateMessage.feedbacks[id] = null
			}
		}

		return this.#ipcWrapper.sendWithCb('updateFeedbacks', updateMessage)
	}

	async upgrade(feedbacks: EntityManagerUpgradeEntity<FeedbackEntityModel>[], currentUpgradeIndex: number) {
		return this.#ipcWrapper
			.sendWithCb('upgradeActionsAndFeedbacks', {
				actions: [],
				feedbacks: feedbacks.map((fb) => ({
					id: fb.entity.id,
					controlId: fb.controlId,
					feedbackId: fb.entity.definitionId,
					options: convertExpressionOptionsWithoutParsing(fb.entity.options) as OptionsObject, // This is fine, there should be no expressions here

					isInverted: typeof fb.entity.isInverted?.value === 'boolean' ? fb.entity.isInverted.value : false, // This is fine, there should be no expressions here

					upgradeIndex: fb.entity.upgradeIndex ?? null,
					disabled: !!fb.entity.disabled,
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
							options: optionsObjectToExpressionOptions(feedback.options, false), // This will replace any user expressions, if they were able to define any
							style: feedback.style,
							isInverted: exprVal(feedback.isInverted),
							upgradeIndex: currentUpgradeIndex,
						}) satisfies ReplaceableFeedbackEntityModel
				)
			})
	}
}

function shouldShowInvertForFeedback(options: CompanionInputFieldBase[]): boolean {
	for (const option of options) {
		if (option.type === 'checkbox' && (option.id === 'invert' || option.id === 'inverted')) {
			// It looks like there is already a matching field
			return false
		}
	}

	// Nothing looked to be a user defined invert field
	return true
}

/**
 * Reject when the signal aborts, without waiting for the promise to settle
 */
async function rejectOnAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted()

	const aborted = Promise.withResolvers<never>()
	const onAbort = () => aborted.reject(signal.reason)
	signal.addEventListener('abort', onAbort, { once: true })

	try {
		return await Promise.race([promise, aborted.promise])
	} finally {
		signal.removeEventListener('abort', onAbort)
	}
}
