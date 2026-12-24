import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import debounceFn from 'debounce-fn'
import type express from 'express'
import { nanoid } from 'nanoid'
import z from 'zod'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import {
	CreateBankControlId,
	CreatePageControlId,
	CreatePresetControlId,
	CreateTriggerControlId,
	formatLocation,
	ParseControlId,
	type BankControlId,
	type CustomActionControlId,
	type CustomElementControlId,
	type CustomFeedbackControlId,
	type CustomPresetControlId,
	type ExpressionVariableControlId,
	type ParsedControlIdType,
	type SomeControlId,
	type TriggerControlId,
} from '@companion-app/shared/ControlId.js'
import type { SomeButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { zodStoredControlId, type UIControlState, type UIControlUpdate } from '@companion-app/shared/Model/Controls.js'
import type { CustomActionCollection, CustomActionModel } from '@companion-app/shared/Model/CustomActionModel.js'
import {
	MAX_CUSTOM_ELEMENT_DEPTH,
	type CustomElementCollection,
	type CustomElementModel,
} from '@companion-app/shared/Model/CustomElementModel.js'
import type { CustomFeedbackCollection, CustomFeedbackModel } from '@companion-app/shared/Model/CustomFeedbackModel.js'
import type { CustomPresetCollection, CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import type {
	ExpressionVariableCollection,
	ExpressionVariableModel,
} from '@companion-app/shared/Model/ExpressionVariableModel.js'
import type { PageControlModel } from '@companion-app/shared/Model/PageControlModel.js'
import type { TriggerCollection, TriggerModel } from '@companion-app/shared/Model/TriggerModel.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import { createStableObjectHash } from '@companion-app/shared/Util/Hash.js'
import type { DataDatabase } from '../Data/Database.js'
import type { ImageResult } from '../Graphics/ImageResult.js'
import type {
	ActionDefinition,
	CompositeElementDefinition,
	CompositeElementIdString,
	FeedbackDefinition,
} from '../Instance/Definitions.js'
import LogController from '../Log/Controller.js'
import type { ActiveLearningStore } from '../Resources/ActiveLearningStore.js'
import { yieldToEventLoop } from '../Resources/Util.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { injectOverriddenLocalVariableValues } from '../Variables/Util.js'
import { NO_CONNECTION_LABELS } from '../Variables/Values.js'
import type {
	ExpressionParserOptions,
	VariablesAndExpressionParser,
} from '../Variables/VariablesAndExpressionParser.js'
import { createActionSetsTrpcRouter } from './ActionSetsTrpcRouter.js'
import { createBuildingBlockInputsTrpcRouter } from './BuildingBlocks/BuildingBlockInputsTrpcRouter.js'
import { analyseNestedCalls, type NestedCallAnalysis } from './BuildingBlocks/NestedCalls.js'
import type { ControlPressSource } from './ButtonPressEvents.js'
import type { ControlChangeEvents, ControlCommonEvents, ControlExternalDependencies } from './ControlDependencies.js'
import type { ControlStore } from './ControlStore.js'
import { createControlsTrpcRouter } from './ControlsTrpcRouter.js'
import { ControlButtonLayered } from './ControlTypes/Button/Layered.js'
import type { ControlButtonPreset } from './ControlTypes/Button/Preset.js'
import { ControlButtonPresetReference } from './ControlTypes/Button/PresetReference.js'
import { ControlCustomAction } from './ControlTypes/CustomAction.js'
import { ControlCustomElement } from './ControlTypes/CustomElement.js'
import { ControlCustomFeedback } from './ControlTypes/CustomFeedback.js'
import { ControlCustomPreset } from './ControlTypes/CustomPreset.js'
import { ControlExpressionVariable } from './ControlTypes/ExpressionVariable.js'
import { ControlPage } from './ControlTypes/Page.js'
import { ControlButtonPageDown } from './ControlTypes/PageDown.js'
import { ControlButtonPageNumber } from './ControlTypes/PageNumber.js'
import { ControlButtonPageUp } from './ControlTypes/PageUp.js'
import { ControlTrigger } from './ControlTypes/Triggers/Trigger.js'
import { CustomActionCollections } from './CustomActionCollections.js'
import { MAX_CUSTOM_ACTION_DEPTH } from './CustomActionRunFrame.js'
import {
	pruneCustomActionOutputTargetsInCallers,
	renameCustomActionOutputInCallers,
} from './CustomActions/CustomActionCallers.js'
import { analyseCustomCalls } from './CustomActions/CustomActionCalls.js'
import { createCustomActionTrpcRouter } from './CustomActionTrpcRouter.js'
import { CustomElementCollections } from './CustomElementCollections.js'
import { createCustomElementTrpcRouter } from './CustomElementTrpcRouter.js'
import { CustomFeedbackCollections } from './CustomFeedbackCollections.js'
import { createCustomFeedbackTrpcRouter } from './CustomFeedbackTrpcRouter.js'
import { CustomPresetCollections } from './CustomPresetCollections.js'
import { buildCustomPresetDefinitions, type CustomPresetSource } from './CustomPresets/CustomPresetDefinitions.js'
import { createCustomPresetTrpcRouter } from './CustomPresetTrpcRouter.js'
import type { ControlEntityInstance } from './Entities/EntityInstance.js'
import type { NewFeedbackValue } from './Entities/Types.js'
import { createEntitiesTrpcRouter } from './EntitiesTrpcRouter.js'
import { createEventsTrpcRouter } from './EventsTrpcRouter.js'
import { ExpressionVariableCollections } from './ExpressionVariableCollections.js'
import { ExpressionVariableNameMap } from './ExpressionVariableNameMap.js'
import { createExpressionVariableTrpcRouter } from './ExpressionVariableTrpcRouter.js'
import { ControlsFactory } from './Factory.js'
import type { SomeControl } from './IControlFragments.js'
import { createControlsRestApiRouter } from './RestApi.js'
import { createStepsTrpcRouter } from './StepsTrpcRouter.js'
import { createStylesTrpcRouter } from './StylesTrpcRouter.js'
import { TriggerCollections } from './TriggerCollections.js'
import type { TriggerEvents } from './TriggerEvents.js'
import { createTriggersTrpcRouter } from './TriggersTrpcRouter.js'

/** How many controls to delete between yields to the event loop, when deleting them all */
const DELETE_CONTROLS_BATCH_SIZE = 50

/**
 * The class that manages the controls
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 1.0.4
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ControlsController {
	readonly #logger = LogController.createLogger('Controls/Controller')

	readonly #deps: ControlExternalDependencies
	readonly #controlEvents: EventEmitter<ControlCommonEvents>
	readonly #factory: ControlsFactory

	/**
	 * The control store (IControlStore implementation)
	 */
	readonly #store: ControlStore

	/**
	 * Active learning store
	 */
	readonly #activeLearningStore: ActiveLearningStore

	readonly #triggerCollections: TriggerCollections

	/**
	 * The expression variable collections
	 */
	readonly #expressionVariableCollections: ExpressionVariableCollections

	readonly #expressionVariableNamesMap: ExpressionVariableNameMap

	/**
	 * The custom action collections
	 */
	readonly #customActionCollections: CustomActionCollections

	/**
	 * The custom feedback collections
	 */
	readonly #customFeedbackCollections: CustomFeedbackCollections

	/**
	 * The custom element collections
	 */
	readonly #customElementCollections: CustomElementCollections

	/**
	 * The custom preset collections
	 */
	readonly #customPresetCollections: CustomPresetCollections

	readonly #controlChangeEvents = new EventEmitter<ControlChangeEvents>()

	/** Resolve a page's local-variable entities (its `page:<pageId>` control), for `$(page:x)` injection. */
	readonly #getPageVariableEntities = (pageNumber: number): ControlEntityInstance[] | null => {
		return this.#store.getPageVariableEntities(pageNumber)
	}

	constructor(
		db: DataDatabase,
		store: ControlStore,
		controlEvents: EventEmitter<ControlCommonEvents>,
		activeLearningStore: ActiveLearningStore,
		controlDeps: ControlExternalDependencies
	) {
		this.#store = store
		this.#deps = controlDeps
		this.#controlEvents = controlEvents
		this.#activeLearningStore = activeLearningStore

		this.#expressionVariableNamesMap = new ExpressionVariableNameMap(this.#deps.variableValues, this.#store.controls)

		this.#factory = new ControlsFactory({
			...this.#deps,
			dbTable: this.#store.dbTable,
			events: this.#controlEvents,
			changeEvents: this.#controlChangeEvents,
			getPageVariableEntities: this.#getPageVariableEntities,
			triggerEvents: this.#store.triggerEvents,
			expressionVariableNamesMap: this.#expressionVariableNamesMap,
			controlsAccessor: this.#store,
			referencedLocations: this.#store.referencedLocations,
		})

		this.#triggerCollections = new TriggerCollections(
			db,
			this.#store.triggerEvents,
			(collectionIds) => this.#cleanUnknownTriggerCollectionIds(collectionIds),
			(enabledCollectionIds) => this.#checkTriggerCollectionsEnabled(enabledCollectionIds)
		)

		this.#expressionVariableCollections = new ExpressionVariableCollections(db, (validCollectionIds) =>
			this.#cleanUnknownExpressionVariableCollectionIds(validCollectionIds)
		)

		this.#customActionCollections = new CustomActionCollections(db, (validCollectionIds) =>
			this.#cleanUnknownCustomActionCollectionIds(validCollectionIds)
		)

		this.#controlEvents.on('customActionDefinitionChanged', (controlId, customAction) => {
			this.#publishCustomActionDefinitions()
			this.#deps.customActionInstances.onCustomActionChanged(controlId)

			// Callers stop writing outputs which have gone. Not when it is deleted, so that they are whole again if it
			// is imported
			if (customAction) {
				const outputIds = new Set(customAction.outputs.map((output) => output.variableName))
				pruneCustomActionOutputTargetsInCallers(this.#store, controlId, outputIds)
			}
		})
		this.#controlEvents.on('customActionOutputRenamed', (controlId, fromId, toId) =>
			renameCustomActionOutputInCallers(this.#store, controlId, fromId, toId)
		)

		this.#customFeedbackCollections = new CustomFeedbackCollections(db, (validCollectionIds) =>
			this.#cleanUnknownCustomFeedbackCollectionIds(validCollectionIds)
		)

		this.#controlEvents.on('customFeedbackDefinitionChanged', (controlId) => {
			this.#publishCustomFeedbackDefinitions()
			// How deeply the custom actions nest includes the custom feedbacks they use
			this.#publishCustomActionDefinitions()
			this.#deps.customFeedbackInstances.onCustomFeedbackChanged(controlId)
		})

		this.#customElementCollections = new CustomElementCollections(db, (validCollectionIds) =>
			this.#cleanUnknownCustomElementCollectionIds(validCollectionIds)
		)

		this.#controlEvents.on('customElementDefinitionChanged', () => this.#publishCustomElementDefinitions())

		this.#customPresetCollections = new CustomPresetCollections(
			db,
			(validCollectionIds) => this.#cleanUnknownCustomPresetCollectionIds(validCollectionIds),
			() => this.#publishCustomPresetDefinitions()
		)

		this.#controlEvents.on('customPresetDefinitionChanged', () => this.#publishCustomPresetDefinitions())
	}

	#cleanUnknownCustomElementCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomElement) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	/**
	 * Publish each custom element as a composite element, so that it can be used by other controls
	 */
	#publishCustomElementDefinitions = debounceFn(
		(): void => {
			const customElements = new Map<string, ControlCustomElement>()
			for (const control of this.#store.controls.values()) {
				const parsedId = ParseControlId(control.controlId)
				if (control instanceof ControlCustomElement && parsedId?.type === 'custom-element') {
					customElements.set(parsedId.customElementId, control)
				}
			}

			const analysis = analyseNestedCalls(
				new Map([...customElements].map(([id, control]) => [id, control.getUsedCustomElementIds()])),
				MAX_CUSTOM_ELEMENT_DEPTH
			)

			const definitions: Record<string, CompositeElementDefinition> = {}
			for (const [id, control] of customElements) {
				const useAnalysis = analysis.get(id)
				if (useAnalysis) control.setUseAnalysis(useAnalysis, describeElementUseProblem(customElements, useAnalysis))

				definitions[id] = control.toCompositeElementDefinition(id)
			}

			this.#deps.instance.definitions.setCustomElementDefinitions(definitions)
		},
		{
			before: false,
			after: true,
			wait: 10,
			maxWait: 50,
		}
	)

	#cleanUnknownCustomPresetCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomPreset) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	/**
	 * Publish each custom preset as a preset, so that it can be placed like the presets of a connection
	 */
	#publishCustomPresetDefinitions = debounceFn(
		(): void => {
			this.#doPublishCustomPresetDefinitions()
		},
		{
			before: false,
			after: true,
			wait: 50,
			maxWait: 200,
		}
	)

	/**
	 * Publish the custom presets now, rather than once their changes have settled, for when one must be placed straight
	 * after it is made
	 */
	publishCustomPresetDefinitionsNow(): void {
		this.#publishCustomPresetDefinitions.cancel()
		this.#doPublishCustomPresetDefinitions()
	}

	#doPublishCustomPresetDefinitions(): void {
		const customPresets: CustomPresetSource[] = []
		for (const control of this.#store.controls.values()) {
			const parsedId = ParseControlId(control.controlId)
			if (!(control instanceof ControlCustomPreset) || parsedId?.type !== 'custom-preset') continue

			const button = control.toPresetButton()
			customPresets.push({
				id: parsedId.customPresetId,
				name: control.options.name,
				description: control.options.description,
				sortOrder: control.options.sortOrder,
				collectionId: control.options.collectionId,
				model: button.model,
				localVariableInputs: button.localVariableInputs,
			})
		}

		const { presets, sections } = buildCustomPresetDefinitions(
			customPresets,
			this.#customPresetCollections.collectionData
		)
		this.#deps.instance.definitions.setCustomPresetDefinitions(presets, sections)
	}

	#cleanUnknownCustomFeedbackCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomFeedback) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	/**
	 * Publish each custom feedback as a feedback, so that it can be used by other controls
	 */
	#publishCustomFeedbackDefinitions = debounceFn(
		(): void => {
			const { customFeedbacks, analysis } = this.#analyseCustomCalls()

			const definitions: Record<string, FeedbackDefinition> = {}
			for (const [id, control] of customFeedbacks) {
				const callAnalysis = analysis.customFeedbacks.get(id)
				if (callAnalysis) control.setCallAnalysis(callAnalysis, describeUseProblem(customFeedbacks, callAnalysis))

				definitions[id] = control.toFeedbackDefinition()
			}

			this.#deps.instance.definitions.setFeedbackDefinitions(CUSTOM_CONNECTION_ID, definitions)
		},
		{
			before: false,
			after: true,
			wait: 10,
			maxWait: 50,
		}
	)

	/**
	 * Which custom actions and custom feedbacks call each other, so that the calls which can never run can be shown as
	 * such. They are analysed together, as the depth of a custom action includes the custom feedbacks it uses
	 */
	#analyseCustomCalls(): {
		customActions: Map<string, ControlCustomAction>
		customFeedbacks: Map<string, ControlCustomFeedback>
		analysis: ReturnType<typeof analyseCustomCalls>
	} {
		const customActions = new Map<string, ControlCustomAction>()
		const customFeedbacks = new Map<string, ControlCustomFeedback>()
		for (const control of this.#store.controls.values()) {
			const parsedId = ParseControlId(control.controlId)
			if (control instanceof ControlCustomAction && parsedId?.type === 'custom-action') {
				customActions.set(parsedId.customActionId, control)
			} else if (control instanceof ControlCustomFeedback && parsedId?.type === 'custom-feedback') {
				customFeedbacks.set(parsedId.customFeedbackId, control)
			}
		}

		const analysis = analyseCustomCalls(
			new Map([...customActions].map(([id, control]) => [id, control.getDirectCalls()])),
			new Map([...customFeedbacks].map(([id, control]) => [id, control.getCalledCustomFeedbackIds()]))
		)

		return { customActions, customFeedbacks, analysis }
	}

	#cleanUnknownCustomActionCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomAction) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	/**
	 * Publish each custom action as an action, so that it can be used by other controls
	 */
	#publishCustomActionDefinitions = debounceFn(
		(): void => {
			const { customActions, analysis } = this.#analyseCustomCalls()

			const definitions: Record<string, ActionDefinition> = {}
			for (const [id, control] of customActions) {
				const callAnalysis = analysis.customActions.get(id)
				if (callAnalysis) control.setCallAnalysis(callAnalysis, describeCallProblem(customActions, callAnalysis))

				definitions[id] = control.toActionDefinition()
			}

			this.#deps.instance.definitions.setActionDefinitions(CUSTOM_CONNECTION_ID, definitions)
		},
		{
			before: false,
			after: true,
			wait: 10,
			maxWait: 50,
		}
	)

	#cleanUnknownTriggerCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlTrigger) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	#checkTriggerCollectionsEnabled(enabledCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlTrigger) {
				control.setCollectionEnabled(
					!control.options.collectionId || enabledCollectionIds.has(control.options.collectionId)
				)
			}
		}
	}

	#cleanUnknownExpressionVariableCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlExpressionVariable) {
				control.checkCollectionIdIsValid(validCollectionIds)
			}
		}
	}

	/**
	 * Delegation accessors for consumers that only have a ControlsController reference.
	 * The authoritative implementations live on the ControlStore.
	 */
	get triggerEvents(): TriggerEvents {
		return this.#store.triggerEvents
	}

	getControl(controlId: SomeControlId): SomeControl | undefined {
		return this.#store.getControl(controlId)
	}

	getAllControls(): ReadonlyMap<SomeControlId, SomeControl> {
		return this.#store.getAllControls()
	}

	pressControl(
		controlId: SomeControlId,
		pressed: boolean,
		source: ControlPressSource | null,
		force?: boolean
	): boolean {
		return this.#store.pressControl(controlId, pressed, source, force)
	}

	rotateControl(controlId: SomeControlId, delta: number, surfaceId: string | undefined): boolean {
		return this.#store.rotateControl(controlId, delta, surfaceId)
	}

	abortAllDelayedActions(exceptSignal: AbortSignal | null): void {
		this.#store.abortAllDelayedActions(exceptSignal)
	}

	/**
	 * Check the connection-status of every control
	 */
	checkAllStatus = debounceFn(
		(): void => {
			for (const control of this.#store.controls.values()) {
				if (typeof control.checkButtonStatus === 'function') {
					control.checkButtonStatus()
				}
			}
		},
		{
			before: false,
			after: true,
			wait: 100,
			maxWait: 500,
		}
	)

	createRestApiRouter(): express.Router {
		return createControlsRestApiRouter(this.#store.controls, this, this.#deps.pageStore, this.#deps.userconfig)
	}

	createTrpcRouter() {
		const self = this
		return router({
			activeLearn: this.#activeLearningStore.createTrpcRouter(),
			triggers: createTriggersTrpcRouter(
				this.#controlChangeEvents,
				this.#triggerCollections,
				this.#store,
				this.#factory
			),
			customActions: createCustomActionTrpcRouter(
				this.#controlChangeEvents,
				this.#customActionCollections,
				this.#store,
				this.#factory,
				this.#deps.customActionInstances
			),
			customFeedbacks: createCustomFeedbackTrpcRouter(
				this.#controlChangeEvents,
				this.#customFeedbackCollections,
				this.#store,
				this.#factory,
				this.#deps.customFeedbackInstances
			),
			buildingBlockInputs: createBuildingBlockInputsTrpcRouter(this.#store),
			customElements: createCustomElementTrpcRouter(
				this.#controlChangeEvents,
				this.#controlEvents,
				this.#customElementCollections,
				this.#store,
				this.#factory
			),
			customPresets: createCustomPresetTrpcRouter(
				this.#controlChangeEvents,
				this.#controlEvents,
				this.#customPresetCollections,
				this.#store,
				this.#factory,
				this.#deps.pageStore,
				this.#deps.instance.definitions,
				this
			),
			expressionVariables: createExpressionVariableTrpcRouter(
				this.#controlChangeEvents,
				this.#expressionVariableCollections,
				this.#store,
				this.#expressionVariableNamesMap,
				this.#deps.instance.definitions,
				this.#factory
			),
			events: createEventsTrpcRouter(this.#store.controls, this.#deps.instance.definitions),
			entities: createEntitiesTrpcRouter(
				this.#store.controls,
				this.#deps.instance.definitions,
				this.#activeLearningStore
			),
			actionSets: createActionSetsTrpcRouter(this.#store.controls),
			steps: createStepsTrpcRouter(this.#store.controls),
			styles: createStylesTrpcRouter(this.#store.controls),

			...createControlsTrpcRouter(
				this.#logger,
				this.#store.controls,
				this.#deps.pageStore,
				this.#deps.instance.definitions,
				this.#controlEvents,
				this,
				this.#deps.userconfig
			),

			watchControl: publicProcedure
				.input(
					z.object({
						controlId: zodStoredControlId,
					})
				)
				.subscription(async function* ({ input, signal }): AsyncGenerator<UIControlUpdate> {
					const control = self.getControl(input.controlId)
					if (!control) throw new Error(`Control ${input.controlId} not found`)

					const changes = toIterable(control.updateEvents, 'update', signal)

					const config = control.toJSON()
					// The input only accepts the ids of stored controls, so this is never a preset
					if (config.type === 'preset:button') throw new Error(`Control ${input.controlId} is a preset`)
					yield {
						type: 'init',
						// Each control class sends the runtime props of its own type
						control: { type: config.type, config, runtime: control.toRuntimeJSON() } as UIControlState,
					}

					for await (const [change] of changes) {
						// Not a preset (checked above), so the patches are of a SomeControlModel
						yield change as UIControlUpdate
					}
				}),
		})
	}

	/**
	 * Get all of the button controls
	 */
	getAllButtons(): Array<
		| ControlButtonLayered
		| ControlButtonPresetReference
		| ControlButtonPageDown
		| ControlButtonPageNumber
		| ControlButtonPageUp
	> {
		const buttons: Array<
			| ControlButtonLayered
			| ControlButtonPresetReference
			| ControlButtonPageDown
			| ControlButtonPageNumber
			| ControlButtonPageUp
		> = []
		for (const control of this.#store.controls.values()) {
			if (
				control instanceof ControlButtonLayered ||
				control instanceof ControlButtonPresetReference ||
				control instanceof ControlButtonPageDown ||
				control instanceof ControlButtonPageNumber ||
				control instanceof ControlButtonPageUp
			) {
				buttons.push(control)
			}
		}
		return buttons
	}

	/**
	 * Get all of the trigger controls
	 */
	getAllTriggers(): ControlTrigger[] {
		const triggers: ControlTrigger[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlTrigger) {
				triggers.push(control)
			}
		}
		return triggers
	}

	/**
	 * Get all of the expression variable controls
	 */
	getAllExpressionVariables(): ControlExpressionVariable[] {
		const variables: ControlExpressionVariable[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlExpressionVariable) {
				variables.push(control)
			}
		}
		return variables
	}

	/**
	 * Get all of the custom action controls
	 */
	getAllCustomActions(): ControlCustomAction[] {
		const customActions: ControlCustomAction[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomAction) {
				customActions.push(control)
			}
		}
		return customActions
	}

	/**
	 * Get all of the custom feedback controls
	 */
	getAllCustomFeedbacks(): ControlCustomFeedback[] {
		const customFeedbacks: ControlCustomFeedback[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomFeedback) {
				customFeedbacks.push(control)
			}
		}
		return customFeedbacks
	}

	/**
	 * Get all of the custom element controls
	 */
	getAllCustomElements(): ControlCustomElement[] {
		const customElements: ControlCustomElement[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomElement) {
				customElements.push(control)
			}
		}
		return customElements
	}

	/**
	 * Get all of the custom preset controls
	 */
	getAllCustomPresets(): ControlCustomPreset[] {
		const customPresets: ControlCustomPreset[] = []
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlCustomPreset) {
				customPresets.push(control)
			}
		}
		return customPresets
	}

	/**
	 * Count the controls of a given type
	 */
	getControlCountOfType(type: string): number {
		let count = 0
		for (const control of this.#store.controls.values()) {
			if (control.type === type) count++
		}
		return count
	}

	/**
	 * Count the page variables across all pages
	 */
	getPageVariableCount(): number {
		let count = 0
		for (const control of this.#store.controls.values()) {
			if (control instanceof ControlPage) count += control.entities.getLocalVariableEntities().length
		}
		return count
	}

	getExpressionVariableByName(name: string): ControlExpressionVariable | undefined {
		if (!name) return undefined

		const controlId = this.#expressionVariableNamesMap.getControlIdByName(name)
		if (!controlId) return undefined

		return this.getControl(controlId) as ControlExpressionVariable | undefined
	}

	/**
	 * Get a Trigger control if it exists
	 */
	getTrigger(triggerId: string): ControlTrigger | undefined {
		const controlId = CreateTriggerControlId(triggerId)
		const control = this.#store.controls.get(controlId)
		if (!control || !(control instanceof ControlTrigger)) return undefined
		return control
	}

	/**
	 * Import a control
	 */
	importControl(
		location: ControlLocation,
		definition: SomeButtonModel,
		forceControlId?: BankControlId
	): BankControlId | null {
		// Delete old control at the coordinate
		const oldControlId = this.#deps.pageStore.getControlIdAt(location)
		if (oldControlId) {
			this.deleteControl(oldControlId)
		}

		const newControlId = forceControlId || CreateBankControlId(nanoid())
		const newControl = this.#factory.createClassForControl(newControlId, 'button', definition, true)
		if (newControl) {
			this.#store.controls.set(newControlId, newControl)

			this.#controlEvents.emit('controlPlacedAt', location, newControlId)
			// It was made before it was placed, so anything relative to its location must be resolved again
			newControl.triggerLocationHasChanged()

			newControl.start(true)

			return newControlId
		}

		return null
	}

	/**
	 * Import a trigger
	 */
	importTrigger(controlId: TriggerControlId, definition: TriggerModel): boolean {
		if (this.#store.controls.has(controlId)) throw new Error(`Trigger ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'trigger', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)
			newControl.start(true)

			if (newControl instanceof ControlTrigger) {
				newControl.setCollectionEnabled(this.#triggerCollections.isCollectionEnabled(newControl.options.collectionId))
			}

			return true
		}

		return false
	}

	/**
	 * Import an expression variable
	 */
	importExpressionVariable(
		controlId: ExpressionVariableControlId,
		definition: ExpressionVariableModel
	): ControlExpressionVariable | undefined {
		if (this.#store.controls.has(controlId)) throw new Error(`ExpressionVariable ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'expression-variable', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)

			// Add to names map before it is saved, as the saved client state includes whether it is active
			const expressionVariableControl = newControl as ControlExpressionVariable
			this.#expressionVariableNamesMap.addExpressionVariable(controlId, expressionVariableControl.options.variableName)

			newControl.start(true)

			return newControl as ControlExpressionVariable
		}

		return undefined
	}

	/**
	 * Import a custom action
	 */
	importCustomAction(controlId: CustomActionControlId, definition: CustomActionModel): boolean {
		if (this.#store.controls.has(controlId)) throw new Error(`Custom action ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'custom-action', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)
			newControl.start(true)

			return true
		}

		return false
	}

	/**
	 * Import a custom feedback
	 */
	importCustomFeedback(controlId: CustomFeedbackControlId, definition: CustomFeedbackModel): boolean {
		if (this.#store.controls.has(controlId)) throw new Error(`Custom feedback ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'custom-feedback', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)
			newControl.start(true)

			return true
		}

		return false
	}

	/**
	 * Import a custom element
	 */
	importCustomElement(controlId: CustomElementControlId, definition: CustomElementModel): boolean {
		if (this.#store.controls.has(controlId)) throw new Error(`Custom element ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'custom-element', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)
			newControl.start(true)

			return true
		}

		return false
	}

	/**
	 * Import a custom preset
	 */
	importCustomPreset(controlId: CustomPresetControlId, definition: CustomPresetModel): boolean {
		if (this.#store.controls.has(controlId)) throw new Error(`Custom preset ${controlId} already exists`)

		const newControl = this.#factory.createClassForControl(controlId, 'custom-preset', definition, true)
		if (newControl) {
			this.#store.controls.set(controlId, newControl)
			newControl.start(true)

			return true
		}

		return false
	}

	/**
	 * Initialise the controls
	 */
	init(): void {
		// Init all the control classes
		// The table moves aside any control whose id is invalid, or doesn't suit its type
		for (const [controlId, controlObj] of this.#store.dbTable.entries()) {
			if (controlObj && controlObj.type) {
				const inst = this.#factory.createClassForControl(controlId, 'all', controlObj, false)
				if (inst) {
					this.#store.controls.set(controlId, inst)

					// Ensure newly loaded triggers respect their collection's enabled state
					if (inst instanceof ControlTrigger) {
						inst.setCollectionEnabled(this.#triggerCollections.isCollectionEnabled(inst.options.collectionId))
					}
				}
			}
		}

		// Ensure all collections are valid
		this.#cleanUnknownTriggerCollectionIds(this.#triggerCollections.collectAllCollectionIds())

		this.#cleanUnknownExpressionVariableCollectionIds(this.#expressionVariableCollections.collectAllCollectionIds())

		this.#cleanUnknownCustomActionCollectionIds(this.#customActionCollections.collectAllCollectionIds())

		this.#cleanUnknownCustomFeedbackCollectionIds(this.#customFeedbackCollections.collectAllCollectionIds())

		this.#cleanUnknownCustomElementCollectionIds(this.#customElementCollections.collectAllCollectionIds())

		this.#cleanUnknownCustomPresetCollectionIds(this.#customPresetCollections.collectAllCollectionIds())

		this.#publishCustomActionDefinitions()
		this.#publishCustomFeedbackDefinitions()
		this.#publishCustomElementDefinitions()
		this.#publishCustomPresetDefinitions()

		// Initialize expression variable names map
		this.#expressionVariableNamesMap.rebuildMap()
	}

	/**
	 * Start every control loaded by init, subscribing their entities and applying their side effects (internal
	 * module, special expressions, module notify, and building the copies held by entities which use custom
	 * actions and feedbacks). Controls are loaded without being started, so this must be called once at startup after everything
	 * they depend on (eg custom variables and the custom actions and feedbacks) has been loaded. They are already stored, so are
	 * not saved again.
	 * Connections that start later pick up their entities themselves.
	 */
	startAll(): void {
		for (const control of this.#store.controls.values()) {
			control.start(false)
		}
	}

	/**
	 * Propagate variable changes to the triggers. `controlIdFilter` is null for a global change, or the set of
	 * controls the change is scoped to. The controls' entities and drawing are told about the changes they care
	 * about by the variable dependency registry.
	 */
	onVariablesChanged(
		allChangedVariablesSet: ReadonlySet<string>,
		controlIdFilter: ReadonlySet<SomeControlId> | null
	): void {
		this.#store.triggerEvents.emit('variables_changed', allChangedVariablesSet, controlIdFilter)
	}

	/**
	 * A control moved to a different page, so its `$(page:x)` references now resolve against a different
	 * page control - re-evaluate its page-variable feedbacks. No-op if the page is unchanged.
	 */
	notifyControlMovedPage(controlId: BankControlId, fromPageNumber: number, toPageNumber: number): void {
		const fromPageId = this.#deps.pageStore.getPageId(fromPageNumber)
		const toPageId = this.#deps.pageStore.getPageId(toPageNumber)
		if (!fromPageId || !toPageId || fromPageId === toPageId) return

		const changed = new Set<string>()
		for (const pageNumber of [fromPageNumber, toPageNumber]) {
			for (const entity of this.#getPageVariableEntities(pageNumber) ?? []) {
				const name = entity.rawLocalVariableName
				if (name) changed.add(`page:${name}`)
			}
		}
		if (changed.size === 0) return

		this.#deps.variableValues.emit('variablesChanged', changed, NO_CONNECTION_LABELS, controlId)
	}

	/**
	 * Propagate composite element changes
	 * @param allChangedElementIds - composite element ids with changes
	 */
	onCompositeElementsChanged(allChangedElementIds: ReadonlySet<CompositeElementIdString>): void {
		if (allChangedElementIds.size === 0) return

		for (const control of this.#store.controls.values()) {
			control.drawing?.onCompositeElementsChanged(allChangedElementIds)
		}
	}

	/**
	 * A control finished rendering. Notify every drawer so any that mirror or reference that location can redraw.
	 * @param location - the grid location that was drawn
	 * @param render - the resulting render
	 */
	onButtonDrawn(location: ControlLocation, render: ImageResult): void {
		// Only the controls whose last draw referenced this location can be affected
		const controlIds = this.#store.referencedLocations.getControlsReferencing(formatLocation(location))
		if (!controlIds) return

		// Copy, as a drawer may report new references (and so modify the set) while being notified
		for (const controlId of [...controlIds]) {
			this.#store.controls.get(controlId)?.drawing?.onButtonDrawn(location, render)
		}
	}

	/**
	 * Delete a control
	 */
	deleteControl(controlId: SomeControlId): void {
		const control = this.getControl(controlId)
		if (control) {
			control.destroy()

			this.#store.deleteControl(controlId)
		}

		const location = this.#deps.pageStore.getLocationOfControlId(controlId)
		if (location) {
			this.#controlEvents.emit('controlRemovedFrom', location)

			// Notify interested parties
			this.#controlEvents.emit('updateButtonState', location, false, undefined)

			// Force a redraw
			this.#controlEvents.emit('invalidateLocationRender', location)
		}

		// Notify that control count has changed
		this.#controlEvents.emit('controlCountChanged')
	}

	/**
	 * Delete every control whose id is of the given type (see {@link ParseControlId})
	 *
	 * This parses the ids to ensure it is exhaustive and not relying on specific implementations of each type.
	 * It yields to the event loop as it goes, as deleting thousands of controls takes long enough to stall it
	 */
	async deleteAllControlsOfType(type: ParsedControlIdType['type']): Promise<void> {
		let deleted = 0

		for (const controlId of this.#store.controls.keys()) {
			if (ParseControlId(controlId)?.type === type) {
				this.deleteControl(controlId)

				// Yield every now and then to avoid blocking the event loop
				deleted++
				if (deleted % DELETE_CONTROLS_BATCH_SIZE === 0) await yieldToEventLoop()
			}
		}
	}

	exportTriggerCollections(): TriggerCollection[] {
		return this.#triggerCollections.collectionData
	}

	replaceTriggerCollections(collections: TriggerCollection[]): void {
		this.#triggerCollections.replaceCollections(collections)
	}

	exportExpressionVariableCollections(): ExpressionVariableCollection[] {
		return this.#expressionVariableCollections.collectionData
	}

	replaceExpressionVariableCollections(collections: ExpressionVariableCollection[]): void {
		this.#expressionVariableCollections.replaceCollections(collections)
	}

	exportCustomActionCollections(): CustomActionCollection[] {
		return this.#customActionCollections.collectionData
	}

	replaceCustomActionCollections(collections: CustomActionCollection[]): void {
		this.#customActionCollections.replaceCollections(collections)
	}

	exportCustomFeedbackCollections(): CustomFeedbackCollection[] {
		return this.#customFeedbackCollections.collectionData
	}

	replaceCustomFeedbackCollections(collections: CustomFeedbackCollection[]): void {
		this.#customFeedbackCollections.replaceCollections(collections)
	}

	exportCustomElementCollections(): CustomElementCollection[] {
		return this.#customElementCollections.collectionData
	}

	replaceCustomElementCollections(collections: CustomElementCollection[]): void {
		this.#customElementCollections.replaceCollections(collections)
	}

	exportCustomPresetCollections(): CustomPresetCollection[] {
		return this.#customPresetCollections.collectionData
	}

	replaceCustomPresetCollections(collections: CustomPresetCollection[]): void {
		this.#customPresetCollections.replaceCollections(collections)
	}

	/**
	 * Clear the button at a location, optionally recreating it as a given type.
	 * This is what the web UI does to reset a button, so the REST API shares it.
	 * @param location Location in the grid
	 * @param newType The type of the new control to create, or null to leave the location empty
	 * @returns the id of the new control, or null if none was created
	 */
	resetControlAt(location: ControlLocation, newType: string | null): BankControlId | null {
		const controlId = this.#deps.pageStore.getControlIdAt(location)
		if (controlId) {
			this.deleteControl(controlId)
		}

		if (!newType) return null
		return this.createButtonControl(location, newType)
	}

	/**
	 * Create a control
	 * Danger: This will not delete an existing control from the specified location
	 * @param location Location to place in the grid
	 * @param newType The type of the new control to create (if any)
	 * @returns controlId
	 * @access public
	 */
	createButtonControl(location: ControlLocation, newType: string): BankControlId | null {
		if (!this.#deps.pageStore.isPageValid(location.pageNumber)) return null

		const controlId = CreateBankControlId(nanoid())
		const newControl = this.#factory.createClassForControl(controlId, 'button', newType, false)
		if (!newControl) return null

		this.#store.controls.set(controlId, newControl)
		this.#controlEvents.emit('controlPlacedAt', location, controlId)
		newControl.start(true)

		// Notify interested parties
		this.#controlEvents.emit('updateButtonState', location, false, undefined)

		// Force a redraw
		this.#controlEvents.emit('invalidateLocationRender', location)

		// Notify that control count has changed
		this.#controlEvents.emit('controlCountChanged')

		return controlId
	}

	/**
	 * Create (or import) the page control that owns a page's local variables.
	 * There is exactly one per page, keyed by the page's stable id. Safe to call for a page that already
	 * has one during reconciliation (it becomes a no-op unless a `storage` model is given to import).
	 * @param pageId Stable id of the page
	 * @param storage Persisted model to import, or null to create an empty one
	 * @param isImport Whether this is an import, and needs additional processing
	 * @returns the page controlId
	 */
	createPageControl(pageId: string, storage: PageControlModel | null, isImport: boolean): string {
		const controlId = CreatePageControlId(pageId)

		const existing = this.#store.getControl(controlId)
		if (existing) {
			// Nothing to do during reconciliation if we're not importing new data
			if (!storage) return controlId

			// Replace the existing control with the imported data
			this.deleteControl(controlId)
		}

		const newControl = this.#factory.createClassForControl(controlId, 'all', storage ?? 'page', isImport)
		if (!newControl) throw new Error(`Failed to create page control for page "${pageId}"`)

		this.#store.controls.set(controlId, newControl)
		newControl.start(true)

		return controlId
	}

	/**
	 * Clear all of a page's local variables (used when the page is wiped). No-op if the page has no
	 * page control (e.g. it was already deleted).
	 */
	clearPageVariables(pageId: string): void {
		const control = this.#store.getControl(CreatePageControlId(pageId))
		if (control instanceof ControlPage) control.clearVariables()
	}

	setTriggerCollectionEnabled(collectionId: string, enabled: boolean | 'toggle'): void {
		this.#triggerCollections.setCollectionEnabled(collectionId, enabled)
	}
	isTriggerCollectionEnabled(collectionId: string, onlyDirect: boolean): boolean {
		return this.#triggerCollections.isCollectionEnabled(collectionId, onlyDirect)
	}

	/**
	 * Find or create a preset temporary control
	 * These are non-persistent controls that are used to perform the reactive drawing of a preset.
	 */
	getOrCreatePresetControl(
		connectionId: string,
		presetId: string,
		variableValues: VariableValues | null
	): ControlButtonPreset | null {
		let presetModel = this.#deps.instance.definitions.convertPresetToPreviewControlModel(connectionId, presetId)
		if (!presetModel) return null

		// Interleave the values into the preset
		let usedVariableValues: VariableValues | undefined
		if (variableValues) {
			presetModel = {
				...presetModel,
				localVariables: structuredClone(presetModel.localVariables),
			}

			usedVariableValues = injectOverriddenLocalVariableValues(presetModel.localVariables, variableValues)
		}

		const variablesHash =
			usedVariableValues && Object.keys(usedVariableValues).length > 0
				? crypto.createHash('sha256').update(createStableObjectHash(usedVariableValues)).digest('hex')
				: 'default'

		// Check for an existing control that should be reused
		const controlId = CreatePresetControlId(connectionId, presetId, variablesHash)
		const control = this.#store.controls.get(controlId)
		if (control) return control as ControlButtonPreset

		const newControl = this.#factory.createPresetControl(connectionId, presetId, variablesHash, presetModel)

		this.#store.controls.set(controlId, newControl)
		newControl.start(true)

		// Force a redraw
		this.#controlEvents.emit('invalidateControlRender', controlId)

		return newControl
	}

	/**
	 * Update values for some feedbacks
	 * @param connectionId
	 * @param result - object containing new values for the feedbacks that have changed
	 */
	updateFeedbackValues(connectionId: string, result: NewFeedbackValue[]): void {
		this.#store.updateFeedbackValues(connectionId, result)
	}

	/**
	 * Prune any items on controls which belong to an unknown connectionId
	 * @access public
	 */
	verifyConnectionIds(knownConnectionIds: ReadonlySet<string>): void {
		for (const control of this.#store.controls.values()) {
			if (!control.supportsEntities) continue
			control.entities.verifyConnectionIds(knownConnectionIds)
		}
	}

	createVariablesAndExpressionParser(
		controlId: SomeControlId | null | undefined,
		overrideVariableValues?: VariableValues | null,
		options?: ExpressionParserOptions
	): VariablesAndExpressionParser {
		return this.#store.createVariablesAndExpressionParser(controlId, overrideVariableValues ?? null, options)
	}
}

/**
 * Describe why some of the calls of a custom action can never run, for the user
 */
function describeCallProblem(
	customActions: ReadonlyMap<string, ControlCustomAction>,
	analysis: NestedCallAnalysis
): string | null {
	if (analysis.loop) {
		const through = analysis.loop
			.slice(1, -1)
			.map((id) => `"${customActions.get(id)?.options.name || id}"`)
			.join(', then ')
		return through
			? `It calls back into itself through ${through}. That call back does nothing.`
			: 'It calls itself. That call does nothing.'
	}
	if (analysis.tooDeep) {
		return `Its calls to other custom actions, with the custom feedbacks they use, are nested more than ${MAX_CUSTOM_ACTION_DEPTH} deep. The deepest do nothing.`
	}
	return null
}

/**
 * Describe why some of the uses of a custom feedback can never work, for the user
 */
function describeUseProblem(
	customFeedbacks: ReadonlyMap<string, ControlCustomFeedback>,
	analysis: NestedCallAnalysis
): string | null {
	if (analysis.loop) {
		const through = analysis.loop
			.slice(1, -1)
			.map((id) => `"${customFeedbacks.get(id)?.options.name || id}"`)
			.join(', then ')
		return through
			? `It uses itself through ${through}. That use is always false.`
			: 'It uses itself. That use is always false.'
	}
	if (analysis.tooDeep) {
		return `Its uses of other custom feedbacks are nested more than ${MAX_CUSTOM_ACTION_DEPTH} deep. The deepest are always false.`
	}
	return null
}

/**
 * Describe why some of the uses of a custom element can never be drawn, for the user
 */
function describeElementUseProblem(
	customElements: ReadonlyMap<string, ControlCustomElement>,
	analysis: NestedCallAnalysis
): string | null {
	// A loop is only drawn as ∞ if it comes back round before it is nested too deep
	if (analysis.loop && analysis.loop.length - 1 <= MAX_CUSTOM_ELEMENT_DEPTH) {
		const through = analysis.loop
			.slice(1, -1)
			.map((id) => `"${customElements.get(id)?.options.name || id}"`)
			.join(', then ')
		return through
			? `It uses itself through ${through}. That use is drawn as ∞.`
			: 'It uses itself. That use is drawn as ∞.'
	}
	if (analysis.tooDeep) {
		return `Its uses of other custom elements are nested more than ${MAX_CUSTOM_ELEMENT_DEPTH} deep. The deepest are drawn as a placeholder.`
	}
	return null
}
