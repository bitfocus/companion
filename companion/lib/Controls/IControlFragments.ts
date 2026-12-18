import type { JsonValue } from 'type-fest'
import type z from 'zod'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { SomeButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type { SomeControlRuntimeProps } from '@companion-app/shared/Model/Controls.js'
import type { EventInstance } from '@companion-app/shared/Model/EventModel.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import type {
	ButtonGraphicsElementUsage,
	ButtonStyleProperties,
	CompositeElementOptionKey,
} from '@companion-app/shared/Model/StyleModel.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import type { ResolvedCompositeElementOptions } from '../Graphics/ConvertGraphicsElements.js'
import type { BuildingBlockInputs } from './BuildingBlocks/BuildingBlockInputs.js'
import type { ControlBase, SomeControlJson } from './ControlBase.js'
import type { ElementTreeEditor } from './ControlTypes/Button/ElementTreeEditor.js'
import type { SomeStepManager } from './Entities/ControlActionSetAndStepsManager.js'
import type { SomeEntityPool } from './Entities/EntityListPoolEditingMixin.js'

export type SomeControl = ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> &
	(ControlWithLayeredStyle | ControlWithoutLayeredStyle) &
	(ControlWithEntities | ControlWithoutEntities) &
	(ControlWithActions | ControlWithoutActions) &
	(ControlWithEvents | ControlWithoutEvents) &
	(ControlWithActionSets | ControlWithoutActionSets) &
	(ControlWithOptions<Record<string, JsonValue | undefined>> | ControlWithoutOptions) &
	(ControlWithPushed | ControlWithoutPushed) &
	(ControlWithConvert | ControlWithoutConvert) &
	(ControlWithBuildingBlockInputs | ControlWithoutBuildingBlockInputs)

export interface ControlWithoutLayeredStyle extends ControlBase<
	SomeControlId,
	SomeControlJson,
	SomeControlRuntimeProps
> {
	readonly supportsLayeredStyle: false
}

export interface ControlWithLayeredStyle extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsLayeredStyle: true

	/**
	 * The editor of the tree of elements, or null if they can't be edited (eg those of a preset, which are drawn from
	 * its definition)
	 */
	readonly elementTree: ElementTreeEditor | null

	/**
	 * Update the style from legacy properties
	 * Future: Once the old button style is removed, this should be reworked to utilise the new style system better
	 * @param diff The properties to update
	 * @returns true if any changes were made
	 */
	layeredStyleUpdateFromLegacyProperties(diff: Partial<ButtonStyleProperties>): boolean

	/**
	 * Get every element of the layered style, as a tree
	 */
	layeredStyleGetElements(): readonly SomeButtonGraphicsElement[]

	/**
	 * Get the selected element IDs for each usage in the layered style
	 */
	layeredStyleSelectedElementIds(): { [usage in ButtonGraphicsElementUsage]: string | undefined }

	/**
	 * Rename or remove the value of an option of every use of a composite element in the layered style, and the style
	 * overrides which target it, after the option has been renamed or removed from the composite element
	 * @param connectionId The connection of the composite element
	 * @param elementId The id of the composite element
	 * @param fromKey The old key of the option
	 * @param toKey The new key of the option, or null if it was removed
	 * @returns true if any changes were made
	 */
	layeredStyleRenameCompositeOption(
		connectionId: string,
		elementId: string,
		fromKey: CompositeElementOptionKey,
		toKey: CompositeElementOptionKey | null
	): boolean

	/**
	 * The only variables the elements can see, when they are drawn in isolation like those of a composite element (eg
	 * the default values of the inputs of a custom element), or null if they see all the variables of the control
	 */
	layeredStyleIsolatedVariableValues(): ResolvedCompositeElementOptions | null
}

export interface ControlWithEntities extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsEntities: true

	/**
	 * The entity pool, as a read-only-or-editable discriminated union. The structural edit mutators live only
	 * on the editable side; editing code narrows on `entities.isEditable` to reach them. A read-only control
	 * (e.g. a preset reference) constructs a read-only pool, so the mutators are genuinely absent - read-only
	 * by construction, with the discriminant living on the pool rather than a per-control capability flag.
	 */
	readonly entities: SomeEntityPool
}

export interface ControlWithoutEntities extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsEntities: false
}

export interface ControlWithActions extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsActions: true

	/**
	 * Abort a single action run for a control
	 * @param markReleased Mark button as released
	 */
	abortDelayedActionsSingle(markReleased: boolean, onlySignal: AbortSignal): void
}

export interface ControlWithoutActions extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsActions: false
}

export interface ControlWithEvents extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsEvents: true

	/**
	 * Add an event to this control
	 */
	eventAdd(_eventItem: EventInstance): boolean

	/**
	 * Duplicate an event on this control
	 */
	eventDuplicate(id: string): boolean

	/**
	 * Enable or disable an event
	 */
	eventEnabled(id: string, enabled: boolean): boolean

	/**
	 * Set event headline
	 */
	eventHeadline(id: string, headline: string): boolean

	/**
	 * Remove an event from this control
	 */
	eventRemove(id: string): boolean

	/**
	 * Reorder an event in the list
	 * @param oldIndex the index of the event to move
	 * @param newIndex the target index of the event
	 */
	eventReorder(oldIndex: number, newIndex: number): boolean

	/**
	 * Update an option for an event
	 * @param id the id of the event
	 * @param key the key/name of the property
	 * @param value the new value
	 */
	eventSetOptions(id: string, key: string, value: JsonValue | undefined): boolean
}

export interface ControlWithoutEvents extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsEvents: false
}

export interface ControlWithActionSets extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsActionSets: true

	/**
	 * The step/action-set surface, as a runtime-only-or-editable discriminated union. The structural edit
	 * mutators live only on the editable side; editing code narrows on `actionSets.isEditable` to reach them,
	 * while runtime navigation is always available. (Same discriminant as {@link ControlWithEntities.entities};
	 * for a button they are the same pool object.)
	 */
	readonly actionSets: SomeStepManager
}

export interface ControlWithoutActionSets extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsActionSets: false
}

export interface ControlWithOptions<TOptions extends object> extends ControlBase<
	SomeControlId,
	SomeControlJson,
	SomeControlRuntimeProps
> {
	readonly supportsOptions: true

	readonly optionsSchema: z.ZodType<TOptions>
	options: TOptions

	/**
	 * Update an option field of this control
	 */
	optionsSetField(change: KeyValueChange<TOptions>, forceSet?: boolean): boolean
}

export interface ControlWithoutOptions extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsOptions: false
}

export interface ControlWithPushed extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsPushed: true

	readonly pushed: boolean

	/**
	 * Set the button as being pushed.
	 * Notifies interested observers
	 * @param direction new state
	 * @param surfaceId device which triggered the change
	 * @returns the pushed state changed
	 * @access public
	 */
	setPushed(direction: boolean, surfaceId: string | undefined): boolean
}

export interface ControlWithoutPushed extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsPushed: false
}

export interface ControlWithConvert extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsConvert: true

	/**
	 * Convert this control to another type of control.
	 * This is intended to convert some 'automatic' controls, to a 'manual' editable form
	 * @returns The new model for the converted control
	 */
	convertControl(): SomeButtonModel
}

export interface ControlWithoutConvert extends ControlBase<SomeControlId, SomeControlJson, SomeControlRuntimeProps> {
	readonly supportsConvert: false
}

export interface ControlWithBuildingBlockInputs extends ControlBase<
	SomeControlId,
	SomeControlJson,
	SomeControlRuntimeProps
> {
	readonly supportsBuildingBlockInputs: true

	/**
	 * The user defined inputs of this building block
	 */
	readonly buildingBlockInputs: BuildingBlockInputs
}

export interface ControlWithoutBuildingBlockInputs extends ControlBase<
	SomeControlId,
	SomeControlJson,
	SomeControlRuntimeProps
> {
	readonly supportsBuildingBlockInputs: false
}
