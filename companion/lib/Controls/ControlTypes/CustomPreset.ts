import type { CustomPresetControlId } from '@companion-app/shared/ControlId.js'
import { diffObject } from '@companion-app/shared/Diff.js'
import {
	CustomPresetOptionsSchema,
	type ClientCustomPresetData,
	type CustomPresetModel,
	type CustomPresetOptions,
} from '@companion-app/shared/Model/CustomPresetModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { VisitorVariableRenamer } from '../../Resources/Visitors/VariableRenamer.js'
import { BuildingBlockInputs, entityInputReferences } from '../BuildingBlocks/BuildingBlockInputs.js'
import type { ControlDependencies } from '../ControlDependencies.js'
import { buildCustomActionInputVariables } from '../CustomActionRunFrame.js'
import { buildCustomPresetButton, type CustomPresetButton } from '../CustomPresets/CustomPresetButton.js'
import type { ButtonInputVariables } from '../Entities/EntityListPoolButton.js'
import type { ControlWithBuildingBlockInputs } from '../IControlFragments.js'
import { ControlButtonLayered } from './Button/Layered.js'
import { LayeredButtonControlBase } from './Button/LayeredBase.js'

/**
 * Class for a custom preset: a button built by the user, which is offered in the presets list to be placed onto the
 * grid as a copy, or as a linked preset which follows changes made to it.
 *
 * It is a layered button which is not on the grid, so it is edited like any other button, and its feedbacks are live so
 * that the editor shows the state it would be drawn in.
 *
 * @author Julian Waller <me@julusian.co.uk>
 * @copyright 2026 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ControlCustomPreset
	extends LayeredButtonControlBase<CustomPresetControlId, CustomPresetModel, CustomPresetOptions>
	implements ControlWithBuildingBlockInputs
{
	readonly type = 'custom-preset'

	readonly supportsBuildingBlockInputs = true

	/**
	 * The inputs of the custom preset, available to it as `$(options:<id>)`. A placed button has a local variable for
	 * each, which a linked button can set
	 */
	readonly buildingBlockInputs: BuildingBlockInputs

	/**
	 * The last sent custom preset json object
	 */
	#lastSentClientJson: ClientCustomPresetData | null = null

	/**
	 * @param deps - the control dependencies
	 * @param controlId - id of the control
	 * @param storage - persisted storage object
	 * @param isImport - whether its entities need new ids, as it is imported or cloned
	 */
	constructor(
		deps: ControlDependencies,
		controlId: CustomPresetControlId,
		storage: CustomPresetModel | null,
		isImport: boolean
	) {
		super(deps, controlId, `Controls/ControlTypes/CustomPreset/${controlId}`, CustomPresetOptionsSchema)

		const entityReferences = entityInputReferences(deps.internalModule, this.entities)
		this.buildingBlockInputs = new BuildingBlockInputs(
			{
				rename: (fromVariableId, toVariableId) => {
					entityReferences.rename(fromVariableId, toVariableId)

					const renamer = new VisitorVariableRenamer(deps.internalModule, fromVariableId, toVariableId)
					this.drawing.visit(renamer)
					const stepExpression = { value: this.options.stepExpression, isExpression: true }
					renamer.visitExpressionOrValue(stepExpression)
					this.options.stepExpression = stepExpression.value
					// An input's default can use the others, as each is a local variable of a placed button
					renamer.visitInputFieldDefaults(this.buildingBlockInputs.fields)
				},
			},
			// An input becomes a local variable of the same name on each placed button, so can't share a name with one.
			// Static text holds no value, so doesn't
			(field) =>
				field.type !== 'static-text' &&
				this.entities.getLocalVariableEntities().some((entity) => {
					const model = entity.asEntityModel(false)
					return model.type === EntityModelType.Feedback && model.variableName === field.id
				}),
			() => {
				// It is previewed with the defaults of its inputs, which may have changed, as may its step expression
				this.entities.stepExpressionUpdate(this.options)
				this.entities.resubscribeEntities()
				this.entityListReportChange({ invalidateAllElements: true, redraw: true })
			}
		)

		if (!storage) {
			// New control
			this.drawing.loadElements(structuredClone(ControlButtonLayered.DefaultElements))
		} else {
			if (storage.type !== 'custom-preset')
				throw new Error(`Invalid type given to ControlCustomPreset: "${storage.type}"`)

			// The inputs are checked by the schema of the custom preset when it is loaded
			this.buildingBlockInputs.loadStorage(storage.inputs)
			this.loadButtonStorage(storage, isImport)
		}
	}

	/**
	 * It is previewed, and its feedbacks evaluated, with the defaults of its inputs
	 */
	protected override getInputVariables(): ButtonInputVariables | null {
		// Asked for while the button is being set up, before the inputs are

		if (!this.buildingBlockInputs) return null

		const defaults = this.buildingBlockInputs.getDefaultValues()
		const expressions: Record<string, string> = {}
		for (const field of this.buildingBlockInputs.fields) {
			switch (field.type) {
				case 'static-text':
					// Holds no value, so isn't a variable (and doesn't stop a local variable having its name)
					delete defaults[field.id]
					break
				case 'expression':
					// Worked out, as the local variable it becomes on a placed button is
					delete defaults[field.id]
					expressions[`options:${field.id}`] = field.default ?? ''
					break
				case 'textinput':
				case 'number':
				case 'checkbox':
				case 'dropdown':
				case 'multidropdown':
				case 'colorpicker':
					break
				default:
					assertNever(field)
			}
		}
		return { values: buildCustomActionInputVariables(defaults), expressions }
	}

	checkCollectionIdIsValid(validCollectionIds: ReadonlySet<string>): boolean {
		if (this.options.collectionId && !validCollectionIds.has(this.options.collectionId)) {
			// collectionId is not valid, remove it
			this.options.collectionId = undefined

			this.commitChange(false)

			return true
		}

		return false
	}

	/**
	 * Update an option field of this control
	 */
	override optionsSetField(change: KeyValueChange<CustomPresetOptions>, forceSet?: boolean): boolean {
		if (!forceSet && (change.key === 'sortOrder' || change.key === 'collectionId'))
			throw new Error('sortOrder cannot be set by the client')

		return super.optionsSetField(change)
	}

	/**
	 * The button this preset places, and the input fields a linked button sets its inputs with
	 */
	toPresetButton(): CustomPresetButton {
		return buildCustomPresetButton(this.deps.internalModule, this.toJSON())
	}

	/**
	 * Convert this control to JSON
	 * To be sent to the client and written to the db
	 */
	override toJSON(): CustomPresetModel {
		return {
			type: this.type,
			options: this.options,
			inputs: this.buildingBlockInputs.toJSON(),
			...this.buttonBodyToJSON(),
		}
	}

	toClientJSON(): ClientCustomPresetData {
		return {
			type: this.type,
			name: this.options.name,
			description: this.options.description,
			sortOrder: this.options.sortOrder,
			collectionId: this.options.collectionId,
		}
	}

	/**
	 * Emit a change to the client json of this control.
	 */
	#sendClientJsonChange(): void {
		const newJson = structuredClone(this.toClientJSON())

		if (this.deps.changeEvents.listenerCount('customPresetChange') > 0) {
			if (this.#lastSentClientJson) {
				const patch = diffObject(this.#lastSentClientJson, newJson)
				if (patch.length > 0) {
					this.deps.changeEvents.emit('customPresetChange', this.controlId, {
						type: 'update',
						controlId: this.controlId,
						patch,
					})
				}
			} else {
				this.deps.changeEvents.emit('customPresetChange', this.controlId, {
					type: 'add',
					controlId: this.controlId,
					info: newJson,
				})
			}
		}

		this.#lastSentClientJson = newJson
	}

	override commitChange(redraw = true): void {
		super.commitChange(redraw)

		this.#sendClientJsonChange()

		this.deps.events.emit('customPresetDefinitionChanged', this.controlId)
	}

	override destroy(): void {
		super.destroy()

		this.deps.events.emit('customPresetDefinitionChanged', this.controlId)

		if (this.deps.changeEvents.listenerCount('customPresetChange') > 0) {
			this.deps.changeEvents.emit('customPresetChange', this.controlId, {
				type: 'remove',
				controlId: this.controlId,
			})
		}
	}
}
