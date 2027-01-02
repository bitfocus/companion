import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ButtonsRestContext } from './ButtonsContext.js'

/** The surface a press or rotation from the REST API is made by */
export const REST_API_SURFACE_ID = 'rest-api'

/** How long a press is held before it is released, as the HTTP API does */
const PRESS_DURATION_MS = 20

/**
 * The buttons the REST API holds. It is one surface, so a newer press, hold or release of a button takes over from an
 * older one, and a button already held is not pressed again, which would restart its held actions.
 */
export class ButtonPresses {
	readonly #controlsController: ButtonsRestContext['controlsController']
	/** Each held button, with the timer which releases it, or null when it is held until released */
	readonly #held = new Map<SomeControlId, NodeJS.Timeout | null>()

	constructor(controlsController: ButtonsRestContext['controlsController']) {
		this.#controlsController = controlsController
	}

	/** Press a button, and release it shortly after */
	press(controlId: SomeControlId): void {
		this.#hold(
			controlId,
			setTimeout(() => this.release(controlId), PRESS_DURATION_MS)
		)
	}

	/** Press a button until it is released */
	down(controlId: SomeControlId): void {
		this.#hold(controlId, null)
	}

	release(controlId: SomeControlId): void {
		this.#clearTimer(controlId)
		this.#held.delete(controlId)
		this.#controlsController.pressControl(controlId, false, { surfaceId: REST_API_SURFACE_ID, pressEvents: null })
	}

	#hold(controlId: SomeControlId, releaseTimer: NodeJS.Timeout | null): void {
		this.#clearTimer(controlId)
		if (!this.#held.has(controlId)) {
			this.#controlsController.pressControl(controlId, true, { surfaceId: REST_API_SURFACE_ID, pressEvents: null })
		}
		this.#held.set(controlId, releaseTimer)
	}

	#clearTimer(controlId: SomeControlId): void {
		const timer = this.#held.get(controlId)
		if (timer) clearTimeout(timer)
	}
}
