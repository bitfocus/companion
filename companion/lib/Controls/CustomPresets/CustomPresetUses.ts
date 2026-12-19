import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import { getCustomPresetOfReference, type CustomPresetUse } from '@companion-app/shared/Model/CustomPresetModel.js'
import type { ControlStore } from '../ControlStore.js'
import { ControlButtonPresetReference } from '../ControlTypes/Button/PresetReference.js'

/**
 * The buttons which are linked to a custom preset. A copy of it is a button of its own, so isn't a use
 * @param controlStore The store of all the controls
 * @param customPresetControlId The control id of the custom preset
 */
export function getCustomPresetUses(
	controlStore: ControlStore,
	customPresetControlId: SomeControlId
): CustomPresetUse[] {
	const uses: CustomPresetUse[] = []
	for (const control of controlStore.controls.values()) {
		if (
			control instanceof ControlButtonPresetReference &&
			getCustomPresetOfReference({ connectionId: control.connectionId, presetId: control.presetId }) ===
				customPresetControlId
		) {
			uses.push({ controlId: control.controlId })
		}
	}

	return uses
}

/**
 * Update the buttons linked to a custom preset after one of its inputs has been renamed or removed, so that each keeps
 * the value it gave it, or a new input with the same id doesn't pick it up
 * @param controlStore The store of all the controls
 * @param customPresetControlId The control id of the custom preset
 * @param fromId The old id of the input
 * @param toId The new id of the input, or null if it was removed
 */
export function renameCustomPresetInputInUses(
	controlStore: ControlStore,
	customPresetControlId: SomeControlId,
	fromId: string,
	toId: string | null
): void {
	for (const use of getCustomPresetUses(controlStore, customPresetControlId)) {
		const control = controlStore.controls.get(use.controlId)
		if (control instanceof ControlButtonPresetReference) control.renameVariableValue(fromId, toId)
	}
}
