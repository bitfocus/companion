import type { JsonValue } from 'type-fest'
import type { BankControlId } from '@companion-app/shared/ControlId.js'
import {
	FONTSIZE_SHRINK_DEFAULT,
	getDefaultPinnedProperties,
} from '@companion-app/shared/Graphics/ElementPropertiesSchemas.js'
import {
	LayeredButtonOptionsSchema,
	type LayeredButtonModel,
	type LayeredButtonOptions,
	type NormalButtonRuntimeProps,
} from '@companion-app/shared/Model/ButtonModel.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import {
	ButtonGraphicsDecorationType,
	ButtonGraphicsElementUsage,
	ButtonGraphicsShowStatusIcons,
	type ButtonStyleProperties,
	type CompositeElementOptionKey,
} from '@companion-app/shared/Model/StyleModel.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { VisitorReferencesCollector } from '../../../Resources/Visitors/ReferencesCollector.js'
import { VisitorReferencesUpdater } from '../../../Resources/Visitors/ReferencesUpdater.js'
import type { ControlDependencies } from '../../ControlDependencies.js'
import type { ControlActionSetAndStepsEditor } from '../../Entities/ControlActionSetAndStepsManager.js'
import type { ControlEntityListChangeProps } from '../../Entities/EntityListPoolBase.js'
import type {
	ControlWithActions,
	ControlWithActionSets,
	ControlWithLayeredStyle,
	ControlWithoutEvents,
} from '../../IControlFragments.js'
import { ButtonControlBase } from './Base.js'
import { LayeredButtonStyleEditor } from './LayeredButtonStyleEditor.js'

/**
 * Class for the button control with layer based rendering.
 *
 * The layered rendering (and its editing) lives in a composed {@link MutableLayeredButtonDrawer} (`drawing`);
 * this control wires it into the runtime/entity machinery and the existing control event flows.
 *
 * @author Julian Waller <me@julusian.co.uk>
 * @since 4.0.0
 * @copyright 2025 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 *
 * You can be released from the requirements of the license by purchasing
 * a commercial license. Buying such a license is mandatory as soon as you
 * develop commercial activities involving the Companion software without
 * disclosing the source code of your own applications.
 */
export class ControlButtonLayered
	extends ButtonControlBase<LayeredButtonModel, LayeredButtonOptions>
	implements ControlWithLayeredStyle, ControlWithActions, ControlWithoutEvents, ControlWithActionSets
{
	readonly type = 'button-layered'

	/**
	 * The defaults style for a button
	 */
	static DefaultElements: SomeButtonGraphicsElement[] = [
		{
			id: 'canvas',
			name: 'Canvas',
			usage: ButtonGraphicsElementUsage.Automatic,
			type: 'canvas',
			decoration: { value: ButtonGraphicsDecorationType.FollowDefault, isExpression: false },
			showStatusIcons: { value: ButtonGraphicsShowStatusIcons.FollowDefault, isExpression: false },
		},
		{
			id: 'box0',
			name: 'Background',
			usage: ButtonGraphicsElementUsage.Automatic,
			type: 'box',
			pinnedProperties: getDefaultPinnedProperties('box'),
			enabled: { value: true, isExpression: false },
			opacity: { value: 100, isExpression: false },
			x: { value: 0, isExpression: false },
			y: { value: 0, isExpression: false },
			width: { value: 100, isExpression: false },
			height: { value: 100, isExpression: false },
			rotation: { value: 0, isExpression: false },
			color: { value: 0x000000, isExpression: false },
			cornerRadius: { value: 0, isExpression: false },
			borderWidth: { value: 0, isExpression: false },
			borderColor: { value: 0, isExpression: false },
			borderPosition: { value: 'inside', isExpression: false },
		},
		{
			id: 'text0',
			name: 'Text',
			usage: ButtonGraphicsElementUsage.Automatic,
			type: 'text',
			pinnedProperties: getDefaultPinnedProperties('text'),
			enabled: { value: true, isExpression: false },
			opacity: { value: 100, isExpression: false },
			x: { value: 0, isExpression: false },
			y: { value: 0, isExpression: false },
			width: { value: 100, isExpression: false },
			height: { value: 100, isExpression: false },
			rotation: { value: 0, isExpression: false },
			text: { value: '', isExpression: false },
			color: { value: 0xffffff, isExpression: false },
			halign: { value: 'center', isExpression: false },
			valign: { value: 'center', isExpression: false },
			fontsize: { value: FONTSIZE_SHRINK_DEFAULT, isExpression: false },
			fontsizeAllowShrink: { value: true, isExpression: false },
			font: { value: 'companion-sans', isExpression: false },
			weight: { value: 'normal', isExpression: false },
			styles: { value: [], isExpression: false },
			outlineColor: { value: 0xff000000, isExpression: false },
		},
	]

	readonly supportsActions = true
	readonly supportsEvents = false
	readonly supportsActionSets = true
	readonly supportsLayeredStyle = true

	/**
	 * The composed layered rendering + editing. Exposed (as the base `drawing`) so callers can reach the
	 * drawing surface directly.
	 */
	readonly #drawing: LayeredButtonStyleEditor
	override get drawing(): LayeredButtonStyleEditor {
		return this.#drawing
	}

	get actionSets(): ControlActionSetAndStepsEditor {
		return this.entities
	}

	constructor(
		deps: ControlDependencies,
		controlId: BankControlId,
		storage: LayeredButtonModel | null,
		isImport: boolean
	) {
		super(deps, controlId, `Controls/Button/Normal/${controlId}`, true, LayeredButtonOptionsSchema)

		this.options = this.optionsSchema.parse({})

		this.#drawing = new LayeredButtonStyleEditor(deps, controlId, {
			getButtonStateProps: () => this.getDrawStyleButtonStateProps(),
			entities: this.entities,
			commitChange: (redraw) => this.commitChange(redraw),
			emitElementChanged: (id) => this.#emitStyleElementsChanged([id]),
		})

		if (!storage) {
			// New control
			this.drawing.loadElements(structuredClone(ControlButtonLayered.DefaultElements))
		} else {
			if (storage.type !== 'button-layered')
				throw new Error(`Invalid type given to ControlButtonLayered: "${storage.type}"`)

			this.drawing.loadElements(structuredClone(storage.style.layers))
			this.options = Object.assign(this.options, storage.options || {})
			this.entities.setupRotaryActionSets(!!this.options.rotaryActions, true)
			this.entities.loadStorage(storage, isImport)
			this.entities.stepExpressionUpdate(this.options)
		}
	}

	protected override entityListReportChange(options: ControlEntityListChangeProps): void {
		if (!options.noSave) {
			this.commitChange(false)
		}
		if (options.invalidateAllElements) {
			this.drawing.clearCache()
			// A changed feedback's style overrides can target any element, so re-resolve them all.
			this.#emitStyleElementsChanged(this.drawing.getAllElementIds())
		} else if (options.changedElementIds) {
			for (const elementId of options.changedElementIds) {
				this.drawing.invalidateElement(elementId)
			}
			this.#emitStyleElementsChanged(options.changedElementIds)
		}

		if (options.redraw || options.changedElementIds || options.invalidateAllElements) {
			this.triggerInvalidation()
		}
	}

	/**
	 * Notify any open style editor that these elements must be re-resolved. Feedback value/override changes
	 * redraw the button but emit no config patch (`noSave`), so without this the editor's per-element streams
	 * would keep resolving the feedback state that was current when the editor was opened.
	 */
	#emitStyleElementsChanged(elementIds: Iterable<string>): void {
		for (const elementId of elementIds) {
			this.deps.events.emit('layeredStyleElementChanged', this.controlId, elementId)
		}
	}

	/**
	 * Collect the instance ids, labels, and variables referenced by this control
	 */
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

	layeredStyleAddElement(type: string, afterElementId: string | null): string {
		return this.drawing.tree.addElement(type, afterElementId)
	}

	layeredStyleRemoveElement(id: string): boolean {
		return this.drawing.tree.removeElement(id)
	}

	layeredStyleDuplicateElement(id: string): string | false {
		return this.drawing.tree.duplicateElement(id)
	}

	layeredStyleSetElementName(id: string, name: string): boolean {
		return this.drawing.tree.setElementName(id, name)
	}

	layeredStyleSetElementUsage(id: string, usage: ButtonGraphicsElementUsage): boolean {
		return this.drawing.tree.setElementUsage(id, usage)
	}

	layeredStyleSetElementPropertyPinned(id: string, property: string, pinned: boolean): boolean {
		return this.drawing.tree.setElementPropertyPinned(id, property, pinned)
	}

	layeredStyleGetElementById(id: string): SomeButtonGraphicsElement | undefined {
		return this.drawing.tree.getElementById(id)
	}

	layeredStyleGetElements(): readonly SomeButtonGraphicsElement[] {
		return this.drawing.drawElements
	}

	layeredStyleSelectedElementIds(): { [usage in ButtonGraphicsElementUsage]: string | undefined } {
		return this.drawing.selectedElementIds()
	}

	layeredStyleRenameCompositeOption(
		connectionId: string,
		elementId: string,
		fromKey: CompositeElementOptionKey,
		toKey: CompositeElementOptionKey | null
	): boolean {
		const useIds = this.drawing.tree.renameCompositeOption(connectionId, elementId, fromKey, toKey)
		// The feedbacks of the button can override the option of a use, so must follow it too
		const overridesChanged = this.entities.styleOverridesRenameProperty(useIds, fromKey, toKey)
		return useIds.size > 0 || overridesChanged
	}

	layeredStyleIsolatedVariableValues(): null {
		// The elements are drawn with the variables of the button
		return null
	}

	layeredStyleMoveElement(id: string, parentElementId: string | null, newIndex: number): boolean {
		return this.drawing.tree.moveElement(id, parentElementId, newIndex)
	}

	layeredStyleUpdateOption(id: string, key: string, newVal: ExpressionOrValue<JsonValue | undefined>): boolean {
		return this.drawing.tree.updateOption(id, key, newVal)
	}

	layeredStyleUpdateOptions(id: string, values: Record<string, ExpressionOrValue<JsonValue | undefined>>): boolean {
		return this.drawing.tree.updateOptions(id, values)
	}

	layeredStyleUpdateFromLegacyProperties(diff: Partial<ButtonStyleProperties>): boolean {
		return this.drawing.updateFromLegacyProperties(diff, this.options.canModifyStyleInApis)
	}

	/**
	 * Rename a connection for variables used in this control
	 */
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
			// Purge all cache, as we don't know what could have changed
			this.drawing.clearCache()
		}

		// redraw if needed and save changes
		this.commitChange(changed)
	}

	/**
	 * Update an option field of this control
	 */
	optionsSetField(change: KeyValueChange<LayeredButtonOptions>): boolean {
		const changed = super.optionsSetField(change)

		if (change.key === 'stepProgression' || change.key === 'stepExpression') {
			this.entities.stepExpressionUpdate(this.options)
		}

		return changed
	}

	/**
	 * Convert this control to JSON
	 * To be sent to the client and written to the db
	 */
	override toJSON(): LayeredButtonModel {
		return {
			type: this.type,
			style: { layers: [...this.drawing.drawElements] },
			options: this.options,
			feedbacks: this.entities.getFeedbackEntities(),
			steps: this.entities.asNormalButtonSteps(),
			localVariables: this.entities.getLocalVariableEntities().map((ent) => ent.asEntityModel(true)),
		}
	}

	/**
	 * Get any volatile properties for the control
	 */
	override toRuntimeJSON(): NormalButtonRuntimeProps {
		return {
			current_step_id: this.entities.currentStepId,
		}
	}
}
