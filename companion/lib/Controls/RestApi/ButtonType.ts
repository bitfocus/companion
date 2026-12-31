import z from 'zod'
import { assertNever } from '@companion-app/shared/Util.js'
import type { SomeControl } from '../IControlFragments.js'

/**
 * Name of a button type in the REST API. These are decoupled from the internal control types, so those can be
 * renamed without breaking the API.
 */
export const RestApiButtonTypeSchema = z
	.enum(['button', 'preset', 'reference', 'link', 'page-up', 'page-down', 'page-number', 'unknown'])
	.describe('Button type. More types may be added in future.')
	.meta({ id: 'ButtonType', example: 'button' })

export type RestApiButtonType = z.infer<typeof RestApiButtonTypeSchema>

/** The REST API name of the type of a button */
export function getRestApiButtonType(control: Pick<SomeControl, 'type'>): RestApiButtonType {
	switch (control.type) {
		case 'button-layered':
			return 'button'
		case 'preset-reference':
			return 'preset'
		case 'button-reference':
			return 'reference'
		case 'link-button':
			return 'link'
		case 'pageup':
			return 'page-up'
		case 'pagedown':
			return 'page-down'
		case 'pagenum':
			return 'page-number'
		// Not buttons, so never placed on a page
		case 'preset:button':
		case 'trigger':
		case 'expression-variable':
		case 'custom-action':
		case 'custom-feedback':
		case 'custom-element':
		case 'custom-preset':
		case 'page':
			return 'unknown'
		default:
			assertNever(control.type)
			return 'unknown'
	}
}
