import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { faArrowDownShortWide, faSitemap } from '@fortawesome/free-solid-svg-icons'
import { createContext } from 'react'
import { ChildExecutionModeSchema, type ActionExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import type { ExpressionableOptionsObject, SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'

interface ExecutionModeInfo {
	description: string
	icon: IconDefinition
}

/** How each execution mode is shown */
export const EXECUTION_MODES: Record<ActionExecutionMode, ExecutionModeInfo> = {
	concurrent: {
		description: 'Start every action at once. A wait still holds back the actions after it',
		icon: faSitemap,
	},
	sequential: {
		description:
			'Start each action once the one before it has finished. An action which does not say when it finishes is taken to finish at once',
		icon: faArrowDownShortWide,
	},
}

/** The mode the actions at this point of an entity list run in, or null when they aren't actions */
export const ExecutionModeContext = createContext<ActionExecutionMode | null>(null)

/**
 * The mode the actions in an entity's child groups run in: the one its execution mode field sets, or else the mode
 * the entity itself runs in
 * @param fields The fields of the entity's definition
 * @param options The entity's option values
 * @param inherited The mode the entity runs in, or null when it isn't known
 * @returns The mode, or null when it isn't known
 */
export function getChildExecutionMode(
	fields: SomeCompanionInputField[],
	options: ExpressionableOptionsObject,
	inherited: ActionExecutionMode | null
): ActionExecutionMode | null {
	const field = fields.find((f) => f.type === 'internal:execution_mode')
	if (!field) return inherited

	const raw = options[field.id]
	// As the runtime reads it: an expression only when the field allows them, and then its mode isn't known here
	if (raw?.isExpression && !field.disableAutoExpression) return null
	const mode = ChildExecutionModeSchema.safeParse(raw ? raw.value : field.default)
	if (!mode.success || mode.data === 'inherit') return inherited
	return mode.data
}
