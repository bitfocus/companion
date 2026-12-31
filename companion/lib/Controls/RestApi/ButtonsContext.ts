import type { JsonValue } from 'type-fest'
import z from 'zod'
import { ParseControlId, validateActionSetId } from '@companion-app/shared/ControlId.js'
import type { ActionSetId } from '@companion-app/shared/Model/ActionModel.js'
import type { LayeredButtonOptions } from '@companion-app/shared/Model/ButtonModel.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { DataUserConfig } from '../../Data/UserConfig.js'
import type { InstanceDefinitions } from '../../Instance/Definitions.js'
import type { Logger } from '../../Log/Controller.js'
import type { IPageStore } from '../../Page/Store.js'
import { RestApiError } from '../../Service/RestApi/errors.js'
import { ErrorResponseSchema } from '../../Service/RestApi/schemas/common.js'
import { createRestEndpointSpecFactory } from '../../Service/RestApi/typedRoute.js'
import type { ControlsController } from '../Controller.js'
import type { ElementTreeEditor } from '../ControlTypes/Button/ElementTreeEditor.js'
import type { ControlActionSetAndStepsEditor } from '../Entities/ControlActionSetAndStepsManager.js'
import type { EditableEntityListPool } from '../Entities/EntityListPoolEditingMixin.js'
import type { ControlWithLayeredStyle, ControlWithOptions, SomeControl } from '../IControlFragments.js'
import type { ButtonPresses } from './ButtonPresses.js'

export const BUTTONS_API_BASE_PATH = '/buttons/v1'
export const BUTTONS_API_TAGS = ['Buttons']

export type ButtonsRestContext = {
	logger: Logger
	controls: Pick<Map<string, SomeControl>, 'get'>
	controlsController: Pick<
		ControlsController,
		'createButtonControl' | 'deleteControl' | 'pressControl' | 'rotateControl'
	>
	pageStore: IPageStore
	definitions: InstanceDefinitions
	userconfig: Pick<DataUserConfig, 'getKey'>
}

/** What an endpoint is given: the context, and what the router keeps between requests */
export type ButtonsEndpointContext = ButtonsRestContext & { presses: ButtonPresses }

export const defineButtonsEndpointSpec = createRestEndpointSpecFactory<ButtonsEndpointContext>()

export const ACTION_SET_ID_DESCRIPTION =
	'Action set id: "down" for when the button is pressed, "up" for when it is released, "rotate-left" and "rotate-right" for when it is rotated, or a number of milliseconds for when it is held that long.'

export const controlIdParam = z.object({
	controlId: z
		.string()
		.describe('Control id of the button, as returned by the page or button endpoints.')
		.meta({ example: 'bank:4kZ3cS6pXyIb2xUuDqQvH' }),
})

export const elementParams = controlIdParam.extend({
	elementId: z.string().describe('Id of the style element.').meta({ example: 'text0' }),
})

export const stepParams = controlIdParam.extend({
	stepId: z.string().describe('Step id. A button starts with step "0".').meta({ example: '0' }),
})

export const actionSetParams = stepParams.extend({
	setId: z.string().describe(ACTION_SET_ID_DESCRIPTION).meta({ example: 'down' }),
})

export const actionSetEntityParams = actionSetParams.extend({
	entityId: z
		.string()
		.describe('Id of the action, or of a condition inside an action.')
		.meta({ example: 'Ys0bqVZ1kKUlH2hSmmT6m' }),
})

/**
 * The query to place something next to a sibling
 * @param noun what is placed
 * @param start where it goes before its first sibling, as the end of a sentence
 * @param end where it goes with neither
 */
export function insertPositionQueryShape(
	noun: string,
	start: string,
	end: string
): { afterId: z.ZodOptional<z.ZodString>; beforeId: z.ZodOptional<z.ZodString> } {
	return {
		afterId: z
			.string()
			.optional()
			.describe(`Place it right after this ${noun}, which must be in the same group. Not with \`beforeId\`.`),
		beforeId: z
			.string()
			.optional()
			.describe(
				`Place it right before this ${noun}, which must be in the same group, such as the first to place it ${start}. Not with \`afterId\`. With neither, it goes ${end}.`
			),
	}
}

/** Where to place something next to its siblings, from the query */
export function getInsertPosition(query: {
	afterId?: string
	beforeId?: string
}): { afterId: string } | { beforeId: string } | null {
	if (query.afterId !== undefined && query.beforeId !== undefined) {
		throw RestApiError.badRequest('Only one of `afterId` and `beforeId` can be given')
	}
	if (query.afterId !== undefined) return { afterId: query.afterId }
	if (query.beforeId !== undefined) return { beforeId: query.beforeId }
	return null
}

/** The id of an action set in the API. They are decoupled from the internal ids, so those can be renamed */
export function toApiActionSetId(setId: ActionSetId): string {
	if (typeof setId === 'number') return String(setId)
	switch (setId) {
		case 'down':
			return 'down'
		case 'up':
			return 'up'
		case 'rotate_left':
			return 'rotate-left'
		case 'rotate_right':
			return 'rotate-right'
		default:
			assertNever(setId)
			throw new Error(`Unknown action set: ${String(setId)}`)
	}
}

/** The action set an id from the API is for, or null if it is not one */
export function fromApiActionSetId(setId: string): ActionSetId | null {
	switch (setId) {
		case 'down':
			return 'down'
		case 'up':
			return 'up'
		case 'rotate-left':
			return 'rotate_left'
		case 'rotate-right':
			return 'rotate_right'
	}

	// A held set, by its duration. Only as the API writes it, so each set has one id
	const duration = validateActionSetId(setId)
	return typeof duration === 'number' && toApiActionSetId(duration) === setId ? duration : null
}

/**
 * The button with a control id. Other kinds of control, such as triggers, are not found. Which parts of a button
 * can be read or changed is up to what the control supports, not its type
 */
export function getButton(controls: ButtonsRestContext['controls'], controlId: string): SomeControl {
	const control = controls.get(controlId)
	if (!control || ParseControlId(control.controlId)?.type !== 'bank') throw RestApiError.notFound('Button not found')
	return control
}

/** The entities of a button, if they can be changed */
export function getEditableEntities(control: SomeControl): EditableEntityListPool | null {
	if (control.supportsEntities && control.entities.isEditable) return control.entities
	return null
}

/** The steps and action sets of a button, if they can be changed. A button only shows them when they can be */
export function getEditableSteps(control: SomeControl): ControlActionSetAndStepsEditor | null {
	if (control.supportsActionSets && control.actionSets.isEditable) return control.actionSets
	return null
}

/** The options of a normal button. A button only shows them when it is one, as other types have other options */
export function getEditableButtonOptions(control: SomeControl): ControlWithOptions<LayeredButtonOptions> | null {
	if (control.type !== 'button-layered' || !control.supportsOptions) return null
	// The control of a normal button has these options
	return control as unknown as ControlWithOptions<LayeredButtonOptions>
}

/** The style elements of a button, if they can be changed. A button only shows them when they can be */
export function getEditableElementTree(
	control: SomeControl
): { control: ControlWithLayeredStyle; elementTree: ElementTreeEditor } | null {
	if (!control.supportsLayeredStyle || !control.elementTree || !getEditableEntities(control)) return null
	return { control, elementTree: control.elementTree }
}

/** A value that is either fixed, or an expression evaluated when it is used */
export const ExpressionOrValueSchema = z
	.union([
		z
			.object({
				isExpression: z.literal(false).describe('A fixed value.'),
				value: z.unknown().optional().describe('The value. Its type depends on the option. Left out when unset.'),
			})
			.strict(),
		z
			.object({
				isExpression: z.literal(true).describe('An expression, evaluated each time the value is used.'),
				value: z.string().describe('The expression.'),
			})
			.strict(),
	])
	.meta({ id: 'ExpressionOrValue', example: { isExpression: false, value: 'Camera 1' } })

/** An option value as the API sends it. A value left unset has no `value` */
export type ExpressionOrValueResponse = z.infer<typeof ExpressionOrValueSchema>

export const OptionValuesSchema = z.record(z.string(), ExpressionOrValueSchema)

/** The JSON body was parsed into these, so the unknown values are JSON */
/** One value, as {@link asOptionValues} reads many */
export function asExpressionOrValue(value: ExpressionOrValueResponse): ExpressionOrValue<JsonValue | undefined> {
	return value as ExpressionOrValue<JsonValue | undefined>
}

export function asOptionValues(
	values: z.infer<typeof OptionValuesSchema>
): Record<string, ExpressionOrValue<JsonValue | undefined>> {
	return values as Record<string, ExpressionOrValue<JsonValue | undefined>>
}

export const conflictResponse = {
	409: {
		description: 'This part of the button can not be changed',
		content: { 'application/json': { schema: ErrorResponseSchema } },
	},
}

export const unprocessableResponse = {
	422: {
		description: 'Invalid values, or something the request refers to does not exist',
		content: { 'application/json': { schema: ErrorResponseSchema } },
	},
}
