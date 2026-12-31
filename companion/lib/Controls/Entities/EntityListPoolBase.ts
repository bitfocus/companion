import debounceFn from 'debounce-fn'
import type { JsonValue } from 'type-fest'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import {
	EntityModelType,
	type FeedbackEntityStyleOverride,
	type ResolvedFeedbackStyleOverride,
	type SomeReplaceableEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import { stringifyVariableValue, type VariableValues } from '@companion-app/shared/Model/Variables.js'
import type { InstanceProcessManager } from '../../Instance/ProcessManager.js'
import type { InternalController } from '../../Internal/Controller.js'
import LogController, { type Logger } from '../../Log/Controller.js'
import type { IPageStore } from '../../Page/Store.js'
import { GetLegacyStyleProperty, ParseLegacyStyle } from '../../Resources/ConvertLegacyStyleToElements.js'
import type { VariableDependencyRegistry } from '../../Variables/DependencyRegistry.js'
import { NO_CONNECTION_LABELS, type VariablesValues } from '../../Variables/Values.js'
import type {
	ExpressionParserOptions,
	VariablesAndExpressionParser,
} from '../../Variables/VariablesAndExpressionParser.js'
import type { CustomActionInstancesForEntity } from '../CustomActions/CustomActionInstanceManager.js'
import type { CustomFeedbackInstancesForEntity } from '../CustomFeedbacks/CustomFeedbackInstanceManager.js'
import type { RenderClock } from '../RenderClock.js'
import { isInternalUserValueFeedback, type ControlEntityInstance } from './EntityInstance.js'
import { ControlEntityList, type ControlEntityListDefinition } from './EntityList.js'
import { EntityPoolSpecialExpressionManager } from './EntitySpecialExpressionManager.js'
import type { NewSpecialExpressionValue } from './SpecialExpressions.js'
import type { EntityScope, InstanceDefinitionsForEntity, NewFeedbackValue } from './Types.js'

export interface ControlEntityListChangeProps {
	/** If true, do not save changes to the database/disk */
	noSave?: boolean
	/** If true, the control should be redrawn */
	redraw: boolean
	/** The id of drawing elements that are affected */
	changedElementIds?: ReadonlySet<string>
	/** If true, invalidate all drawing elements */
	invalidateAllElements?: boolean
}
export interface ControlEntityListPoolProps {
	instanceDefinitions: InstanceDefinitionsForEntity
	internalModule: InternalController
	processManager: InstanceProcessManager
	variableValues: VariablesValues
	pageStore: IPageStore
	controlId: SomeControlId
	reportChange: (options: ControlEntityListChangeProps) => void
	renderClock: RenderClock
	variableDependencies: VariableDependencyRegistry
	/** Resolve a page's local-variable entities, for `$(page:x)` injection (only used by button pools). */
	getPageVariableEntities: (pageNumber: number) => ControlEntityInstance[] | null
	/** Builds the copy of a custom action held by an action which calls it */
	customActionInstances: CustomActionInstancesForEntity
	/** Builds the copy of a custom feedback held by a feedback which uses it */
	customFeedbackInstances: CustomFeedbackInstancesForEntity
}

/**
 * The read-only entity pool. It owns the entity lists and all runtime/read behaviour (loading, feedback
 * evaluation, variable propagation, serialization). It deliberately has NO user-facing structural edit
 * mutators (entityAdd/Remove/etc) - those are added by the entity-editing mixin (see
 * {@link ../EntityListPoolEditingMixin.js WithEntityEditing}) and so exist only on editable pools. A
 * read-only control (e.g. a preset reference) is therefore read-only by construction, with no runtime flag
 * to check and no guard to forget.
 *
 * `entityReplaceForUpgrade` is intentionally here (not in the mixin): it is an upgrade/runtime path used when a
 * connection upgrades its entities, and must work on every control regardless of editability.
 */
export abstract class ControlEntityListPoolBase {
	/**
	 * Discriminant for the read-only vs editable pool union. `false` on the read-only base (this class and the
	 * read-only concrete pools); the editing mixin ({@link ../EntityListPoolEditingMixin.js WithEntityEditing})
	 * sets it `true`. Code narrows on this (`if (pool.isEditable)`) to reach the structural edit mutators -
	 * there is no per-control capability flag, the editability lives on the pool itself.
	 */
	abstract readonly isEditable: boolean

	/**
	 * The logger
	 */
	protected readonly logger: Logger

	readonly #instanceDefinitions: InstanceDefinitionsForEntity
	readonly #internalModule: InternalController
	readonly #processManager: InstanceProcessManager
	protected readonly variableValues: VariablesValues
	readonly #isLayeredDrawing: boolean
	readonly #scope: EntityScope

	protected readonly controlId: SomeControlId

	/**
	 * Report changes to the database and disk
	 */
	protected readonly reportChange: (options: ControlEntityListChangeProps) => void

	// Public (not protected) so the editing mixins can extend this base via a generic constructor constraint.
	// The class is abstract, so it still cannot be instantiated directly.
	/**
	 * @param props The dependencies of the pool
	 * @param isLayeredDrawing Whether the control is a layered button
	 * @param customActionChain The custom actions the entities run inside, which is only the custom action itself for
	 *   the pool of a custom action
	 */
	constructor(props: ControlEntityListPoolProps, isLayeredDrawing: boolean, customActionChain: ReadonlyArray<string>) {
		this.logger = LogController.createLogger(`Controls/Fragments/EntityPool/${props.controlId}`)

		this.controlId = props.controlId
		this.reportChange = props.reportChange

		this.#instanceDefinitions = props.instanceDefinitions
		this.#internalModule = props.internalModule
		this.#processManager = props.processManager
		this.variableValues = props.variableValues
		this.#isLayeredDrawing = isLayeredDrawing

		const specialExpressionManager = new EntityPoolSpecialExpressionManager(
			props.controlId,
			this.createVariablesAndExpressionParser.bind(this),
			{
				isInverted: this.updateIsInvertedValues.bind(this),
				storeResult: this.updateStoreResultValues.bind(this),
			},
			props.renderClock,
			props.variableDependencies
		)
		this.#scope = {
			isTransient: false,
			specialExpressionManager,
			customActionChain,
			customActionInstances: props.customActionInstances,
			customFeedbackInstances: props.customFeedbackInstances,
			// The pool reports the changes of its own local variables, in tryTriggerLocalVariablesChanged
			localVariablesChanged: () => undefined,
			createVariablesAndExpressionParser: this.createVariablesAndExpressionParser.bind(this),
		}
	}

	protected createEntityList(listDefinition: ControlEntityListDefinition): ControlEntityList {
		return new ControlEntityList(
			this.#instanceDefinitions,
			this.#internalModule,
			this.#processManager,
			this.#scope,
			this.controlId,
			null,
			listDefinition
		)
	}

	protected tryTriggerLocalVariablesChanged(...entitiesOrNames: (ControlEntityInstance | string | null)[]): void {
		if (entitiesOrNames.length === 0) return

		const changedVariableNames = new Set<string>()
		for (const entityOrName of entitiesOrNames) {
			if (!entityOrName) continue

			const variableName = typeof entityOrName === 'string' ? entityOrName : entityOrName.localVariableName
			if (variableName) changedVariableNames.add(variableName)
		}

		if (changedVariableNames.size === 0) return

		for (const name of changedVariableNames) {
			this.#pendingChangedVariables.add(name)
		}

		/*
		 * The debounce ensures that rapid bursts of local variable updates (including circular
		 * computed-variable chains) are rate-limited before notifying the rest of the app.
		 *
		 * Additionally, we synchronously call internalModule.onVariablesChanged for this control so that
		 * condition feedbacks inside logic_while / logic_if have their cached values updated immediately,
		 * without needing a wait action. This also keeps computed (expression-backed) local variable
		 * feedbacks fresh, which the conditions read via their parser when they are re-evaluated live at
		 * execution time.
		 *
		 * If a computed local variable's cached value changes as a side effect of the sync update (detected by
		 * updateFeedbackValues calling tryTriggerLocalVariablesChanged again), that nested call queues to the
		 * debounce and is collected for another sync pass, rather than recursing. Each pass settles one more
		 * level of a chain of computed local variables. A chain can be no longer than the number of local
		 * variables, so anything still changing after that many passes is a cycle, which is left to the debounce.
		 */
		this.#debouncedLocalVariablesChanged()

		if (this.#syncNestedChangedVariables) {
			for (const name of changedVariableNames) {
				this.#syncNestedChangedVariables.add(name)
			}
			return
		}

		const maxPasses = Math.max(1, this.getLocalVariableEntities().length)
		let passChangedVariables = changedVariableNames
		try {
			for (let pass = 0; pass < maxPasses && passChangedVariables.size > 0; pass++) {
				const nestedChangedVariables = new Set<string>()
				this.#syncNestedChangedVariables = nestedChangedVariables
				this.#internalModule.onVariablesChanged(passChangedVariables, new Set([this.controlId]))
				passChangedVariables = nestedChangedVariables
			}
		} finally {
			this.#syncNestedChangedVariables = null
		}
	}

	#pendingChangedVariables = new Set<string>()
	/** Collects the local variables changed by a sync update while one is running, for the next pass */
	#syncNestedChangedVariables: Set<string> | null = null
	#debouncedLocalVariablesChanged = debounceFn(
		() => {
			const allChangedVariables = this.#pendingChangedVariables
			this.#pendingChangedVariables = new Set()

			this.variableValues.emit('variablesChanged', allChangedVariables, NO_CONNECTION_LABELS, this.controlId)
		},
		{
			wait: 5,
			maxWait: 10,
		}
	)

	/**
	 * Remove any tracked state for a connection
	 */
	clearConnectionState(connectionId: string): void {
		const localVariablesList = this.getLocalVariablesList()

		let changed = false
		let changedVariableEntities: ControlEntityInstance[] = []
		for (const list of this.getAllEntityLists()) {
			const changedEntities = list.clearCachedValueForConnectionId(connectionId)
			if (changedEntities.length === 0) continue

			changed = true
			if (list === localVariablesList) changedVariableEntities = changedEntities
		}
		if (!changed) return

		this.reportChange({
			redraw: true,
			noSave: true,
			// Cleared values drop any style overrides they were applying
			invalidateAllElements: true,
		})

		this.tryTriggerLocalVariablesChanged(...changedVariableEntities)
	}

	/** Build a parser for this control's variables. The injected `this:*` context is control-type specific, so each pool provides its own. */
	abstract createVariablesAndExpressionParser(
		overrideVariableValues: VariableValues | null,
		options?: ExpressionParserOptions
	): VariablesAndExpressionParser

	/**
	 * Prepare this control for deletion
	 * @access public
	 */
	destroy(): void {
		this.#scope.specialExpressionManager.destroy()

		for (const list of this.getAllEntityLists()) {
			list.cleanup()
		}
	}

	protected abstract getEntityList(listId: SomeSocketEntityLocation): ControlEntityList | undefined
	protected abstract getAllEntityLists(): ControlEntityList[]
	protected abstract getLocalVariablesList(): ControlEntityList

	abstract getLocalVariableEntities(): ControlEntityInstance[]

	/**
	 * Get all the style overrides for the layered drawing elements
	 * @returns A map of elementId -> elementProperty -> resolved override
	 */
	abstract getFeedbackStyleOverrides(
		defaultNoTopBar: boolean | undefined
	): ReadonlyMap<string, ReadonlyMap<string, ResolvedFeedbackStyleOverride>>

	getLocalVariableValues(): VariableValues {
		const entities = this.getLocalVariableEntities()

		const values: VariableValues = {}

		for (const entity of entities) {
			const variableName = entity.localVariableName
			if (variableName) {
				// Strip off the prefix, as the ui doesn't expect that
				values[variableName.slice('local:'.length)] = entity.getResolvedFeedbackValue(null)
			}
		}

		return values
	}

	/**
	 * Find an entity by its id
	 * This will search all entity lists and through all child
	 * @param id the id of the entity to find
	 * @returns The entity instance if found, or undefined
	 */
	findEntityById(id: string): ControlEntityInstance | undefined {
		for (const list of this.getAllEntityLists()) {
			const entity = list.findById(id)
			if (entity) return entity
		}
		return undefined
	}

	/**
	 * Find an entity in one list, including inside the other entities of the list. The copies held by an entity, such
	 * as of a custom action, are not part of the list, so are not found
	 * @returns The entity instance if found, or undefined
	 */
	findEntityInList(listId: SomeSocketEntityLocation, id: string): ControlEntityInstance | undefined {
		const entity = this.getEntityList(listId)?.findById(id)
		return entity && !entity.isTransient ? entity : undefined
	}

	/**
	 * Recursively get all the entities
	 */
	getAllEntities(): ControlEntityInstance[] {
		return this.getAllEntityLists().flatMap((entityList) => entityList.getAllEntities())
	}

	/**
	 * Recursively get all the entities, including those in transient child groups which are never persisted.
	 * This is for things which run the entities, such as subscribing them to a connection.
	 */
	getAllEntitiesWithTransient(): ControlEntityInstance[] {
		return this.getAllEntityLists().flatMap((entityList) => entityList.getAllEntitiesWithTransient())
	}

	/** Whether this pool has a list of entities */
	hasEntityList(listId: SomeSocketEntityLocation): boolean {
		return !!this.getEntityList(listId)
	}

	/**
	 *
	 * @param listId
	 * @returns
	 */
	getAllEntitiesInList(listId: SomeSocketEntityLocation, recursive = false): ControlEntityInstance[] {
		const list = this.getEntityList(listId)
		if (!list) return []

		if (recursive) return list.getAllEntities()
		return list.getDirectEntities()
	}

	/**
	 * Re-trigger 'subscribe' for all entities
	 * This should be used when something has changed which will require all entities to be re-run
	 * @param onlyType If set, only re-subscribe entities of this type
	 * @param onlyConnectionId If set, only re-subscribe entities for this connection
	 */
	resubscribeEntities(onlyType?: EntityModelType, onlyConnectionId?: string): void {
		for (const list of this.getAllEntityLists()) {
			list.subscribe(onlyType, onlyConnectionId)
		}
	}

	/**
	 * Replace an entity's stored props with a module-upgraded version.
	 *
	 * This is SOLELY the connection/module upgrade path (see {@link ../../Instance/Connection/EntityManagerBase.js}
	 * and the legacy child handler) - it is invoked when a connection upgrades the definition of one of its
	 * entities, never as a result of a user edit. That is why it lives on the read-only base (it must work on
	 * every control, including read-only ones like a preset reference) and is not part of the editable mutator
	 * surface. Do not call it for user-facing edits.
	 */
	entityReplaceForUpgrade(
		newProps: SomeReplaceableEntityModel,
		skipNotifyModule = false
	): ControlEntityInstance | undefined {
		for (const entityList of this.getAllEntityLists()) {
			const entity = entityList.findById(newProps.id)
			if (!entity) continue

			// Ignore if the types do not match
			if (entity.type !== newProps.type) return undefined

			// A copy is rebuilt from what it copies once that is upgraded, so an upgrade of it is dropped
			if (entity.isTransient) return undefined

			const oldElementIds = entity.styleOverrideAffectedElementIds

			// If this is a layered drawing, translate the style into the overrides format
			const existingStyleOverrides = entity.styleOverrides
			if (
				this.#isLayeredDrawing &&
				newProps.type === EntityModelType.Feedback &&
				newProps.style &&
				existingStyleOverrides
			) {
				const newOverrides: FeedbackEntityStyleOverride[] = []

				const parsedStyle = ParseLegacyStyle(newProps.style, undefined)

				// Translate the old advanced feedback property lookup into the newly produced value
				for (const override of existingStyleOverrides) {
					if (override.override.isExpression) {
						// Preserve any expression values, we don't want to replace the users hard work by accident
						newOverrides.push(override)
					} else {
						const newValue = GetLegacyStyleProperty(
							parsedStyle,
							newProps.style,
							stringifyVariableValue(override.override.value) ?? '',
							override.elementProperty
						)

						// Only preserve ones which exist in the new style, otherwise they should be discarded as they wont have a real value to use
						if (newValue) {
							newOverrides.push({
								...override,
								override: newValue,
							})
						}
					}
				}

				newProps = { ...newProps, styleOverrides: newOverrides, style: undefined }
			}

			entity.replaceProps(newProps, skipNotifyModule)

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({
				redraw: true,
				changedElementIds: entity.styleOverrideAffectedElementIds?.union(oldElementIds || new Set<string>()),
			})

			return entity
		}

		return undefined
	}

	/**
	 * Set the value of a user local-variable entity.
	 *
	 * This is runtime state, not configuration - a `local_variable_set_value` action, or an action storing its
	 * result into a local variable, must work on every control that can run actions. It therefore lives on the
	 * read-only base rather than the entity-editing mixin, so a read-only control (e.g. a preset reference) can
	 * still drive its own local variables.
	 * @param listId the list holding the entity
	 * @param id the id of the entity
	 * @param value the new value for the variable
	 */
	entitySetVariableValue(listId: SomeSocketEntityLocation, id: string, value: JsonValue | undefined): boolean {
		const entityList = this.getEntityList(listId)
		if (!entityList) return false

		const entity = entityList.findById(id)
		if (!entity) return false

		if (!isInternalUserValueFeedback(entity)) return false

		const needsPersistence = entity.setUserValue(value)

		// Persist value if needed
		if (needsPersistence) {
			this.reportChange({ redraw: false })
		}

		this.tryTriggerLocalVariablesChanged(entity)

		return true
	}

	/**
	 * Remove any entities referencing a specified connectionId
	 */
	forgetConnection(connectionId: string): void {
		let changed = false
		for (const list of this.getAllEntityLists()) {
			if (list.forgetForConnection(connectionId)) changed = true
		}

		if (changed) {
			this.reportChange({
				redraw: true,
				invalidateAllElements: true,
			})
		}
	}

	/**
	 * Prune all entities referencing unknown connections
	 * Doesn't do any cleanup, as it is assumed that the connection has not been running
	 */
	verifyConnectionIds(knownConnectionIds: ReadonlySet<string>): void {
		let changed = false

		for (const list of this.getAllEntityLists()) {
			if (list.verifyConnectionIds(knownConnectionIds)) changed = true
		}

		if (changed) {
			this.reportChange({
				redraw: true,
				invalidateAllElements: true,
			})
		}
	}

	/**
	 * Update the feedbacks on the control with new values
	 * @param connectionId The instance the feedbacks are for
	 * @param newValues The new feedback values
	 */
	abstract updateFeedbackValues(connectionId: string, newValues: ReadonlyMap<string, NewFeedbackValue>): void

	/**
	 * Update the isInverted values on the control with new calculated isInverted values
	 * @param newValues The new isInverted values
	 */
	protected abstract updateIsInvertedValues(
		newValues: ReadonlyMap<string, NewSpecialExpressionValue<'isInverted'>>
	): void

	/**
	 * Update the storeResult values on the control with new calculated
	 * storeResult values
	 * @param newValues The new storeResult values
	 */
	protected abstract updateStoreResultValues(
		newValues: ReadonlyMap<string, NewSpecialExpressionValue<'storeResult'>>
	): void

	/**
	 * The entities which are enabled, and those inside them which are. A disabled entity, and everything inside it, is
	 * left out
	 * @param includeTransient Whether to include the entities of transient child groups, such as the copy of a custom
	 * action held by an action which calls it
	 */
	getAllEnabledEntities(includeTransient: boolean): ControlEntityInstance[] {
		return this.getAllEntityLists().flatMap((list) => list.getAllEnabledEntities(includeTransient))
	}

	/**
	 * Get all the connectionIds for entities which are active, including those used by the custom actions they call
	 */
	getAllEnabledConnectionIds(): Set<string> {
		return new Set(this.getAllEnabledEntities(true).map((entity) => entity.connectionId))
	}
}
