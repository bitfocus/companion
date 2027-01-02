import isEqual from 'fast-deep-equal'
import type { JsonValue } from 'type-fest'
import { isLabelValid } from '@companion-app/shared/Label.js'
import type { ActionSetId, ControlEventsActionSetId } from '@companion-app/shared/Model/ActionModel.js'
import {
	type EntityOwner,
	type FeedbackEntityStyleOverride,
	type RawStoreResult,
	type SomeEntityModel,
	type SomeSocketEntityLocation,
} from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { UserError } from '../../Resources/UserError.js'
import type { ControlActionSetAndStepsEditor } from './ControlActionSetAndStepsManager.js'
import type { ControlEntityInstance } from './EntityInstance.js'
import type { ControlEntityListPoolBase } from './EntityListPoolBase.js'
import type { ButtonEntityListPoolBase } from './EntityListPoolButton.js'
import type { EntityInsertPosition } from './Types.js'

type Constructor<T = object> = new (...args: any[]) => T
type AbstractConstructor<T = object> = abstract new (...args: any[]) => T

/**
 * The read-only side of the entity-pool discriminated union. Same as the base pool, with the `isEditable`
 * discriminant pinned to `false` so it can be distinguished from {@link EditableEntityListPool}.
 */
export interface ReadonlyEntityPool extends ControlEntityListPoolBase {
	readonly isEditable: false
}

/**
 * The editable entity-pool surface: the read-only pool plus the structural entity-edit mutators added by
 * {@link WithEntityEditing}, with the `isEditable` discriminant pinned to `true`. Used (via
 * {@link SomeEntityPool}) to type `control.entities`; editing code narrows the union on `isEditable`.
 */
export interface EditableEntityListPool extends ControlEntityListPoolBase {
	readonly isEditable: true

	/**
	 * Add one or more entities to the end of a group of this control, as {@link entityInsert} with no position
	 */
	entityAdd(listId: SomeSocketEntityLocation, ownerId: EntityOwner | null, ...entityModels: SomeEntityModel[]): boolean

	/**
	 * Add one or more entities to this control, in order, at a position in their group
	 * @param ownerId The entity whose child group to add them to, or null for the top of the list
	 * @param position The entity of the same group to add them after or before, or null to add them at the end of the group
	 * @returns false if there are no entities to add, or the list is unknown
	 * @throws UserError if the owner or the entity to add them beside can't be found, or the group can't take them
	 */
	entityInsert(
		listId: SomeSocketEntityLocation,
		ownerId: EntityOwner | null,
		position: EntityInsertPosition,
		...entityModels: SomeEntityModel[]
	): boolean

	/** Duplicate an entity on this control */
	entityDuplicate(listId: SomeSocketEntityLocation, id: string): boolean

	/** Enable or disable an entity */
	entityEnabled(listId: SomeSocketEntityLocation, id: string, enabled: boolean): boolean

	/** Set the headline for an entity */
	entityHeadline(listId: SomeSocketEntityLocation, id: string, headline: string): boolean

	/** Learn the options for an entity, by asking the connection for the current values */
	entityLearn(listId: SomeSocketEntityLocation, id: string, signal: AbortSignal): Promise<boolean>

	/** Remove an entity from this control */
	entityRemove(listId: SomeSocketEntityLocation, id: string): boolean

	/**
	 * Move an entity within the hierarchy
	 * @param moveListId the id of the list to move the entity from
	 * @param moveEntityId the id of the entity to move
	 * @param newOwnerId the target new owner of the entity
	 * @param newListId the id of the list to move the entity to
	 * @param newIndex the target index of the entity
	 */
	entityMoveTo(
		moveListId: SomeSocketEntityLocation,
		moveEntityId: string,
		newOwnerId: EntityOwner | null,
		newListId: SomeSocketEntityLocation,
		newIndex: number
	): boolean

	/**
	 * Move an entity to a position in its list
	 * @param newOwnerId The entity whose child group to move it to, or null for the top of the list
	 * @param position The entity of that group to put it after or before, or null for the end of the group
	 * @throws UserError if any of the entities can't be found, or the group can't take it. Nothing is changed then
	 */
	entityMove(
		listId: SomeSocketEntityLocation,
		id: string,
		newOwnerId: EntityOwner | null,
		position: EntityInsertPosition
	): void

	/**
	 * Replace all the entities in a list
	 * @param listId the list to update
	 * @param entities entities to populate
	 */
	entityReplaceAll(listId: SomeSocketEntityLocation, entities: SomeEntityModel[]): boolean

	/**
	 * Update an option for an entity
	 * @param id the id of the entity
	 * @param key the key/name of the property
	 * @param value the new value
	 */
	entitySetOption(
		listId: SomeSocketEntityLocation,
		id: string,
		key: string,
		value: ExpressionOrValue<JsonValue | undefined>
	): boolean

	/**
	 * Set a new connection instance for an entity
	 * @param id the id of the entity
	 * @param connectionId the id of the new connection
	 */
	entitySetConnection(listId: SomeSocketEntityLocation, id: string, connectionId: string): boolean

	/**
	 * Set which custom action or feedback an entity which uses one uses
	 * @param id the id of the entity
	 * @param definitionId the id of the custom action or feedback to use
	 */
	entitySetCustomDefinition(listId: SomeSocketEntityLocation, id: string, definitionId: string): boolean

	/**
	 * Set whether a boolean feedback should be inverted
	 * @param id the id of the entity
	 * @param isInverted the new value
	 */
	entitySetInverted(listId: SomeSocketEntityLocation, id: string, isInverted: ExpressionOrValue<boolean>): boolean

	/** Set where this action's result will be stored (if at all) */
	entitySetRawStoreResult(listId: SomeSocketEntityLocation, id: string, target: RawStoreResult | undefined): boolean

	/** Set where an output of this action will be written (if at all) */
	entitySetRawOutputTarget(
		listId: SomeSocketEntityLocation,
		id: string,
		outputId: string,
		target: RawStoreResult | null
	): boolean

	/**
	 * Set the local variable name for an entity
	 * @param id the id of the entity
	 * @param name the new name for the variable
	 */
	entitySetVariableName(listId: SomeSocketEntityLocation, id: string, name: string): boolean

	/** Replace a feedback's style override */
	entityReplaceStyleOverride(
		listId: SomeSocketEntityLocation,
		entityId: string,
		override: FeedbackEntityStyleOverride
	): boolean

	/** Set every style override of a feedback, in order */
	entitySetStyleOverrides(
		listId: SomeSocketEntityLocation,
		entityId: string,
		overrides: FeedbackEntityStyleOverride[]
	): boolean

	/** Remove a style override from a feedback */
	entityRemoveStyleOverride(listId: SomeSocketEntityLocation, entityId: string, overrideId: string): boolean

	/**
	 * Rename or remove the property of some elements which the style overrides of the feedbacks target, after the
	 * property has been renamed or removed from those elements (eg an input of the custom element they use)
	 * @param elementIds The elements whose property it is
	 * @param fromProperty The old name of the property
	 * @param toProperty The new name of the property, or null if it was removed
	 * @returns Whether any style override was changed
	 */
	styleOverridesRenameProperty(
		elementIds: ReadonlySet<string>,
		fromProperty: string,
		toProperty: string | null
	): boolean
}

/**
 * The entity pool as seen by a control: a read-only-or-editable discriminated union. Narrow on `isEditable`
 * to reach the structural edit mutators.
 */
export type SomeEntityPool = ReadonlyEntityPool | EditableEntityListPool

/**
 * Mixin that adds the structural entity-edit mutators to a read-only {@link ControlEntityListPoolBase}.
 * These methods exist only on editable pools, so a read-only control (e.g. a preset reference) is read-only
 * by construction - it never inherits these, and there is no runtime flag to forget.
 */
export function WithEntityEditing<TBase extends AbstractConstructor<ControlEntityListPoolBase>>(
	Base: TBase
): Constructor<InstanceType<TBase> & EditableEntityListPool> {
	abstract class EntityEditingPool extends Base implements EditableEntityListPool {
		readonly isEditable = true

		entityAdd(
			listId: SomeSocketEntityLocation,
			ownerId: EntityOwner | null,
			...entityModels: SomeEntityModel[]
		): boolean {
			return this.entityInsert(listId, ownerId, null, ...entityModels)
		}

		entityInsert(
			listId: SomeSocketEntityLocation,
			ownerId: EntityOwner | null,
			position: EntityInsertPosition,
			...entityModels: SomeEntityModel[]
		): boolean {
			if (entityModels.length === 0) return false

			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			let newEntities: ControlEntityInstance[]
			if (ownerId) {
				// Not a copy held by an entity, such as of a custom action, which is rebuilt without it
				const parent = this.findEntityInList(listId, ownerId.parentId)
				if (!parent) throw new UserError('not_found', `Failed to find parent entity ${ownerId.parentId}`)

				newEntities = parent.addChildren(ownerId.childGroup, position, ...entityModels)
			} else {
				newEntities = entityList.addEntitiesAt(position, ...entityModels)
			}

			// Inform relevant module
			for (const entity of newEntities) {
				entity.subscribe()
			}

			this.tryTriggerLocalVariablesChanged(...newEntities)

			this.reportChange({
				// Ensure new feedbacks clear caches
				redraw: true, // Need to recheck status icon
				invalidateAllElements: listId === 'feedbacks',
			})

			return true
		}

		entityDuplicate(listId: SomeSocketEntityLocation, id: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.duplicateEntity(id)
			if (!entity) return false

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({
				// Ensure new feedbacks clear caches
				redraw: listId === 'feedbacks',
				changedElementIds: listId === 'feedbacks' ? entity.styleOverrideAffectedElementIds : undefined,
			})

			return true
		}

		entityEnabled(listId: SomeSocketEntityLocation, id: string, enabled: boolean): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			// Collect element IDs referenced by style overrides
			const affectedElementIds = listId === 'feedbacks' ? entity.styleOverrideAffectedElementIds : undefined

			entity.setEnabled(enabled)

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({
				redraw: true,
				changedElementIds: affectedElementIds,
			})

			return true
		}

		entityHeadline(listId: SomeSocketEntityLocation, id: string, headline: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			entity.setHeadline(headline)

			this.reportChange({
				redraw: false,
			})

			return true
		}

		async entityLearn(listId: SomeSocketEntityLocation, id: string, signal: AbortSignal): Promise<boolean> {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			const changed = await entity.learnOptions(signal)
			if (!changed || signal.aborted) return false

			// Time has passed due to the `await`
			// So the entity may not still exist, meaning we should find it again to be sure
			const entityAfter = entityList.findById(id)
			if (!entityAfter) return false

			this.tryTriggerLocalVariablesChanged(entityAfter)

			this.reportChange({
				redraw: listId === 'feedbacks',
			})

			return true
		}

		entityRemove(listId: SomeSocketEntityLocation, id: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const removedEntity = entityList.removeEntity(id)
			if (removedEntity) {
				this.reportChange({
					redraw: true, // Need to recheck status icon
					changedElementIds: listId === 'feedbacks' ? removedEntity.styleOverrideAffectedElementIds : undefined,
				})

				this.tryTriggerLocalVariablesChanged(removedEntity.localVariableName)

				return true
			} else {
				return false
			}
		}

		entityMoveTo(
			moveListId: SomeSocketEntityLocation,
			moveEntityId: string,
			newOwnerId: EntityOwner | null,
			newListId: SomeSocketEntityLocation,
			newIndex: number
		): boolean {
			if (newOwnerId && moveEntityId === newOwnerId.parentId) return false

			const oldInfo = this.getEntityList(moveListId)?.findParentAndIndex(moveEntityId)
			if (!oldInfo) return false

			let movedEntity: ControlEntityInstance | undefined

			if (
				isEqual(moveListId, newListId) &&
				oldInfo.parent.ownerId?.parentId === newOwnerId?.parentId &&
				oldInfo.parent.ownerId?.childGroup === newOwnerId?.childGroup
			) {
				movedEntity = oldInfo.parent.moveEntity(oldInfo.index, newIndex)
				if (!movedEntity) return false
			} else {
				const newEntityList = this.getEntityList(newListId)
				if (!newEntityList) return false

				const newParent = newOwnerId ? newEntityList.findById(newOwnerId.parentId) : null
				if (newOwnerId && !newParent) return false

				// Ensure the new parent is not a child of the entity being moved
				if (newOwnerId && oldInfo.item.findChildById(newOwnerId.parentId)) return false

				// Check if the new parent can hold the entity being moved
				if (newParent && !newParent.canAcceptChild(newOwnerId!.childGroup, oldInfo.item)) return false
				if (!newParent && !newEntityList.canAcceptEntity(oldInfo.item)) return false

				movedEntity = oldInfo.parent.popEntity(oldInfo.index)
				if (!movedEntity) return false

				if (newParent) {
					newParent.pushChild(movedEntity, newOwnerId!.childGroup, newIndex)
				} else {
					newEntityList.pushEntity(movedEntity, newIndex)
				}
			}

			this.reportChange({
				redraw: true,
				// If it moved at all, that could invalidate the overrides. Play it safe
				changedElementIds: movedEntity?.styleOverrideAffectedElementIds,
			})
			// Of two variables with one name, the last wins
			this.tryTriggerLocalVariablesChanged(movedEntity ?? null)

			return true
		}

		entityMove(
			listId: SomeSocketEntityLocation,
			id: string,
			newOwnerId: EntityOwner | null,
			position: EntityInsertPosition
		): void {
			const entityList = this.getEntityList(listId)
			if (!entityList) throw new UserError('not_found', 'List not found')

			const oldInfo = entityList.findParentAndIndex(id)
			if (!oldInfo) throw new UserError('not_found', `Failed to find entity ${id}`)

			let target = entityList
			if (newOwnerId) {
				if (newOwnerId.parentId === id || oldInfo.item.findChildById(newOwnerId.parentId)) {
					throw new UserError('bad_request', 'An entity can not be moved into itself')
				}
				// Not a copy held by an entity, such as of a custom action, which is rebuilt without it
				const newParent = this.findEntityInList(listId, newOwnerId.parentId)
				if (!newParent) throw new UserError('not_found', `Failed to find parent entity ${newOwnerId.parentId}`)
				target = newParent.getChildList(newOwnerId.childGroup)
			}
			if (position && ('afterId' in position ? position.afterId : position.beforeId) === id) {
				throw new UserError('bad_request', 'An entity can not be placed next to itself')
			}

			// Check everything before changing anything
			target.getInsertIndex(position)
			if (target !== oldInfo.parent && !target.canAcceptEntity(oldInfo.item)) {
				throw new UserError('bad_request', 'EntityList cannot accept this type of entity')
			}

			const index = target.getInsertIndex(position)
			if (target === oldInfo.parent) {
				// In place, as taking it out and back in would check it again, and so lose one whose definition is gone
				target.moveEntity(oldInfo.index, index > oldInfo.index ? index - 1 : index)
			} else {
				oldInfo.parent.popEntity(oldInfo.index)
				target.pushEntity(oldInfo.item, index)
			}

			this.reportChange({
				redraw: true,
				// If it moved at all, that could invalidate the overrides. Play it safe
				changedElementIds: oldInfo.item.styleOverrideAffectedElementIds,
			})
			// Of two variables with one name, the last wins
			this.tryTriggerLocalVariablesChanged(oldInfo.item)
		}

		entityReplaceAll(listId: SomeSocketEntityLocation, entities: SomeEntityModel[]): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			if (!entityList.canBeReplacedWith(entities)) {
				throw new UserError('bad_request', 'EntityList cannot accept this type of entity')
			}
			entityList.loadStorage(entities, false)
			entityList.subscribe()

			this.reportChange({
				redraw: true,
				invalidateAllElements: listId === 'feedbacks',
			})

			return true
		}

		entitySetOption(
			listId: SomeSocketEntityLocation,
			id: string,
			key: string,
			value: ExpressionOrValue<JsonValue | undefined>
		): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			entity.setOption(key, value)

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({ redraw: false })

			return true
		}

		entitySetConnection(listId: SomeSocketEntityLocation, id: string, connectionId: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			if (!entity.setConnectionId(connectionId)) return false

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({
				redraw: true,
				// No need to invalidate caches, feedback values havent changed
			})

			return true
		}

		entitySetCustomDefinition(listId: SomeSocketEntityLocation, id: string, definitionId: string): boolean {
			const entity = this.getEntityList(listId)?.findById(id)
			if (!entity) return false

			if (!entity.setCustomDefinitionId(definitionId)) return false

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({ redraw: true })

			return true
		}

		entitySetInverted(listId: SomeSocketEntityLocation, id: string, isInverted: ExpressionOrValue<boolean>): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			entity.setInverted(isInverted)

			this.tryTriggerLocalVariablesChanged(entity)

			this.reportChange({
				redraw: true,
				changedElementIds: listId === 'feedbacks' ? entity.styleOverrideAffectedElementIds : undefined,
			})

			return true
		}

		entitySetRawStoreResult(listId: SomeSocketEntityLocation, id: string, target: RawStoreResult | undefined): boolean {
			const entity = this.getEntityList(listId)?.findById(id)
			if (!entity) return false

			entity.setRawStoreResult(target)

			this.reportChange({ redraw: false })

			return true
		}

		entitySetRawOutputTarget(
			listId: SomeSocketEntityLocation,
			id: string,
			outputId: string,
			target: RawStoreResult | null
		): boolean {
			const entity = this.getEntityList(listId)?.findById(id)
			if (!entity) return false

			if (!entity.setRawOutputTarget(outputId, target)) return false

			this.reportChange({ redraw: false })

			return true
		}

		entitySetVariableName(listId: SomeSocketEntityLocation, id: string, name: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(id)
			if (!entity) return false

			// Make sure the new name is valid
			if (name !== '' && !isLabelValid(name)) {
				// throw new Error(`Invalid local variable name "${name}"`)
				return false
			}

			const oldLocalVariableName = entity.localVariableName

			entity.setVariableName(name)

			this.tryTriggerLocalVariablesChanged(entity, oldLocalVariableName)

			this.reportChange({ redraw: false })

			return true
		}

		entityReplaceStyleOverride(
			listId: SomeSocketEntityLocation,
			entityId: string,
			override: FeedbackEntityStyleOverride
		): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(entityId)
			if (!entity) return false

			const previous = entity.styleOverrides?.find((existing) => existing.overrideId === override.overrideId)
			const result = entity.replaceStyleOverride(override)
			if (result) {
				// Invalidate the elements it was and is on, if the feedback is enabled
				const elementIds = new Set([result.elementId])
				if (previous) elementIds.add(previous.elementId)
				this.reportChange({
					redraw: !entity.disabled,
					changedElementIds: !entity.disabled ? elementIds : undefined,
				})

				return true
			}

			return false
		}

		entitySetStyleOverrides(
			listId: SomeSocketEntityLocation,
			entityId: string,
			overrides: FeedbackEntityStyleOverride[]
		): boolean {
			const entity = this.getEntityList(listId)?.findById(entityId)
			if (!entity) return false

			const previous = entity.setStyleOverrides(overrides)
			if (!previous) return false

			// Invalidate the elements they were and are on, if the feedback is enabled
			const elementIds = new Set([...previous, ...overrides].map((override) => override.elementId))
			this.reportChange({
				redraw: !entity.disabled,
				changedElementIds: !entity.disabled ? elementIds : undefined,
			})

			return true
		}

		entityRemoveStyleOverride(listId: SomeSocketEntityLocation, entityId: string, overrideId: string): boolean {
			const entityList = this.getEntityList(listId)
			if (!entityList) return false

			const entity = entityList.findById(entityId)
			if (!entity) return false

			const removed = entity.removeStyleOverride(overrideId)
			if (removed) {
				// Invalidate the specific element if the feedback is enabled
				this.reportChange({
					redraw: !entity.disabled,
					changedElementIds: !entity.disabled ? new Set([removed.elementId]) : undefined,
				})

				return true
			}

			return false
		}

		styleOverridesRenameProperty(
			elementIds: ReadonlySet<string>,
			fromProperty: string,
			toProperty: string | null
		): boolean {
			const changedElementIds = new Set<string>()
			for (const entity of this.getAllEntities()) {
				for (const override of [...(entity.styleOverrides ?? [])]) {
					if (override.elementProperty !== fromProperty || !elementIds.has(override.elementId)) continue

					if (toProperty === null) {
						entity.removeStyleOverride(override.overrideId)
					} else {
						entity.replaceStyleOverride({ ...override, elementProperty: toProperty })
					}
					changedElementIds.add(override.elementId)
				}
			}

			if (changedElementIds.size === 0) return false

			this.reportChange({ redraw: true, changedElementIds })
			return true
		}
	}

	return EntityEditingPool as unknown as Constructor<InstanceType<TBase> & EditableEntityListPool>
}

/**
 * Mixin that adds the structural step/action-set edit mutators to the shared {@link ButtonEntityListPoolBase}.
 * Applied on top of {@link WithEntityEditing} (which provides the `isEditable: true` discriminant), so the
 * resulting class is a {@link ControlActionSetAndStepsEditor}.
 */
export function WithStepEditing<TBase extends AbstractConstructor<ButtonEntityListPoolBase>>(
	Base: TBase
): Constructor<InstanceType<TBase> & ControlActionSetAndStepsEditor> {
	abstract class StepEditingPool extends Base {
		actionSetAdd(stepId: string, duration: number | null): boolean {
			const step = this.steps.get(stepId)
			if (!step) return false

			if (duration !== null) {
				if (step.sets.has(duration)) return false

				step.sets.set(duration, this.createActionSet(duration, null, false))
				this.reportChange({ redraw: true })
				return true
			}

			const existingKeys = step.sets
				.keys()
				.map((k) => Number(k))
				.filter((k) => !isNaN(k))
				.toArray()
			if (existingKeys.length === 0) {
				// add the default '1000' set
				step.sets.set(1000, this.createActionSet(1000, null, false))

				this.reportChange({ redraw: true })

				return true
			} else {
				// add one after the last
				const max = Math.max(...existingKeys)
				const newIndex = Math.floor(max / 1000) * 1000 + 1000

				step.sets.set(newIndex, this.createActionSet(newIndex, null, false))

				this.reportChange({ redraw: false })

				return true
			}
		}

		actionSetRemove(stepId: string, setId: ActionSetId): boolean {
			const step = this.steps.get(stepId)
			if (!step) return false

			// Ensure is a valid number
			const setIdNumber = Number(setId)
			if (isNaN(setIdNumber)) return false

			const setToRemove = step.sets.get(setIdNumber)
			if (!setToRemove) return false

			// Inform modules of the change
			setToRemove.list.cleanup()

			// Assume it exists
			step.sets.delete(setIdNumber)

			// Save the change, and perform a draw
			this.reportChange({ redraw: true })

			return true
		}

		actionSetRename(stepId: string, oldSetId: ActionSetId, newSetId: ActionSetId): boolean {
			const step = this.steps.get(stepId)
			if (!step) return false

			const newSetIdNumber = Number(newSetId)
			const oldSetIdNumber = Number(oldSetId)

			// Only valid when both are numbers
			if (isNaN(newSetIdNumber) || isNaN(oldSetIdNumber)) return false

			// Ensure old set exists
			const oldSet = step.sets.get(oldSetIdNumber)
			if (!oldSet) return false

			// Ensure new set doesnt already exist
			if (step.sets.has(newSetIdNumber)) return false

			// Rename the set
			step.sets.set(newSetIdNumber, oldSet)
			step.sets.delete(oldSetIdNumber)

			this.reportChange({ redraw: false })

			return true
		}

		actionSetControlEvents(stepId: string, setId: ControlEventsActionSetId, enabled: boolean): boolean {
			const properties = this.steps.get(stepId)?.sets.get(setId)?.properties
			if (!properties || !('controlEvents' in properties)) return false

			if (properties.controlEvents === enabled) return true
			properties.controlEvents = enabled

			this.reportChange({ redraw: false })

			return true
		}

		actionSetRunWhileHeld(stepId: string, setId: ActionSetId, runWhileHeld: boolean): boolean {
			const step = this.steps.get(stepId)
			if (!step) return false

			// Ensure it is a number
			const setIdNumber = Number(setId)

			// Only valid when step is a number
			if (isNaN(setIdNumber)) return false

			// Ensure set exists
			const properties = step.sets.get(setIdNumber)?.properties
			if (properties?.type !== 'duration') return false

			properties.runWhileHeld = runWhileHeld

			this.reportChange({ redraw: false })

			return true
		}

		/**
		 * Add a step to this control
		 * @returns Id of new step
		 */
		stepAdd(): string {
			const existingKeys = this.getStepIds()
				.map((k) => Number(k))
				.filter((k) => !isNaN(k))

			const stepId = existingKeys.length === 0 ? '0' : `${Math.max(...existingKeys) + 1}`

			this.steps.set(stepId, this.getNewStepValue(null, null, false))

			// Ensure current step is valid
			this.stepCheckExpression(true)

			this.reportChange({ redraw: true })

			return stepId
		}

		/**
		 * Duplicate a step on this control
		 * @param stepId the id of the step to duplicate
		 */
		stepDuplicate(stepId: string): boolean {
			const existingKeys = this.getStepIds()
				.map((k) => Number(k))
				.filter((k) => !isNaN(k))

			const stepToCopy = this.steps.get(stepId)
			if (!stepToCopy) return false

			const newStep = this.getNewStepValue(
				structuredClone(this.stepAsActionSetsModel(stepToCopy)),
				structuredClone(stepToCopy.options),
				true
			)

			// add one after the last
			const max = Math.max(...existingKeys)

			const newStepId = `${max + 1}`
			this.steps.set(newStepId, newStep)

			// Inform relevant modules of the copied actions
			for (const set of newStep.sets.values()) {
				set.list.subscribe()
			}

			// Ensure current step is valid
			this.stepCheckExpression(false)

			// Ensure the ui knows which step is current
			this.sendRuntimePropsChange()

			// Save the change, and perform a draw
			this.reportChange({ redraw: true })

			return true
		}

		/**
		 * Remove an action-set from this control
		 * @param stepId the id of the action-set
		 */
		stepRemove(stepId: string): boolean {
			const oldKeys = this.getStepIds()

			// Ensure there is at least one step
			if (oldKeys.length === 1) return false

			const step = this.steps.get(stepId)
			if (!step) return false

			for (const set of step.sets.values()) {
				set.list.cleanup()
			}
			this.steps.delete(stepId)

			// Update the current step
			if (this.currentStep.type === 'id') {
				if (this.currentStep.id === stepId) {
					const oldIndex = oldKeys.indexOf(stepId)
					const newIndex = oldIndex + 1 >= oldKeys.length ? 0 : oldIndex + 1
					this.currentStep.id = oldKeys[newIndex]

					this.sendRuntimePropsChange()
				}
			} else {
				// Ensure current step is valid
				this.stepCheckExpression(true)
			}

			// Save the change, and perform a draw
			this.reportChange({ redraw: true })

			return true
		}

		/**
		 * Swap two action-sets
		 * @param stepId1 One of the action-sets
		 * @param stepId2 The other action-set
		 */
		stepSwap(stepId1: string, stepId2: string): boolean {
			const step1 = this.steps.get(stepId1)
			const step2 = this.steps.get(stepId2)

			if (!step1 || !step2) return false

			this.steps.set(stepId1, step2)
			this.steps.set(stepId2, step1)

			// Ensure current step is valid
			this.stepCheckExpression(true)

			this.reportChange({ redraw: false })

			return true
		}

		/**
		 * Rename step
		 * @param stepId the id of the action-set
		 * @param newName the new name of the step
		 */
		stepRename(stepId: string, newName: string): boolean {
			const step = this.steps.get(stepId)
			if (!step) return false

			step.options.name = newName

			this.reportChange({ redraw: false })

			return true
		}
	}

	return StepEditingPool as unknown as Constructor<InstanceType<TBase> & ControlActionSetAndStepsEditor>
}
