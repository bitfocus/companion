/*
 * This file is part of the Companion project
 * Copyright (c) 2018 Bitfocus AS
 * Authors: William Viker <william@bitfocus.io>, Håkon Nessjøen <haakon@bitfocus.io>
 *
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for companion along with
 * this program.
 */

import { EventEmitter } from 'node:events'
import debounceFn from 'debounce-fn'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ConnectionCollection } from '@companion-app/shared/Model/Connections.js'
import { FeedbackEntitySubType, type FeedbackEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import type { InstanceStatusEntry } from '@companion-app/shared/Model/InstanceStatus.js'
import { exprVal, type SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import {
	stringifyVariableValue,
	type VariableDefinition,
	type VariableValues,
} from '@companion-app/shared/Model/Variables.js'
import type { CompanionFeedbackButtonStyleResult, CompanionOptionValues } from '@companion-module/base'
import type { RunActionExtras } from '../Instance/Connection/ChildHandlerApi.js'
import type { InstanceController } from '../Instance/Controller.js'
import LogController from '../Log/Controller.js'
import { parseColorToNumber } from '../Resources/Util.js'
import type {
	ActionForInternalExecution,
	FeedbackForInternalExecution,
	InternalActionDefinition,
	InternalActionResult,
	InternalFeedbackDefinition,
	InternalModuleFragment,
	InternalModuleFragmentEvents,
} from './Types.js'

const CHOICES_SURFACE_INTEGRATION_ID: SomeCompanionInputField = {
	type: 'internal:surface_integration_id',
	label: 'Surface integration',
	id: 'instance_id',
	disableAutoExpression: true,
}

export class InternalInstance extends EventEmitter<InternalModuleFragmentEvents> implements InternalModuleFragment {
	readonly #logger = LogController.createLogger('InternalInstance')
	readonly #instanceController: InstanceController

	#instanceStatuses: Record<string, InstanceStatusEntry | undefined> = {}
	#instancesTotal: number = 0
	#instancesDisabled: number = 0
	#instancesError: number = 0
	#instancesWarning: number = 0
	#instancesOk: number = 0

	#debounceCheckFeedbacks = debounceFn(
		(): void => {
			this.emit('checkFeedbacks', 'instance_status', 'instance_custom_state')
		},
		{
			maxWait: 100,
			wait: 20,
			after: true,
		}
	)

	#debounceRegenerateVariables = debounceFn(
		(): void => {
			this.emit('regenerateVariables')
			this.updateVariables()
		},
		{
			maxWait: 100,
			wait: 20,
			after: true,
		}
	)

	#debounceCheckConnectionCollectionFeedbacks = debounceFn(
		(): void => {
			this.emit('checkFeedbacks', 'connection_collection_enabled')
		},
		{
			maxWait: 100,
			wait: 20,
			after: true,
		}
	)

	constructor(instanceController: InstanceController) {
		super()

		this.#instanceController = instanceController

		this.#instanceController.status.on('status_change', this.#calculateInstanceErrors.bind(this))
		this.#instanceController.on('connection_added', this.#debounceRegenerateVariables.bind(this))
		this.#instanceController.on('connection_updated', this.#debounceRegenerateVariables.bind(this))
		this.#instanceController.on('connection_deleted', this.#debounceRegenerateVariables.bind(this))
		this.#instanceController.on('surface_instance_updated', () => {
			this.emit('checkFeedbacks', 'surface_integration_enabled')
		})
		this.#instanceController.on('surface_instance_deleted', () => {
			this.emit('checkFeedbacks', 'surface_integration_enabled')
		})
		this.#instanceController.on('connection_collections_enabled', () => {
			this.#debounceCheckConnectionCollectionFeedbacks()
			this.#debounceRegenerateVariables()
		})
	}

	getVariableDefinitions(): VariableDefinition[] {
		const variables: VariableDefinition[] = [
			{
				description: 'Connection: Count total',
				name: 'instance_total',
			},
			{
				description: 'Connection: Count disabled',
				name: 'instance_disabled',
			},
			{
				description: 'Connection: Count errors',
				name: 'instance_errors',
			},
			{
				description: 'Connection: Count warnings',
				name: 'instance_warns',
			},
			{
				description: 'Connection: Count OK',
				name: 'instance_oks',
			},
		]

		const connectionIds = this.#instanceController.getAllConnectionIds()
		for (const connectionId of connectionIds) {
			const label = this.#instanceController.getLabelForConnection(connectionId)
			if (label) {
				variables.push({
					description: `Connection Status: ${label}`,
					name: `connection_${label}_status`,
				})
			}
		}

		for (const collection of this.#getAllConnectionCollections()) {
			variables.push({
				description: `Connection Collection Status: ${collection.label}`,
				name: `connection_collection_${collection.id}_status`,
			})
		}

		return variables
	}

	#getAllConnectionCollections(): ConnectionCollection[] {
		const result: ConnectionCollection[] = []
		const collect = (collections: ConnectionCollection[]) => {
			for (const collection of collections) {
				result.push(collection)
				collect(collection.children)
			}
		}
		collect(this.#instanceController.connectionCollections.collectionData)
		return result
	}

	getActionDefinitions(): Record<string, InternalActionDefinition> {
		return {
			instance_control: {
				label: 'Connection: Enable or disable connection',
				description: null,
				options: [
					{
						type: 'internal:connection_id',
						label: 'Connection',
						id: 'instance_id',
						multiple: false,
						disableAutoExpression: true,
					},
					{
						type: 'dropdown',
						label: 'Enable',
						id: 'enable',
						default: 'toggle',
						choices: [
							{ id: 'toggle', label: 'Toggle' },
							{ id: 'true', label: 'Yes' },
							{ id: 'false', label: 'No' },
						],
						disableAutoExpression: true,
					},
				],
			},
			connection_collection_enabled: {
				label: 'Connection: Enable or disable connection collection',
				description: null,
				options: [
					{
						type: 'internal:connection_collection',
						label: 'Collection',
						id: 'collection_id',
						disableAutoExpression: true,
					},
					{
						type: 'dropdown',
						label: 'Enable',
						id: 'enable',
						default: 'toggle',
						choices: [
							{ id: 'toggle', label: 'Toggle' },
							{ id: 'true', label: 'Yes' },
							{ id: 'false', label: 'No' },
						],
						disableAutoExpression: true,
					},
				],
			},
			surface_integration_set_enabled: {
				label: 'Surface integration: Enable or disable surface integration',
				description: null,
				options: [
					CHOICES_SURFACE_INTEGRATION_ID,
					{
						type: 'dropdown',
						label: 'Enable',
						id: 'enable',
						default: 'toggle',
						choices: [
							{ id: 'toggle', label: 'Toggle' },
							{ id: 'true', label: 'Yes' },
							{ id: 'false', label: 'No' },
						],
						disableAutoExpression: true,
					},
				],
			},
		}
	}

	getFeedbackDefinitions(): Record<string, InternalFeedbackDefinition> {
		return {
			instance_status: {
				feedbackType: FeedbackEntitySubType.Advanced,
				label: 'Connection: Check Status',
				description:
					'Change button color on Connection Status\nDisabled color is not used when "All" connections is selected',
				feedbackStyle: undefined,
				feedbackAffectedProperties: ['color', 'bgcolor'],
				showInvert: false,
				options: [
					{
						type: 'internal:connection_id',
						label: 'Connection or All',
						id: 'instance_id',
						includeAll: true,
						multiple: false,
						disableAutoExpression: true,
					},
					{
						type: 'colorpicker',
						label: 'OK foreground color',
						id: 'ok_fg',
						default: 0xffffff,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'OK background color',
						id: 'ok_bg',
						default: 0x00c800,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Warning foreground color',
						id: 'warning_fg',
						default: 0x000000,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Warning background color',
						id: 'warning_bg',
						default: 0xffff00,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Error foreground color',
						id: 'error_fg',
						default: 0xffffff,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Error background color',
						id: 'error_bg',
						default: 0xc80000,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Disabled foreground color',
						id: 'disabled_fg',
						default: 0x999999,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
					{
						type: 'colorpicker',
						label: 'Disabled background color',
						id: 'disabled_bg',
						default: 0x404040,
						enableAlpha: false,
						returnType: 'number',
						disableAutoExpression: true,
						// The feedback leaves out a colour it can't use, rather than failing
						allowInvalidValues: true,
					},
				],
			},
			instance_custom_state: {
				feedbackType: FeedbackEntitySubType.Boolean,
				label: 'Connection: When matches specified status',
				description: 'Change style when a connection matches the specified status',
				feedbackStyle: {
					color: 0xffffff,
					bgcolor: 0x00ff00,
				},
				showInvert: true,
				options: [
					{
						type: 'internal:connection_id',
						label: 'Connection',
						id: 'instance_id',
						includeAll: false,
						multiple: false,
						disableAutoExpression: true,
					},
					{
						type: 'dropdown',
						label: 'State',
						id: 'state',
						default: 'good',
						choices: [
							{ id: 'good', label: 'OK' },
							{ id: 'warning', label: 'Warning' },
							{ id: 'error', label: 'Error' },
							{ id: 'null', label: 'Disabled' },
						],
						disableAutoExpression: true,
					},
				],
			},
			connection_collection_enabled: {
				feedbackType: FeedbackEntitySubType.Boolean,
				label: 'Connection: When collection enabled or disabled',
				description: null,
				feedbackStyle: {
					color: 0xffffff,
					bgcolor: 0xff0000,
				},
				showInvert: true,
				options: [
					{
						type: 'internal:connection_collection',
						label: 'Collection',
						id: 'collection_id',
						disableAutoExpression: true,
					},
					{
						type: 'dropdown',
						label: 'Enable',
						id: 'enable',
						default: 'true',
						choices: [
							{ id: 'true', label: 'Yes' },
							{ id: 'false', label: 'No' },
						],
						disableAutoExpression: true,
					},
				],
			},
			surface_integration_enabled: {
				feedbackType: FeedbackEntitySubType.Boolean,
				label: 'Surface integration: When enabled',
				description: 'Change style when a surface integration is enabled',
				feedbackStyle: {
					color: 0xffffff,
					bgcolor: 0x00aa00,
				},
				showInvert: true,
				options: [CHOICES_SURFACE_INTEGRATION_ID],
			},
		}
	}

	feedbackUpgrade(feedback: FeedbackEntityModel, _controlId: SomeControlId): FeedbackEntityModel | void {
		// The 'Disabled' choice of instance_custom_state used to be stored as `null`, which the
		// dropdown in the UI cannot represent or select. Migrate it to the string 'null'.
		if (feedback.definitionId === 'instance_custom_state' && feedback.options.state?.value === null) {
			feedback.options.state = exprVal('null')
			return feedback
		}
	}

	executeAction(action: ActionForInternalExecution, _extras: RunActionExtras): InternalActionResult {
		switch (action.definitionId) {
			case 'instance_control': {
				const instanceId = stringifyVariableValue(action.options.instance_id)
				if (instanceId) {
					let newState = action.options.enable == 'true'
					if (action.options.enable == 'toggle') {
						const curState = this.#instanceController.getInstanceStatus(instanceId)

						newState = !curState?.category
					}

					this.#instanceController.enableDisableConnection(instanceId, newState)
				}
				break
			}
			case 'connection_collection_enabled': {
				const collectionId = stringifyVariableValue(action.options.collection_id)
				if (collectionId) {
					let newState: boolean | 'toggle' = action.options.enable == 'true'
					if (action.options.enable == 'toggle') newState = 'toggle'

					this.#instanceController.connectionCollections.setCollectionEnabled(collectionId, newState)
				}
				break
			}
			case 'surface_integration_set_enabled': {
				const instanceId = stringifyVariableValue(action.options.instance_id)
				if (instanceId) {
					const newState =
						action.options.enable == 'toggle'
							? !this.#instanceController.isSurfaceInstanceEnabled(instanceId)
							: action.options.enable == 'true'

					this.#instanceController.enableDisableSurfaceInstance(instanceId, newState)
				}
				break
			}
			default:
				return null
		}

		return { result: undefined }
	}

	executeFeedback(feedback: FeedbackForInternalExecution): CompanionFeedbackButtonStyleResult | boolean | void {
		if (feedback.definitionId === 'instance_status') {
			if (feedback.options.instance_id == 'all') {
				if (this.#instancesError > 0) {
					return statusColors(feedback.options, 'error')
				}

				if (this.#instancesWarning > 0) {
					return statusColors(feedback.options, 'warning')
				}

				return statusColors(feedback.options, 'ok')
			}

			const instanceId = stringifyVariableValue(feedback.options.instance_id)
			const cur_instance = instanceId ? this.#instanceController.getInstanceStatus(instanceId) : undefined
			if (cur_instance !== undefined) {
				switch (cur_instance.category) {
					case 'error':
						return statusColors(feedback.options, 'error')
					case 'warning':
						return statusColors(feedback.options, 'warning')
					case 'good':
						return statusColors(feedback.options, 'ok')
					default:
						return statusColors(feedback.options, 'disabled')
				}
			}
			// disabled has no 'status' entry
			return statusColors(feedback.options, 'disabled')
		} else if (feedback.definitionId === 'instance_custom_state') {
			const instanceId = stringifyVariableValue(feedback.options.instance_id)
			if (!instanceId) return false

			const selected_status = this.#instanceStatuses[instanceId]?.category ?? 'null'

			return selected_status == feedback.options.state
		} else if (feedback.definitionId === 'connection_collection_enabled') {
			const collectionId = stringifyVariableValue(feedback.options.collection_id)
			if (!collectionId) return false

			const state = this.#instanceController.connectionCollections.isCollectionEnabled(collectionId)
			const target = feedback.options.enable == 'true'
			return state == target
		} else if (feedback.definitionId === 'surface_integration_enabled') {
			const instanceId = stringifyVariableValue(feedback.options.instance_id)
			if (!instanceId) return false

			return this.#instanceController.isSurfaceInstanceEnabled(instanceId)
		}
	}

	updateVariables(): void {
		const values: VariableValues = {
			instance_total: this.#instancesTotal,
			instance_disabled: this.#instancesDisabled,
			instance_errors: this.#instancesError,
			instance_warns: this.#instancesWarning,
			instance_oks: this.#instancesOk,
		}

		const connectionIds = this.#instanceController.getAllConnectionIds()
		for (const connectionId of connectionIds) {
			const config = this.#instanceController.getInstanceConfigOfType(connectionId, ModuleInstanceType.Connection)
			if (config) {
				const status = this.#instanceStatuses[connectionId]

				let statusMessage = status?.category
				if (!this.#instanceController.isInstanceEnabled(config)) statusMessage = 'disabled'

				values[`connection_${config.label}_status`] = statusMessage ?? ''
			}
		}

		const connectionCollections = this.#instanceController.connectionCollections
		for (const collection of this.#getAllConnectionCollections()) {
			values[`connection_collection_${collection.id}_status`] = connectionCollections.isCollectionEnabled(collection.id)
		}

		this.emit('setVariables', values)
	}

	#calculateInstanceErrors(instanceStatuses: Record<string, InstanceStatusEntry | undefined>): void {
		try {
			let numTotal = 0
			let numDisabled = 0
			let numError = 0
			let numWarn = 0
			let numOk = 0

			const connectionIds = this.#instanceController.getAllConnectionIds()
			for (const connectionId of connectionIds) {
				const status = instanceStatuses[connectionId]

				const config = this.#instanceController.getInstanceConfigOfType(connectionId, ModuleInstanceType.Connection)
				if (!config) continue

				numTotal++

				if (!this.#instanceController.isInstanceEnabled(config) || !status || status.category === null) {
					numDisabled++
				} else if (status.category === 'good') {
					numOk++
				} else if (status.category === 'warning') {
					numWarn++
				} else if (status.category === 'error') {
					numError++
				}
			}

			this.#instanceStatuses = instanceStatuses
			this.#instancesTotal = numTotal
			this.#instancesDisabled = numDisabled
			this.#instancesError = numError
			this.#instancesWarning = numWarn
			this.#instancesOk = numOk

			this.updateVariables()
			this.#debounceCheckFeedbacks()
		} catch (e) {
			this.#logger.error('Error calculating instance counts', e)
		}
	}
}

/** The colours the instance_status feedback is configured to show for a status */
function statusColors(
	options: CompanionOptionValues,
	status: 'ok' | 'warning' | 'error' | 'disabled'
): CompanionFeedbackButtonStyleResult {
	return {
		color: colorOption(options[`${status}_fg`]),
		bgcolor: colorOption(options[`${status}_bg`]),
	}
}

function colorOption(value: unknown): number | undefined {
	const color = parseColorToNumber(value)
	return color === false ? undefined : color
}
