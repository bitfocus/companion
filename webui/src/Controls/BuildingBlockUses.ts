import {
	getControlIdKind,
	isControlIdOfKind,
	ParseControlId,
	type BankControlId,
	type SomeControlId,
} from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { assertNever } from '~/Resources/util.js'
import type { CustomActionsListStore } from '~/Stores/CustomActionsListStore.js'
import type { CustomElementsListStore } from '~/Stores/CustomElementsListStore.js'
import type { CustomFeedbacksListStore } from '~/Stores/CustomFeedbacksListStore.js'
import type { CustomPresetsListStore } from '~/Stores/CustomPresetsListStore.js'
import type { PagesStore } from '~/Stores/PagesStore.js'
import type { TriggersListStore } from '~/Stores/TriggersListStore.js'

export interface UseControlStores {
	readonly pages: PagesStore
	readonly triggersList: TriggersListStore
	readonly customActionsList: CustomActionsListStore
	readonly customFeedbacksList: CustomFeedbacksListStore
	readonly customElementsList: CustomElementsListStore
	readonly customPresetsList: CustomPresetsListStore
}

/** Where to go to find a control which uses a custom action, feedback or element */
export type UseControlLink =
	| { readonly type: 'button'; readonly controlId: BankControlId; readonly location: ControlLocation }
	| { readonly type: 'trigger'; readonly triggerId: string }
	| { readonly type: 'custom-action'; readonly customActionId: string }
	| { readonly type: 'custom-feedback'; readonly customFeedbackId: string }
	| { readonly type: 'custom-element'; readonly customElementId: string }
	| { readonly type: 'custom-preset'; readonly customPresetId: string }

/** What a control which uses a custom action, feedback or element is, for showing in a list of its uses */
export interface UseControlDescription {
	readonly kind: string
	readonly name: string
	/** Where it can be found, or null if it can't be shown */
	readonly link: UseControlLink | null
}

/**
 * Describe a control which uses a custom action, feedback or element, such as a button by its location or a trigger by its name
 */
export function describeUseControl(controlId: SomeControlId, stores: UseControlStores): UseControlDescription {
	const kind = getControlIdKind(controlId)
	switch (kind) {
		case 'bank': {
			const location = isControlIdOfKind(controlId, 'bank') ? stores.pages.getLocationOfControlId(controlId) : undefined
			return {
				kind: 'Button',
				name: location ? `${location.pageNumber}/${location.row}/${location.column}` : 'Not on a page',
				link: location && isControlIdOfKind(controlId, 'bank') ? { type: 'button', controlId, location } : null,
			}
		}
		case 'trigger': {
			const trigger = isControlIdOfKind(controlId, 'trigger') ? stores.triggersList.triggers.get(controlId) : undefined
			const parsedId = ParseControlId(controlId)
			return {
				kind: 'Trigger',
				name: trigger?.name || 'Unnamed trigger',
				link: parsedId?.type === 'trigger' ? { type: 'trigger', triggerId: parsedId.trigger } : null,
			}
		}
		case 'custom-action': {
			const customAction = isControlIdOfKind(controlId, 'custom-action')
				? stores.customActionsList.customActions.get(controlId)
				: undefined
			const parsedId = ParseControlId(controlId)
			return {
				kind: 'Custom action',
				name: customAction?.name || 'Unnamed custom action',
				link:
					parsedId?.type === 'custom-action'
						? { type: 'custom-action', customActionId: parsedId.customActionId }
						: null,
			}
		}
		case 'custom-feedback': {
			const customFeedback = isControlIdOfKind(controlId, 'custom-feedback')
				? stores.customFeedbacksList.customFeedbacks.get(controlId)
				: undefined
			const parsedId = ParseControlId(controlId)
			return {
				kind: 'Custom feedback',
				name: customFeedback?.name || 'Unnamed custom feedback',
				link:
					parsedId?.type === 'custom-feedback'
						? { type: 'custom-feedback', customFeedbackId: parsedId.customFeedbackId }
						: null,
			}
		}
		case 'custom-element': {
			const customElement = isControlIdOfKind(controlId, 'custom-element')
				? stores.customElementsList.customElements.get(controlId)
				: undefined
			const parsedId = ParseControlId(controlId)
			return {
				kind: 'Custom element',
				name: customElement?.name || 'Unnamed custom element',
				link:
					parsedId?.type === 'custom-element'
						? { type: 'custom-element', customElementId: parsedId.customElementId }
						: null,
			}
		}
		case 'custom-preset': {
			const customPreset = isControlIdOfKind(controlId, 'custom-preset')
				? stores.customPresetsList.customPresets.get(controlId)
				: undefined
			const parsedId = ParseControlId(controlId)
			return {
				kind: 'Custom preset',
				name: customPreset?.name || 'Unnamed custom preset',
				link:
					parsedId?.type === 'custom-preset'
						? { type: 'custom-preset', customPresetId: parsedId.customPresetId }
						: null,
			}
		}
		case 'expression-variable':
		case 'page':
		case 'preset':
		case undefined:
			return { kind: 'Control', name: controlId, link: null }
		default:
			assertNever(kind)
			return { kind: 'Control', name: controlId, link: null }
	}
}
