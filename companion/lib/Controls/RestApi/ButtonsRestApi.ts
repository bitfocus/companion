import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi'
import Express from 'express'
import { mountRestEndpoint, registerRestEndpoint, type RestEndpointSpec } from '../../Service/RestApi/typedRoute.js'
import { buttonEndpointSpecs } from './ButtonEndpoints.js'
import { ButtonPresses } from './ButtonPresses.js'
import { BUTTONS_API_BASE_PATH, type ButtonsEndpointContext, type ButtonsRestContext } from './ButtonsContext.js'
import { entityListEndpointSpecs } from './EntityListEndpoints.js'
import { stepEndpointSpecs } from './StepEndpoints.js'
import { styleEndpointSpecs } from './StyleEndpoints.js'

/** Every endpoint. Each is for a part of a button, which the button may or may not have */
const allEndpointSpecs: RestEndpointSpec<ButtonsEndpointContext>[] = [
	...buttonEndpointSpecs,
	...styleEndpointSpecs,
	...stepEndpointSpecs,
	...entityListEndpointSpecs,
]

/**
 * Create the router for /api/v2/buttons/v1
 */
export function createButtonsRestApiRouter(context: ButtonsRestContext): Express.Router {
	const router = Express.Router()
	const buttonsRouter = Express.Router()
	const buttonsContext: ButtonsEndpointContext = {
		...context,
		logger: context.logger.child({ source: 'buttons/v1' }),
		presses: new ButtonPresses(context.controlsController),
	}

	for (const endpointSpec of allEndpointSpecs) {
		mountRestEndpoint(buttonsRouter, endpointSpec.createEndpoint(buttonsContext))
	}

	router.use(BUTTONS_API_BASE_PATH, buttonsRouter)
	return router
}

/**
 * Register all /buttons paths in the OpenAPI registry.
 */
export function registerButtonPaths(registry: OpenAPIRegistry): void {
	for (const endpointSpec of allEndpointSpecs) {
		registerRestEndpoint(registry, BUTTONS_API_BASE_PATH, endpointSpec.contract)
	}
}
