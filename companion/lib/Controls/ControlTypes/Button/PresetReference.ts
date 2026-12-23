import isEqual from 'fast-deep-equal'
import type { JsonValue } from 'type-fest'
import type { BankControlId } from '@companion-app/shared/ControlId.js'
import {
	LayeredButtonOptionsSchema,
	type LayeredButtonModel,
	type LayeredButtonOptions,
	type NormalButtonRuntimeProps,
	type PresetReferenceButtonModel,
} from '@companion-app/shared/Model/ButtonModel.js'
import { getCustomPresetOfReference } from '@companion-app/shared/Model/CustomPresetModel.js'
import {
	EntityModelType,
	isInternalUserValueFeedback as isUserValueModel,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import type { PresetLocalVariableInputField } from '@companion-app/shared/Model/Options.js'
import type { VariableValue, VariableValues } from '@companion-app/shared/Model/Variables.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { VisitorReferencesCollector } from '../../../Resources/Visitors/ReferencesCollector.js'
import { VisitorReferencesUpdater } from '../../../Resources/Visitors/ReferencesUpdater.js'
import type { ControlDependencies } from '../../ControlDependencies.js'
import type { ControlStepsRuntimeManager } from '../../Entities/ControlActionSetAndStepsManager.js'
import { isInternalUserValueFeedback } from '../../Entities/EntityInstance.js'
import type { ControlEntityListChangeProps } from '../../Entities/EntityListPoolBase.js'
import { ControlEntityListPoolButton } from '../../Entities/EntityListPoolButton.js'
import type {
	ControlWithActions,
	ControlWithActionSets,
	ControlWithConvert,
	ControlWithOptions,
	ControlWithoutEvents,
	ControlWithoutLayeredStyle,
} from '../../IControlFragments.js'
import { parseOptionsField } from '../../OptionsField.js'
import { ButtonControlRuntimeBase } from './Base.js'
import { LayeredButtonDrawer } from './LayeredButtonDrawer.js'

/**
 * Class for a button control that references a preset from a connection.
 *
 * It behaves like a normal layered button at runtime (it can be pressed, run actions, render feedbacks and
 * progress steps), but its configuration is a cached copy of the source preset and is read-only. It composes
 * the plain {@link LayeredButtonDrawer} (not the editor subclass), so it has no way to mutate its style; the
 * entity pool is likewise constructed read-only. When the source preset definition updates, the cached data
 * is refreshed, re-applying any user-edited templated variable values. An 'Edit' action in the UI converts it
 * into a normal `button-layered` control via {@link convertControl}.
 *
 * @author Julian Waller <me@julusian.co.uk>
 * @since 5.0.0
 * @copyright 2026 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ControlButtonPresetReference
	extends ButtonControlRuntimeBase<
		BankControlId,
		PresetReferenceButtonModel,
		LayeredButtonOptions,
		ControlEntityListPoolButton
	>
	implements
		ControlWithoutLayeredStyle,
		ControlWithActions,
		ControlWithoutEvents,
		ControlWithActionSets,
		ControlWithOptions<LayeredButtonOptions>,
		ControlWithConvert
{
	readonly type = 'preset-reference'

	readonly supportsBuildingBlockInputs = false

	readonly supportsActions = true
	readonly supportsEvents = false
	readonly supportsActionSets = true
	readonly supportsLayeredStyle = false
	readonly supportsOptions = true
	readonly supportsConvert = true

	/** The composed (read-only) layered rendering. There is no editing surface on this drawer. */
	readonly #drawing: LayeredButtonDrawer
	override get drawing(): LayeredButtonDrawer {
		return this.#drawing
	}

	/**
	 * The reference to the source preset, and the user-editable templated variable overrides.
	 * `#connectionId`/`#moduleId` are mutable because the reference can be switched to another connection
	 * of the same module.
	 */
	#connectionId: string
	#moduleId: string
	readonly #presetId: string
	#variableValues: VariableValues | null
	/** The input fields of the variables the preset lets the user edit, cached from the preset */
	#localVariableInputs: Record<string, PresetLocalVariableInputField>

	/**
	 * The checksum of the source preset the cached data was last resolved from (carried on the model itself, so
	 * it always matches the cached data). Used to ignore `updatePresets` events that don't actually change our
	 * preset (e.g. a module re-reporting identical presets), so we don't needlessly discard cached feedback
	 * values and re-subscribe. `null`/absent until resolved against a known preset.
	 */
	#lastPresetChecksum: string | null = null
	/**
	 * The startup value of each user value local variable in the preset it was last rebuilt from, by name. A persisted
	 * value overwrites the startup value of the button's own variable, so this tells whether the preset changed it.
	 * Not known until the button is seen to match its preset
	 */
	#presetStartupValues: ReadonlyMap<string, unknown> | null = null

	get actionSets(): ControlStepsRuntimeManager {
		return this.entities
	}

	get connectionId(): string {
		return this.#connectionId
	}
	get moduleId(): string {
		return this.#moduleId
	}
	get presetId(): string {
		return this.#presetId
	}

	constructor(
		deps: ControlDependencies,
		controlId: BankControlId,
		storage: PresetReferenceButtonModel,
		isImport: boolean
	) {
		super(
			deps,
			controlId,
			`Controls/Button/PresetReference/${controlId}`,
			true,
			ControlEntityListPoolButton,
			LayeredButtonOptionsSchema
		)

		if (storage.type !== 'preset-reference')
			throw new Error(`Invalid type given to ControlButtonPresetReference: "${storage.type}"`)

		this.#connectionId = storage.presetRef.connectionId
		this.#moduleId = storage.presetRef.moduleId
		this.#presetId = storage.presetRef.presetId
		this.#variableValues = storage.presetRef.variableValues
		this.#localVariableInputs = storage.localVariableInputs

		this.options = this.optionsSchema.parse({})

		this.#drawing = new LayeredButtonDrawer(deps, controlId, {
			getButtonStateProps: () => this.getDrawStyleButtonStateProps(),
			entities: this.entities,
		})

		this.#loadModel(storage, isImport)
		if (getCustomPresetOfReference(storage.presetRef)) {
			this.#baselinePresetStartupValues(
				this.deps.instance.definitions.convertPresetToReferenceControlModel(
					this.#connectionId,
					this.#presetId,
					this.#variableValues
				)
			)
		}

		// Refresh the cached data whenever the source preset definitions change
		this.deps.instance.definitions.on('updatePresets', this.#onPresetUpdate)
	}

	/**
	 * Prepare this control for deletion
	 */
	destroy(): void {
		this.deps.instance.definitions.off('updatePresets', this.#onPresetUpdate)
		this.drawing.dispose()
		super.destroy()
	}

	/**
	 * Apply a (cached) model to this control. Used on construction, on preset updates and on templated edits.
	 */
	#loadModel(storage: PresetReferenceButtonModel, isImport: boolean): void {
		this.drawing.loadElements(storage.style.layers)
		this.options = Object.assign(this.options, storage.options || {})
		this.entities.setupRotaryActionSets(!!this.options.rotaryActions, true)
		this.entities.loadStorage(storage, isImport)
		this.entities.stepExpressionUpdate(this.options)

		// Baseline the checksum from the model we loaded, so a subsequent identical `updatePresets` is a no-op.
		this.#lastPresetChecksum = storage.checksum ?? null
	}

	/**
	 * The source preset definitions changed - refresh the cached data, preserving the user's templated values.
	 * If the preset no longer exists, keep the last-known data.
	 */
	#onPresetUpdate = (connectionId: string): void => {
		if (connectionId !== this.#connectionId) return

		const updatedModel = this.deps.instance.definitions.convertPresetToReferenceControlModel(
			this.#connectionId,
			this.#presetId,
			this.#variableValues
		)
		if (!updatedModel) return // Preset is gone - keep the last-known cached data

		// Ignore updates that don't actually change our preset (e.g. a module re-reporting identical presets),
		// so we don't needlessly discard cached feedback values and re-subscribe.
		if (updatedModel.checksum !== undefined && updatedModel.checksum === this.#lastPresetChecksum) {
			this.#baselinePresetStartupValues(updatedModel)
			return
		}

		// A custom preset is rebuilt on every edit of it, so its buttons carry on as they were. A module's preset
		// changing can mean their state no longer fits it, so they start afresh
		this.#applyUpdatedModel(updatedModel, getCustomPresetOfReference(updatedModel.presetRef) !== null)
	}

	/**
	 * Record the startup values of the preset, if the button was built from it as it is now. Before a runtime write to a
	 * persisted variable, so a change to its startup value in the first edit is seen
	 */
	#baselinePresetStartupValues(sourceModel: PresetReferenceButtonModel | null): void {
		if (this.#presetStartupValues || !sourceModel) return
		if (sourceModel.checksum === undefined || sourceModel.checksum !== this.#lastPresetChecksum) return

		this.#presetStartupValues = getUserValueStartupValues(sourceModel.localVariables)
	}

	/**
	 * Replace the cached data with a freshly built model and persist+redraw
	 * @param keepRuntimeState Whether to carry the current step and local variable values over, where they still apply
	 */
	#applyUpdatedModel(updatedModel: PresetReferenceButtonModel, keepRuntimeState: boolean): void {
		// Keep the reference metadata in sync (module-id, and connection-id when switched).
		this.#connectionId = updatedModel.presetRef.connectionId
		this.#moduleId = updatedModel.presetRef.moduleId
		this.#variableValues = updatedModel.presetRef.variableValues
		this.#localVariableInputs = updatedModel.localVariableInputs

		this.drawing.loadElements(updatedModel.style.layers)
		// `notes` is user-owned metadata, not part of the preset - preserve it across preset refreshes
		const userNotes = this.options.notes
		this.options = Object.assign(this.options, updatedModel.options || {})
		this.options.notes = userNotes
		this.entities.setupRotaryActionSets(!!this.options.rotaryActions, true)
		const runtimeState = keepRuntimeState ? this.#captureRuntimeState() : null
		this.#presetStartupValues = getUserValueStartupValues(updatedModel.localVariables)
		// Load as a clone, to generate new entity ids. Subscribed below, once the step expression is updated
		this.entities.loadStorage(updatedModel, true)
		this.entities.stepExpressionUpdate(this.options)
		this.entities.resubscribeEntities()
		if (runtimeState) this.#restoreRuntimeState(runtimeState)

		// Record the checksum we just rebuilt from, so the next identical `updatePresets` is ignored.
		this.#lastPresetChecksum = updatedModel.checksum ?? null

		this.commitChange(true)
		this.sendRuntimePropsChange()
	}

	/**
	 * What the button is doing, which a rebuild from the preset would otherwise reset: the current step, and the values
	 * of its user value local variables, by name, with the startup value they started from
	 */
	#captureRuntimeState(): PresetReferenceRuntimeState {
		const userValues = new Map<string, PresetReferenceUserValueState>()
		for (const entity of this.entities.getLocalVariableEntities()) {
			const name = entity.rawLocalVariableName
			if (!name || !isInternalUserValueFeedback(entity)) continue
			userValues.set(name, {
				presetStartupValue: this.#presetStartupValues?.has(name)
					? { known: true, value: this.#presetStartupValues.get(name) }
					: { known: false },
				startupValue: entity.rawOptions['startup_value'],
				persisted: !!entity.rawOptions['persist_value']?.value,
				value: entity.getUserValue(),
			})
		}

		return { stepId: this.entities.currentStepId, userValues }
	}

	/**
	 * Carry the runtime state over a rebuild, where it still applies. A variable whose startup value changed (eg a
	 * template variable was edited) takes the new one, and a step which is gone is not returned to
	 */
	#restoreRuntimeState(state: PresetReferenceRuntimeState): void {
		for (const entity of this.entities.getLocalVariableEntities()) {
			const name = entity.rawLocalVariableName
			const previous = name ? state.userValues.get(name) : undefined
			if (!previous || !isInternalUserValueFeedback(entity)) continue
			if (hasStartupValueChanged(previous, entity.rawOptions['startup_value'])) continue

			this.entities.entitySetVariableValue('local-variables', entity.id, previous.value)
		}

		if (state.stepId !== this.entities.currentStepId && this.entities.getStepIds().includes(state.stepId)) {
			this.entities.stepSelectCurrent(state.stepId)
		}
	}

	/**
	 * Get the names of the templated variables the user is allowed to edit on this reference
	 */
	getTemplateVariableNames(): string[] {
		return this.#variableValues ? Object.keys(this.#variableValues) : []
	}

	/**
	 * Update a single variable value. Only variables that were templated (present in the override map), or which
	 * the preset gives an input field, may be edited. The override is re-applied on top of the source preset, so it
	 * survives future preset updates.
	 */
	setTemplateVariableValue(variableName: string, value: VariableValue | undefined): boolean {
		const isTemplated = !!this.#variableValues && variableName in this.#variableValues
		if (!isTemplated && !Object.hasOwn(this.#localVariableInputs, variableName)) return false

		this.#variableValues = { ...this.#variableValues, [variableName]: value }

		const updatedModel = this.deps.instance.definitions.convertPresetToReferenceControlModel(
			this.#connectionId,
			this.#presetId,
			this.#variableValues
		)
		if (updatedModel) {
			this.#applyUpdatedModel(updatedModel, false)
		} else {
			// Source preset is gone - persist the new override anyway so it isn't lost
			this.commitChange(true)
		}

		return true
	}

	/**
	 * Follow an input of its custom preset being renamed or removed, keeping the value this button gave it, or dropping
	 * it so that a new input with the same id doesn't pick it up
	 * @param fromName The old id of the input
	 * @param toName The new id of the input, or null if it was removed
	 */
	renameVariableValue(fromName: string, toName: string | null): void {
		if (!this.#variableValues || !Object.hasOwn(this.#variableValues, fromName)) return

		const { [fromName]: value, ...rest } = this.#variableValues
		this.#variableValues = toName === null ? rest : { ...rest, [toName]: value }

		this.commitChange(false)
	}

	/**
	 * Start the button afresh from its preset: its first step, and the startup values of its local variables. If the
	 * preset is gone, it starts afresh from the last-known data
	 */
	resetToDefaults(): void {
		const updatedModel =
			this.deps.instance.definitions.convertPresetToReferenceControlModel(
				this.#connectionId,
				this.#presetId,
				this.#variableValues
			) ?? structuredClone(this.toJSON())

		this.#applyUpdatedModel(updatedModel, false)
	}

	/**
	 * Switch the reference to point at another connection of the same module. The preset is re-resolved from the
	 * new connection, re-applying the templated variable overrides. Returns false if the new connection cannot
	 * host this reference.
	 */
	setReferencedConnection(connectionId: string): boolean {
		if (connectionId === this.#connectionId) return true

		if (!this.deps.instance.definitions.doesConnectionSupportPresetReferences(connectionId)) return false

		const updatedModel = this.deps.instance.definitions.convertPresetToReferenceControlModel(
			connectionId,
			this.#presetId,
			this.#variableValues
		)
		if (!updatedModel) return false
		if (updatedModel.presetRef.moduleId !== this.#moduleId) return false

		this.#applyUpdatedModel(updatedModel, false)

		return true
	}

	/**
	 * Update an option field. A reference is read-only except for its user notes (which are user-owned
	 * metadata, not part of the preset, and are preserved across preset updates). Any other option is
	 * rejected - so a reference stays read-only even as new option fields are added in the future.
	 */
	optionsSetField(change: KeyValueChange<LayeredButtonOptions>): boolean {
		if (change.key !== 'notes') return false

		const options = parseOptionsField(this.optionsSchema, this.options, change)
		if (!options) return false

		this.options = options
		this.commitChange(false)
		return true
	}

	/**
	 * Convert this control to a normal editable layered button, baking the current (cached + templated)
	 * state into a plain model. After this, the link to the source preset is gone.
	 */
	convertControl(): LayeredButtonModel {
		return {
			type: 'button-layered',
			style: { layers: structuredClone([...this.drawing.drawElements]) },
			options: structuredClone(this.options),
			feedbacks: this.entities.getFeedbackEntities(),
			steps: this.entities.asNormalButtonSteps(),
			localVariables: this.entities.getLocalVariableEntities().map((ent) => ent.asEntityModel(true)),
		}
	}

	protected entityListReportChange(options: ControlEntityListChangeProps): void {
		if (!options.noSave) {
			this.commitChange(false)
		}
		if (options.invalidateAllElements) {
			this.drawing.clearCache()
		} else if (options.changedElementIds) {
			for (const elementId of options.changedElementIds) {
				this.drawing.invalidateElement(elementId)
			}
		}

		if (options.redraw || options.changedElementIds || options.invalidateAllElements) {
			this.triggerInvalidation()
		}
	}

	collectReferencedConnectionsAndVariables(
		foundConnectionIds: Set<string>,
		foundConnectionLabels: Set<string>,
		foundVariables: Set<string>
	): void {
		const collector = new VisitorReferencesCollector(
			this.deps.internalModule,
			foundConnectionIds,
			foundConnectionLabels,
			foundVariables,
			undefined
		)
		collector.visitEntityInstances(this.entities.getAllEntities())
		this.drawing.visit(collector)
	}

	triggerLocationHasChanged(): void {
		super.triggerLocationHasChanged()

		this.drawing.locationChanged()
	}

	renameVariables(labelFrom: string, labelTo: string): void {
		const updater = new VisitorReferencesUpdater(
			this.deps.internalModule,
			{ [labelFrom]: labelTo },
			undefined,
			undefined
		)
		updater.visitEntityInstances(this.entities.getAllEntities())
		this.drawing.visit(updater)
		const changed = updater.recheckChangedFeedbacks().hasChanges()

		if (changed) {
			this.drawing.clearCache()
		}

		this.commitChange(changed)
	}

	/**
	 * Convert this control to JSON
	 * To be sent to the client and written to the db
	 */
	override toJSON(): PresetReferenceButtonModel {
		return {
			type: this.type,
			style: { layers: [...this.drawing.drawElements] },
			options: this.options,
			feedbacks: this.entities.getFeedbackEntities(),
			steps: this.entities.asNormalButtonSteps(),
			localVariables: this.entities.getLocalVariableEntities().map((ent) => ent.asEntityModel(true)),
			presetRef: {
				connectionId: this.#connectionId,
				moduleId: this.#moduleId,
				presetId: this.#presetId,
				variableValues: this.#variableValues,
			},
			localVariableInputs: this.#localVariableInputs,
			// Persist the checksum so a reload keeps its baseline (and doesn't rebuild once on the first report).
			checksum: this.#lastPresetChecksum ?? undefined,
		}
	}

	override toRuntimeJSON(): NormalButtonRuntimeProps {
		return {
			current_step_id: this.entities.currentStepId,
		}
	}
}

interface PresetReferenceRuntimeState {
	stepId: string
	userValues: Map<string, PresetReferenceUserValueState>
}

interface PresetReferenceUserValueState {
	/** Its startup value in the preset the button was last rebuilt from, if known */
	presetStartupValue: { known: true; value: unknown } | { known: false }
	/** The startup value of the button's own variable, which a persisted value overwrites */
	startupValue: unknown
	persisted: boolean
	value: JsonValue | undefined
}

/** The startup value of each user value local variable of a model, by name */
function getUserValueStartupValues(localVariables: SomeEntityModel[]): Map<string, unknown> {
	const values = new Map<string, unknown>()
	for (const entity of localVariables) {
		if (entity.type !== EntityModelType.Feedback || !entity.variableName || !isUserValueModel(entity)) continue
		values.set(entity.variableName, entity.options['startup_value'])
	}
	return values
}

/**
 * Whether the preset changed the startup value of a user value local variable, so that it should take the new one
 * rather than keep its value
 * @param previous The variable before the rebuild
 * @param newStartupValue Its startup value in the rebuilt preset
 */
function hasStartupValueChanged(previous: PresetReferenceUserValueState, newStartupValue: unknown): boolean {
	if (previous.presetStartupValue.known) return !isEqual(previous.presetStartupValue.value, newStartupValue)
	// A persisted value has overwritten the startup value, so it can't tell whether the preset changed it. Keeping the
	// value is what a persisted value is for
	if (previous.persisted) return false
	return !isEqual(previous.startupValue, newStartupValue)
}
