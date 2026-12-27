import { isInternalConnectionId } from '@companion-app/shared/ConnectionId.js'
import { validateActionSetId } from '@companion-app/shared/ControlId.js'
import { StepExpressionBlockedVariables } from '@companion-app/shared/ControlLocation.js'
import {
	ActionStepOptionsSchema,
	createEmptyActionSet,
	createEmptyActionSets,
	setActionSet,
	type ActionExecutionMode,
	type ActionSetId,
	type ActionSetsModel,
	type ActionStepOptions,
	type ControlEventsActionSetId,
	type SomeActionSetModel,
	type SomeActionSetProperties,
} from '@companion-app/shared/Model/ActionModel.js'
import type { ButtonModelBase, ButtonOptionsBase, NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import {
	EntityModelType,
	FeedbackEntitySubType,
	type FeedbackValue,
	type ResolvedFeedbackStyleOverride,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import { exprExpr } from '@companion-app/shared/Model/Options.js'
import { stringifyVariableValue, type VariableValues } from '@companion-app/shared/Model/Variables.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { CompanionFeedbackButtonStyleResult } from '@companion-module/base'
import type { IPageStore } from '../../Page/Store.js'
import { GetLegacyStyleProperty, ParseLegacyStyle } from '../../Resources/ConvertLegacyStyleToElements.js'
import type { VariableDependency, VariableDependencyListener } from '../../Variables/DependencyRegistry.js'
import type {
	ExpressionParserOptions,
	VariablesAndExpressionParser,
} from '../../Variables/VariablesAndExpressionParser.js'
import type { ControlStepsRuntimeManager } from './ControlActionSetAndStepsManager.js'
import type { ControlEntityInstance } from './EntityInstance.js'
import type { ControlEntityList } from './EntityList.js'
import { ControlEntityListPoolBase, type ControlEntityListPoolProps } from './EntityListPoolBase.js'
import { WithEntityEditing, WithStepEditing } from './EntityListPoolEditingMixin.js'
import type { NewSpecialExpressionValue } from './SpecialExpressions.js'
import type { NewFeedbackValue } from './Types.js'

interface CurrentStepFromExpression {
	type: 'expression'

	expression: string

	lastStepId: string
}
interface CurrentStepFromId {
	type: 'id'

	id: string
}

export interface ControlEntityListActionSet {
	readonly list: ControlEntityList
	properties: SomeActionSetProperties
}

export interface ControlEntityListActionSetActions {
	readonly actions: ControlEntityInstance[]
	readonly properties: Readonly<SomeActionSetProperties>
}

export interface ControlEntityListActionStep {
	readonly sets: Map<ActionSetId, ControlEntityListActionSet>
	options: ActionStepOptions
}

/**
 * The shared button entity-pool base. Owns the steps/action-sets and all runtime/read behaviour (loading,
 * step navigation, evaluation, serialization). It is abstract and does not pin the `isEditable` discriminant -
 * the read-only {@link ControlEntityListPoolButton} and the editable {@link EditableControlEntityListPoolButton}
 * extend it as siblings, each setting `isEditable`. (Sibling, not parent/child, so each can pin the literal
 * discriminant without an override conflict.)
 */
export abstract class ButtonEntityListPoolBase
	extends ControlEntityListPoolBase
	implements VariableDependencyListener<null>
{
	readonly #feedbacks: ControlEntityList
	readonly #localVariables: ControlEntityList

	protected readonly steps = new Map<string, ControlEntityListActionStep>()

	readonly #pageStore: IPageStore
	readonly #getPageVariableEntities: (pageNumber: number) => ControlEntityInstance[] | null
	protected readonly sendRuntimePropsChange: () => void

	/**
	 * The current step
	 */
	protected currentStep: CurrentStepFromExpression | CurrentStepFromId = { type: 'id', id: '0' }

	/** The variables the step expression last read, when the current step comes from an expression */
	readonly #stepVariables: VariableDependency<null>

	#hasRotaryActions = false

	get currentStepId(): string {
		switch (this.currentStep.type) {
			case 'id':
				return this.currentStep.id
			case 'expression':
				return this.currentStep.lastStepId
			default:
				assertNever(this.currentStep)
				throw new Error('Unsupported step mode')
		}
	}

	/** The `$(inputs:*)` variables of the button, which only a custom preset has (its inputs) */
	readonly #getInputVariables: () => ButtonInputVariables | null

	/** The `$(inputs:*)` variables of the button, which only a custom preset has (its inputs) */
	getInputVariables(): ButtonInputVariables | null {
		return this.#getInputVariables()
	}

	/** Whether the button has an input with an id, which a local variable can't then be named */
	protected isInputId(id: string): boolean {
		const inputVariables = this.#getInputVariables()
		return (
			!!inputVariables &&
			(Object.hasOwn(inputVariables.values, `inputs:${id}`) ||
				Object.hasOwn(inputVariables.expressions, `inputs:${id}`))
		)
	}

	/**
	 * @param getInputVariables The `$(inputs:*)` variables of the button, which only a custom preset has
	 */
	constructor(
		props: ControlEntityListPoolProps,
		sendRuntimePropsChange: () => void,
		isLayeredButton: boolean,
		getInputVariables: () => ButtonInputVariables | null
	) {
		super(props, isLayeredButton, [])

		this.#getInputVariables = getInputVariables

		this.#pageStore = props.pageStore
		this.#getPageVariableEntities = props.getPageVariableEntities
		this.sendRuntimePropsChange = sendRuntimePropsChange
		this.#stepVariables = props.variableDependencies.create(this, props.controlId, null)

		this.#feedbacks = this.createEntityList({
			type: EntityModelType.Feedback,
			feedbackListType: isLayeredButton ? FeedbackEntitySubType.StyleOverride : undefined,
		})
		this.#localVariables = this.createEntityList({
			type: EntityModelType.Feedback,
			feedbackListType: FeedbackEntitySubType.Value,
		})

		this.currentStep = { type: 'id', id: '0' }

		this.steps.set('0', this.getNewStepValue(null, null, false))
	}

	loadStorage(storage: ButtonModelBase, isImport: boolean): void {
		this.#feedbacks.loadStorage(storage.feedbacks || [], isImport)
		this.#localVariables.loadStorage(storage.localVariables || [], isImport)

		// Inform modules of the cleanup of the actions being replaced, as EntityList.loadStorage does for the other lists
		for (const step of this.steps.values()) {
			for (const set of step.sets.values()) {
				set.list.cleanup()
			}
		}
		this.steps.clear()

		for (const [id, stepObj] of Object.entries(storage.steps ?? {})) {
			this.steps.set(id, this.getNewStepValue(stepObj.action_sets, stepObj.options, isImport))
		}

		this.currentStep = { type: 'id', id: this.getStepIds()[0] } // TODO - other modes?
		this.#stepVariables.set(null)
	}

	override destroy(): void {
		super.destroy()
		this.#stepVariables.dispose()
	}

	/**
	 * Get direct the feedback instances
	 */
	getFeedbackEntities(): SomeEntityModel[] {
		return this.#feedbacks.getDirectEntities().map((ent) => ent.asEntityModel(true))
	}

	/**
	 * Get direct the local variable instances
	 */
	getLocalVariableEntities(): ControlEntityInstance[] {
		return this.#localVariables.getAllEntities()
	}

	/**
	 * A button lives on the grid, so its parser gets the full `this:*` context from its location, plus
	 * its page's `$(page:x)` variables.
	 */
	createVariablesAndExpressionParser(
		overrideVariableValues: VariableValues | null,
		options?: ExpressionParserOptions
	): VariablesAndExpressionParser {
		const location = this.#pageStore.getLocationOfControlId(this.controlId)

		const inputVariables = this.#getInputVariables()

		const parser = this.variableValues.createVariablesAndExpressionParser(
			location,
			this.getLocalVariableEntities(),
			inputVariables ? { ...inputVariables.values, ...overrideVariableValues } : overrideVariableValues,
			location ? this.#getPageVariableEntities(location.pageNumber) : null,
			options
		)
		if (inputVariables) parser.addComputedVariables(inputVariables.expressions)
		return parser
	}

	asNormalButtonSteps(): NormalButtonSteps {
		const stepsJson: NormalButtonSteps = {}
		for (const [id, step] of this.steps) {
			stepsJson[id] = {
				action_sets: this.stepAsActionSetsModel(step),
				options: step.options,
			}
		}

		return stepsJson
	}

	protected stepAsActionSetsModel(step: ControlEntityListActionStep): ActionSetsModel {
		const actionSets = createEmptyActionSets()
		for (const [setId, set] of step.sets) {
			setActionSet(actionSets, setId, {
				...set.properties,
				actions: set.list.getDirectEntities().map((ent) => ent.asEntityModel(true)),
			})
		}

		return actionSets
	}

	protected getEntityList(listId: SomeSocketEntityLocation): ControlEntityList | undefined {
		if (listId === 'feedbacks') return this.#feedbacks
		if (listId === 'local-variables') return this.#localVariables

		if (typeof listId === 'object' && 'setId' in listId && 'stepId' in listId) {
			return this.steps.get(listId.stepId)?.sets.get(listId.setId)?.list
		}

		return undefined
	}

	protected getLocalVariablesList(): ControlEntityList {
		return this.#localVariables
	}

	protected getAllEntityLists(): ControlEntityList[] {
		const entityLists: ControlEntityList[] = [this.#feedbacks, this.#localVariables]

		for (const step of this.steps.values()) {
			for (const set of step.sets.values()) entityLists.push(set.list)
		}

		return entityLists
	}

	getFeedbackStyleOverrides(
		defaultNoTopBar: boolean | undefined
	): ReadonlyMap<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>> {
		const result = new Map<string, Map<string, ResolvedFeedbackStyleOverride>>()

		const pushOverride = (elementId: string, elementProperty: string, override: ResolvedFeedbackStyleOverride) => {
			const targetMap = result.get(elementId) ?? new Map<string, ResolvedFeedbackStyleOverride>()

			// Hack: merge imageBuffers so that they stack instead of replacing
			// Only applies to plain (boolean/advanced) overrides, not value-feedback transforms
			if (elementProperty === 'base64Image' && override.thisContext === null) {
				const existing = targetMap.get(elementProperty)
				if (
					existing &&
					existing.thisContext === null &&
					!existing.value.isExpression &&
					!override.value.isExpression &&
					Array.isArray(existing.value.value) &&
					Array.isArray(override.value.value)
				) {
					override = {
						thisContext: null,
						value: {
							isExpression: false,
							value: [...existing.value.value, ...override.value.value],
						},
					}
				}
			}

			targetMap.set(elementProperty, override)
			result.set(elementId, targetMap)
		}

		const processFeedback = (feedback: ControlEntityInstance) => {
			const overrides = feedback.styleOverrides
			if (!overrides || overrides.length === 0) return

			// Special case to flatten the 'conditionalise existing feedbacks'
			if (isInternalConnectionId(feedback.connectionId) && feedback.definitionId === 'logic_conditionalise_advanced') {
				// Check if the condition (all 'children' boolean feedbacks) is true
				if (!feedback.getBooleanFeedbackValue(null)) return

				// Get the children to treat as overrides
				const children = feedback.getChildren('feedbacks')
				if (!children || children.getAllEntities().length === 0) return

				// Process the children as if they were overrides themselves, allowing nesting of the conditionalise feedback
				for (const childFeedback of children.getDirectEntities()) {
					processFeedback(childFeedback)
				}

				return
			}

			// Get the definition, to know how to handle it
			const entityDefinition = feedback.getEntityDefinition()
			if (entityDefinition?.entityType !== EntityModelType.Feedback) return

			switch (entityDefinition.feedbackType) {
				case FeedbackEntitySubType.Boolean:
					// For boolean values, we only care about the true case
					// And the override stores the value to be applied
					if (feedback.getBooleanFeedbackValue(null)) {
						for (const override of overrides) {
							pushOverride(override.elementId, override.elementProperty, {
								value: override.override,
								thisContext: null,
							})
						}
					}
					break
				case FeedbackEntitySubType.Advanced: {
					// For advanced feedbacks, split out the value from the feedback and inject it into the map
					const style = feedback.feedbackValue
					if (!isFeedbackStyle(style)) break

					const parsedStyle = ParseLegacyStyle(style, defaultNoTopBar)
					for (const override of overrides) {
						const newValue = GetLegacyStyleProperty(
							parsedStyle,
							style,
							stringifyVariableValue(override.override.value) ?? '',
							override.elementProperty
						)
						if (newValue) {
							pushOverride(override.elementId, override.elementProperty, { value: newValue, thisContext: null })
						}
					}

					break
				}
				case FeedbackEntitySubType.Value: {
					// The override is an expression transform of the feedback value, bound to `$(this:value)` and
					// evaluated at draw time (undefined result = no override). Always coerce to an expression: an
					// override from an untrusted source (module preset, imported config) could be a plain value.
					const thisContext = { value: feedback.feedbackValue }
					for (const override of overrides) {
						pushOverride(override.elementId, override.elementProperty, {
							value: exprExpr(stringifyVariableValue(override.override.value) ?? ''),
							thisContext,
						})
					}
					break
				}
				case FeedbackEntitySubType.StyleOverride:
					// Not a real feedback
					break
				default:
					assertNever(entityDefinition.feedbackType)
					break
			}
		}

		for (const feedback of this.#feedbacks.getDirectEntities()) {
			processFeedback(feedback)
		}

		return result
	}

	getStepIds(): string[] {
		return this.steps
			.keys()
			.toArray()
			.sort((a, b) => Number(a) - Number(b))
	}

	setupRotaryActionSets(ensureCreated: boolean, skipCommit?: boolean): void {
		// Cache the value
		this.#hasRotaryActions = ensureCreated

		for (const step of this.steps.values()) {
			if (ensureCreated) {
				// ensure they exist
				if (!step.sets.has('rotate_left'))
					step.sets.set('rotate_left', this.createActionSet('rotate_left', null, false))
				if (!step.sets.has('rotate_right'))
					step.sets.set('rotate_right', this.createActionSet('rotate_right', null, false))
			} else {
				// remove the sets
				const rotateLeftSet = step.sets.get('rotate_left')
				const rotateRightSet = step.sets.get('rotate_right')

				if (rotateLeftSet) {
					rotateLeftSet.list.cleanup()
					step.sets.delete('rotate_left')
				}
				if (rotateRightSet) {
					rotateRightSet.list.cleanup()
					step.sets.delete('rotate_right')
				}
			}
		}

		if (!skipCommit) this.reportChange({ redraw: true })
	}

	/**
	 * An action set, of the type which belongs at the id. Only the actions are kept of a stored set of another type
	 * @param isCloned - give the actions fresh ids, as for an import or a duplicated step
	 */
	protected createActionSet(
		setId: ActionSetId,
		existing: SomeActionSetModel | undefined | null,
		isCloned: boolean
	): ControlEntityListActionSet {
		const empty = createEmptyActionSet(setId)
		const { actions, ...properties } =
			existing?.type === empty.type ? existing : { ...empty, actions: existing?.actions ?? [] }

		const list = this.createEntityList({ type: EntityModelType.Action })
		list.loadStorage(actions, isCloned)

		return { list, properties }
	}

	/**
	 * @param isCloned - give the actions fresh ids, as for an import or a duplicated step
	 */
	protected getNewStepValue(
		existingActions: ActionSetsModel | null,
		existingOptions: ActionStepOptions | null,
		isCloned: boolean
	): ControlEntityListActionStep {
		const options = ActionStepOptionsSchema.parse(existingOptions ?? {})
		const actionSets: Partial<ActionSetsModel> = existingActions ?? {}

		const sets = new Map<ActionSetId, ControlEntityListActionSet>()
		sets.set('down', this.createActionSet('down', actionSets.down, isCloned))
		sets.set('up', this.createActionSet('up', actionSets.up, isCloned))

		if (this.#hasRotaryActions) {
			sets.set('rotate_left', this.createActionSet('rotate_left', actionSets.rotate_left, isCloned))
			sets.set('rotate_right', this.createActionSet('rotate_right', actionSets.rotate_right, isCloned))
		}

		for (const setId in actionSets) {
			const setIdNumber = validateActionSetId(setId as ActionSetId)
			if (typeof setIdNumber === 'number') {
				sets.set(setIdNumber, this.createActionSet(setIdNumber, actionSets[setIdNumber], isCloned))
			}
		}

		return {
			sets: sets,
			options: options,
		}
	}

	isActionSetControlEventsEnabled(stepId: string, setId: ControlEventsActionSetId): boolean {
		const properties = this.steps.get(stepId)?.sets.get(setId)?.properties
		return !!properties && 'controlEvents' in properties && properties.controlEvents
	}

	/**
	 * Get the index of the current (next to execute) step
	 * @returns The index of current step
	 */
	getActiveStepIndex(): number {
		const out = this.getStepIds().indexOf(this.currentStepId)
		return out !== -1 ? out : 0
	}

	/**
	 * Update the storeResult values on the control with new calculated
	 * storeResult values
	 * @param newValues The new storeResult values
	 */
	override updateStoreResultValues(newValues: ReadonlyMap<string, NewSpecialExpressionValue<'storeResult'>>): void {
		for (const step of this.steps.values()) {
			for (const set of step.sets.values()) {
				set.list.updateStoreResultValues(newValues)
			}
		}
	}

	/**
	 * Propagate variable changes
	 */
	onVariableDependenciesChanged(
		_hits: ReadonlyArray<VariableDependency<null>>,
		changedVariables: ReadonlySet<string>
	): void {
		if (this.currentStep.type !== 'expression') return

		const stepVariables = this.#stepVariables.variableIds
		if (!stepVariables || stepVariables.isDisjointFrom(changedVariables)) return

		if (this.stepCheckExpression(true)) {
			// Something changed, so redraw
			this.reportChange({ redraw: true })
		}
	}

	/**
	 * Re-execute the expression, and update the current step if it has changed
	 * @param updateClient Whether to inform the client if the step changed
	 * @returns Whether a change was made
	 */
	protected stepCheckExpression(updateClient: boolean): boolean {
		if (this.currentStep.type !== 'expression') return false

		let changed = false

		const stepIds = this.getStepIds()

		// The expression defines the step, so it must not depend on it
		const parser = this.createVariablesAndExpressionParser(null, {
			blockedThisVariables: StepExpressionBlockedVariables,
		})

		const latestValue = parser.executeExpression(this.currentStep.expression, 'number')
		if (latestValue.ok) {
			let latestIndex = Math.max(Math.min(Number(latestValue.value) - 1, stepIds.length - 1), 0)
			if (isNaN(latestIndex)) latestIndex = 0

			const newStepId = stepIds[latestIndex]

			// Check if this will change the expected state
			changed = this.currentStep.lastStepId !== newStepId

			// Update the state
			this.currentStep.lastStepId = newStepId
			this.#stepVariables.set(latestValue.variableIds)
		} else {
			// Lets always go to the first step, to ensure we have a sane and predictable value

			this.logger.warn(`Step expression failed to evaluate: ${latestValue.error}`)

			const firstStepId = stepIds[0]

			// Check if this will change the expected state
			changed = this.currentStep.lastStepId !== firstStepId

			// Update the state
			this.currentStep.lastStepId = firstStepId
			this.#stepVariables.set(latestValue.variableIds)
		}

		// Inform clients of the change
		if (changed && updateClient) this.sendRuntimePropsChange()

		return changed
	}

	/**
	 * Update the step operation mode or expression upon button options change
	 * @param options
	 */
	stepExpressionUpdate(options: ButtonOptionsBase): void {
		if (options.stepProgression === 'expression') {
			// It may have changed, assume it has and purge the existing state
			if (this.currentStep.type !== 'expression') {
				this.currentStep = {
					type: 'expression',
					expression: options.stepExpression || '',
					lastStepId: this.getStepIds()[0],
				}
			} else {
				this.currentStep.expression = options.stepExpression || ''
			}

			this.stepCheckExpression(true)
		} else {
			if (this.currentStep.type === 'expression') {
				// Stick to whatever is currently selected
				this.currentStep = { type: 'id', id: this.currentStepId }
				this.#stepVariables.set(null)
			}
		}
	}

	/**
	 * Progress through the action-sets
	 * @param amount Number of steps to progress
	 */
	stepAdvanceDelta(amount: number): boolean {
		// If using an expression, don't allow manual progression
		if (this.currentStep.type !== 'id') return false

		if (amount && typeof amount === 'number') {
			const all_steps = this.getStepIds()
			if (all_steps.length > 0) {
				const current = all_steps.indexOf(this.currentStep.id)

				let newIndex = (current === -1 ? 0 : current) + amount
				while (newIndex < 0) newIndex += all_steps.length
				newIndex = newIndex % all_steps.length

				const newStepId = all_steps[newIndex]
				return this.stepSelectCurrent(newStepId)
			}
		}

		return false
	}

	/**
	 * Set the current (next to execute) action-set by index
	 * @param index The step index to make the next
	 */
	stepMakeCurrent(index: number): boolean {
		// If using an expression, don't allow manual progression
		if (this.currentStep.type !== 'id') return false

		if (typeof index === 'number') {
			const stepId = this.getStepIds()[index - 1]
			if (stepId !== undefined) {
				return this.stepSelectCurrent(stepId)
			}
		}

		return false
	}

	/**
	 * Set the current (next to execute) action-set by id
	 * @param stepId The step id to make the next
	 */
	stepSelectCurrent(stepId: string): boolean {
		// If using an expression, don't allow manual progression
		if (this.currentStep.type !== 'id') return false

		const step = this.steps.get(stepId)
		if (!step) return false

		// Ensure it isn't currently pressed
		// this.setPushed(false)

		this.currentStep.id = stepId

		this.sendRuntimePropsChange()

		this.reportChange({
			redraw: true,
			noSave: true,
		})

		return true
	}

	validateCurrentStepIdAndGetNextProgression(): [string | null, string | null] {
		if (this.currentStep.type === 'expression') {
			// When in the expression mode, the next step is unknown, but we can produce a sane current step id

			if (this.stepCheckExpression(true)) {
				// Something changed, so redraw
				this.reportChange({
					redraw: true,
					noSave: true,
				})
			}

			return [this.currentStep.lastStepId, null]
		}

		const stepIds = this.getStepIds()

		// For the automatic/manual progression
		const this_step_raw = this.currentStep.id
		if (stepIds.length > 0) {
			// verify 'this_step_raw' is valid, falling back to the first step if it is not
			// (findIndex returns -1 when not found, and -1 is truthy, so `|| 0` would not catch it)
			const foundIndex = stepIds.findIndex((s) => s == this_step_raw)
			const this_step_index = foundIndex === -1 ? 0 : foundIndex
			const this_step_id = stepIds[this_step_index]

			// figure out the new step
			const next_index = this_step_index + 1 >= stepIds.length ? 0 : this_step_index + 1
			const next_step_id = stepIds[next_index]

			return [this_step_id, next_step_id]
		} else {
			return [null, null]
		}
	}

	/** A set of the current step */
	#getCurrentStepSet(setId: ActionSetId) {
		const [this_step_id] = this.validateCurrentStepIdAndGetNextProgression()
		if (!this_step_id) return undefined

		return this.steps.get(this_step_id)?.sets.get(setId)
	}

	getActionsToExecuteForSet(setId: ActionSetId): ControlEntityInstance[] {
		return this.#getCurrentStepSet(setId)?.list.getDirectEntities() ?? []
	}

	/** How the actions of a set of the current step are run */
	getExecutionModeForSet(setId: ActionSetId): ActionExecutionMode {
		return this.#getCurrentStepSet(setId)?.properties.executionMode ?? 'concurrent'
	}

	getStepActions(stepId: string):
		| {
				sets: Map<ActionSetId, ControlEntityListActionSetActions>
				options: Readonly<ActionStepOptions>
		  }
		| undefined {
		const step = this.steps.get(stepId)
		if (!step) return undefined

		const sets = new Map<ActionSetId, ControlEntityListActionSetActions>()
		for (const [setId, set] of step.sets) {
			sets.set(setId, { actions: set.list.getDirectEntities(), properties: set.properties })
		}

		return {
			sets: sets,
			options: step.options,
		}
	}

	/**
	 * Update the feedbacks on the button with new values
	 * @param connectionId The instance the feedbacks are for
	 * @param newValues The new feedback values
	 */
	updateFeedbackValues(connectionId: string, newValues: ReadonlyMap<string, NewFeedbackValue>): void {
		for (const step of this.steps.values()) {
			for (const set of step.sets.values()) {
				set.list.updateFeedbackValues(connectionId, newValues)
			}
		}

		const changedVariableEntities = this.#localVariables.updateFeedbackValues(connectionId, newValues)

		const changedFeedbackEntities = this.#feedbacks.updateFeedbackValues(connectionId, newValues)
		this.#emitFeedbackValueChangesForEntities(changedFeedbackEntities)

		this.tryTriggerLocalVariablesChanged(...changedVariableEntities)
	}

	/**
	 * Update the isInverted values on the control with new calculated isInverted values
	 * @param newValues The new isInverted values
	 */
	override updateIsInvertedValues(newValues: ReadonlyMap<string, NewSpecialExpressionValue<'isInverted'>>): void {
		for (const step of this.steps.values()) {
			for (const set of step.sets.values()) {
				set.list.updateIsInvertedValues(newValues)
			}
		}

		const changedVariableEntities = this.#localVariables.updateIsInvertedValues(newValues)

		const changedFeedbackEntities = this.#feedbacks.updateIsInvertedValues(newValues)
		this.#emitFeedbackValueChangesForEntities(changedFeedbackEntities)

		this.tryTriggerLocalVariablesChanged(...changedVariableEntities)
	}

	#emitFeedbackValueChangesForEntities(changedFeedbackEntities: ControlEntityInstance[]): void {
		if (changedFeedbackEntities.length === 0) return

		// Collect affected element IDs from changed feedbacks that have style overrides
		const affectedElementIds = new Set<string>()
		for (const entity of changedFeedbackEntities) {
			// Only consider enabled feedbacks
			if (entity.disabled || !entity.styleOverrides) continue

			for (const override of entity.styleOverrides) {
				affectedElementIds.add(override.elementId)
			}
		}

		this.reportChange({
			redraw: true,
			noSave: true,
			changedElementIds: affectedElementIds.size > 0 ? affectedElementIds : undefined,
		})
	}
}

/**
 * The read-only button entity pool. Has the runtime step navigation surface ({@link ControlStepsRuntimeManager})
 * but none of the structural edit mutators - a preset reference constructs this, so it is read-only by
 * construction.
 */
export class ControlEntityListPoolButton extends ButtonEntityListPoolBase implements ControlStepsRuntimeManager {
	readonly isEditable = false
}

/**
 * The editable button entity pool: the shared {@link ButtonEntityListPoolBase} plus the structural entity-edit
 * and step/action-set-edit mutators (added by the editing mixins, which also set `isEditable = true`). Normal
 * layered buttons construct this.
 */
export class EditableControlEntityListPoolButton extends WithStepEditing(WithEntityEditing(ButtonEntityListPoolBase)) {
	entitySetVariableName(listId: SomeSocketEntityLocation, id: string, name: string): boolean {
		// An input becomes a local variable of the same name on each button placed from a custom preset
		if (this.isInputId(name)) return false

		return super.entitySetVariableName(listId, id, name)
	}
}

/**
 * A button's entity pool: read-only or editable. Buttons hold this union so the button runtime can use the
 * shared step machinery while callers narrow on `isEditable` to reach the structural mutators.
 */
export type SomeButtonEntityPool = ControlEntityListPoolButton | EditableControlEntityListPoolButton

/**
 * Constructor for a button entity pool. A button control passes the read-only or editable class to its base
 * constructor, which decides (by construction) whether the control can be structurally edited. `TPool` is
 * carried through so the control's `entities` is typed as exactly the pool it constructs.
 */
export type ButtonEntityPoolConstructor<TPool extends SomeButtonEntityPool> = new (
	props: ControlEntityListPoolProps,
	sendRuntimePropsChange: () => void,
	isLayeredButton: boolean,
	getInputVariables: () => ButtonInputVariables | null
) => TPool

/** The `$(inputs:*)` variables of a button, by id, which only a custom preset has (its inputs) */
export interface ButtonInputVariables {
	readonly values: VariableValues
	/** Those of the expression inputs, worked out when they are read */
	readonly expressions: Record<string, string>
}

/** An advanced feedback's value is the style the module gave, which can only be checked to be an object */
function isFeedbackStyle(value: FeedbackValue): value is CompanionFeedbackButtonStyleResult {
	return !!value && typeof value === 'object' && !Array.isArray(value)
}
