import z from 'zod'
import type { OscMessage, OscMetaArgument } from '@companion-app/osc'
import { formatLocation, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import LogController from '../Log/Controller.js'
import { parseColorToNumber, rgb } from '../Resources/Util.js'
import { RegexRouter } from './RegexRouter.js'
import type { ServiceApi } from './ServiceApi.js'

const OSC_API_SURFACE_ID = 'osc'

/** The OSC argument values that can be a variable's value, or text */
const OscScalarValueSchema = z.union([z.string(), z.number(), z.boolean()])

/** A colour from separate r, g and b arguments, or a single colour, number or css colour string argument */
function parseOscColor(message: OscMessage): number | false {
	if (message.args.length === 3) {
		const r = oscArg(message, 0)?.value
		const g = oscArg(message, 1)?.value
		const b = oscArg(message, 2)?.value
		if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
			return rgb(r, g, b)
		}
		return false
	}

	const arg = oscArg(message, 0)
	if (arg?.type === 'r') return rgb(arg.value.r, arg.value.g, arg.value.b)
	return parseColorToNumber(arg?.value)
}

/** An argument, or undefined if it is missing or an array */
function oscArg(message: OscMessage, index: number): OscMetaArgument | undefined {
	const arg = message.args[index]
	return arg && !Array.isArray(arg) ? arg : undefined
}

/**
 * Class providing the OSC API.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 1.2.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class ServiceOscApi {
	readonly #logger = LogController.createLogger('Service/OscApi')

	readonly #serviceApi: ServiceApi
	readonly #userconfig: DataUserConfig

	/**
	 * Message router
	 */
	readonly #router: RegexRouter

	get router(): RegexRouter {
		return this.#router
	}

	constructor(serviceApi: ServiceApi, userconfig: DataUserConfig) {
		this.#serviceApi = serviceApi
		this.#userconfig = userconfig

		this.#router = new RegexRouter()

		this.#setupLegacyOscRoutes()
		this.#setupNewOscRoutes()
	}

	#isLegacyRouteAllowed(): boolean {
		return !!this.#userconfig.getKey('osc_legacy_api_enabled')
	}

	#setupLegacyOscRoutes(): void {
		this.#router.addPath('/press/bank/:page/:bank', (match: Record<string, string>, message: OscMessage) => {
			if (!this.#isLegacyRouteAllowed()) return

			const controlId = this.#serviceApi.getControlIdAtOldBankIndex(Number(match.page), Number(match.bank))
			if (!controlId) return

			if (oscArg(message, 0)?.type == 'i' && oscArg(message, 0)?.value == 1) {
				this.#logger.info(`Got /press/bank/ (press) for ${controlId}`)
				this.#serviceApi.pressControl(controlId, true, OSC_API_SURFACE_ID)
			} else if (oscArg(message, 0)?.type == 'i' && oscArg(message, 0)?.value == 0) {
				this.#logger.info(`Got /press/bank/ (release) for ${controlId}`)
				this.#serviceApi.pressControl(controlId, false, OSC_API_SURFACE_ID)
			} else {
				this.#logger.info(`Got /press/bank/ (trigger)${controlId}`)
				this.#serviceApi.pressControl(controlId, true, OSC_API_SURFACE_ID)

				setTimeout(() => {
					this.#logger.info(`Auto releasing /press/bank/ (trigger)${controlId}`)
					this.#serviceApi.pressControl(controlId, false, OSC_API_SURFACE_ID)
				}, 20)
			}
		})

		this.#router.addPath('/style/bgcolor/:page/:bank', (match: Record<string, string>, message: OscMessage) => {
			if (!this.#isLegacyRouteAllowed()) return

			if (message.args.length > 2) {
				const r = oscArg(message, 0)?.value
				const g = oscArg(message, 1)?.value
				const b = oscArg(message, 2)?.value
				if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
					const controlId = this.#serviceApi.getControlIdAtOldBankIndex(Number(match.page), Number(match.bank))
					if (!controlId) return

					const control = this.#serviceApi.getControl(controlId)
					if (control && control.setStyleFields) {
						this.#logger.info(`Got /style/bgcolor for ${controlId}`)
						control.setStyleFields({ bgcolor: Number(rgb(r, g, b)) })
					} else {
						this.#logger.info(`Got /style/bgcolor for unknown control: ${controlId}`)
					}
				}
			}
		})

		this.#router.addPath('/style/color/:page/:bank', (match: Record<string, string>, message: OscMessage) => {
			if (!this.#isLegacyRouteAllowed()) return

			if (message.args.length > 2) {
				const r = oscArg(message, 0)?.value
				const g = oscArg(message, 1)?.value
				const b = oscArg(message, 2)?.value
				if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
					const controlId = this.#serviceApi.getControlIdAtOldBankIndex(Number(match.page), Number(match.bank))
					if (!controlId) return

					const control = this.#serviceApi.getControl(controlId)
					if (control && control.setStyleFields) {
						this.#logger.info(`Got /style/color for ${controlId}`)
						control.setStyleFields({ color: Number(rgb(r, g, b)) })
					} else {
						this.#logger.info(`Got /style/color for unknown control: ${controlId}`)
					}
				}
			}
		})

		this.#router.addPath('/style/text/:page/:bank', (match: Record<string, string>, message: OscMessage) => {
			if (!this.#isLegacyRouteAllowed()) return

			if (message.args.length > 0) {
				const text = oscArg(message, 0)?.value
				if (typeof text === 'string') {
					const controlId = this.#serviceApi.getControlIdAtOldBankIndex(Number(match.page), Number(match.bank))
					if (!controlId) return

					const control = this.#serviceApi.getControl(controlId)
					if (control && control.setStyleFields) {
						this.#logger.info(`Got /style/text for ${controlId}`)
						control.setStyleFields({ text: text })
					} else {
						this.#logger.info(`Got /style/color for unknown control: ${controlId}`)
					}
				}
			}
		})

		this.#router.addPath('/rescan', (_match: Record<string, string>, _message: OscMessage) => {
			if (!this.#isLegacyRouteAllowed()) return

			this.#logger.info('Got /rescan 1')
			this.#serviceApi.triggerRescanForSurfaces().catch(() => {
				this.#logger.debug('Scan failed')
			})
		})
	}

	#setupNewOscRoutes() {
		// controls by location
		this.#router.addPath('/location/:page/:row/:column/press', this.#locationPress)
		this.#router.addPath('/location/:page/:row/:column/down', this.#locationDown)
		this.#router.addPath('/location/:page/:row/:column/up', this.#locationUp)
		this.#router.addPath('/location/:page/:row/:column/rotate-left', this.#locationRotateLeft)
		this.#router.addPath('/location/:page/:row/:column/rotate-right', this.#locationRotateRight)
		this.#router.addPath('/location/:page/:row/:column/step', this.#locationStep)

		this.#router.addPath('/location/:page/:row/:column/style/text', this.#locationSetStyleText)
		this.#router.addPath('/location/:page/:row/:column/style/color', this.#locationSetStyleColor)
		this.#router.addPath('/location/:page/:row/:column/style/bgcolor', this.#locationSetStyleBgcolor)

		// custom variables
		this.#router.addPath('/custom-variable/:name/value', this.#customVariableSetValue)

		// surfaces
		this.#router.addPath('/surfaces/rescan', this.#surfacesRescan)
	}

	/**
	 * Perform surfaces rescan
	 */
	#surfacesRescan = (): void => {
		this.#logger.info('Got OSC surface rescan')
		this.#serviceApi.triggerRescanForSurfaces().catch(() => {
			this.#logger.debug('Scan failed')
		})
	}

	/**
	 * Parse the location and controlId from a request
	 */
	#locationParse = (match: Record<string, string>): { location: ControlLocation; controlId: BankControlId | null } => {
		const location = {
			pageNumber: Number(match.page),
			row: Number(match.row),
			column: Number(match.column),
		}

		const controlId = this.#serviceApi.getControlIdAt(location)

		return {
			location,
			controlId,
		}
	}

	/**
	 * Perform control press
	 */
	#locationPress = (match: Record<string, string>, _message: OscMessage): void => {
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control press ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		this.#serviceApi.pressControl(controlId, true, 'osc')

		setTimeout(() => {
			this.#logger.info(`Auto releasing OSC control press ${formatLocation(location)} - ${controlId}`)

			this.#serviceApi.pressControl(controlId, false, 'osc')
		}, 20)
	}

	/**
	 * Perform control down
	 */
	#locationDown = (match: Record<string, string>, _message: OscMessage): void => {
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control down ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		this.#serviceApi.pressControl(controlId, true, 'osc')
	}

	/**
	 * Perform control up
	 */
	#locationUp = (match: Record<string, string>, _message: OscMessage): void => {
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control up ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		this.#serviceApi.pressControl(controlId, false, 'osc')
	}

	/**
	 * Perform control rotate left
	 */
	#locationRotateLeft = (match: Record<string, string>, _message: OscMessage): void => {
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control rotate left ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		this.#serviceApi.rotateControl(controlId, -1, 'osc')
	}

	/**
	 * Perform control rotate right
	 */
	#locationRotateRight = (match: Record<string, string>, _message: OscMessage): void => {
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control rotate right ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		this.#serviceApi.rotateControl(controlId, 1, 'osc')
	}

	/**
	 * Set control step
	 */
	#locationStep = (match: Record<string, string>, message: OscMessage): void => {
		if (message.args.length === 0) return

		const { location, controlId } = this.#locationParse(match)
		const step = Number(oscArg(message, 0)?.value)

		this.#logger.info(`Got OSC control step ${formatLocation(location)} - ${controlId} to ${step}`)
		if (!controlId) return

		const control = this.#serviceApi.getControl(controlId)
		if (!control || !control.setCurrentStep) {
			return
		}

		control.setCurrentStep(step)
	}

	/**
	 * Perform control style text change
	 */
	#locationSetStyleText = (match: Record<string, string>, message: OscMessage): void => {
		if (message.args.length === 0) return

		const text = OscScalarValueSchema.safeParse(oscArg(message, 0)?.value)
		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control set text ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		const control = this.#serviceApi.getControl(controlId)
		if (!control || !control.setStyleFields || !text.success) return

		control.setStyleFields({ text: String(text.data) })
	}

	/**
	 * Perform control style color change
	 */
	#locationSetStyleColor = (match: Record<string, string>, message: OscMessage): void => {
		if (message.args.length === 0) return

		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control set color ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		const control = this.#serviceApi.getControl(controlId)
		if (!control || !control.setStyleFields) return

		const color = parseOscColor(message)
		if (color !== false) {
			control.setStyleFields({ color })
		}
	}
	/**
	 * Perform control style bgcolor change
	 */
	#locationSetStyleBgcolor = (match: Record<string, string>, message: OscMessage): void => {
		if (message.args.length === 0) return

		const { location, controlId } = this.#locationParse(match)
		this.#logger.info(`Got OSC control set bgcolor ${formatLocation(location)} - ${controlId}`)
		if (!controlId) return

		const control = this.#serviceApi.getControl(controlId)
		if (!control || !control.setStyleFields) return

		const color = parseOscColor(message)
		if (color !== false) {
			control.setStyleFields({ bgcolor: color })
		}
	}

	/**
	 * Perform custom variable set value
	 */
	#customVariableSetValue = (match: Record<string, string>, message: OscMessage): void => {
		const variableName = match.name
		// Some argument types (blobs, 64-bit integers, time tags, colours, nil) aren't a variable value
		const variableValue = OscScalarValueSchema.safeParse(oscArg(message, 0)?.value)
		if (!variableValue.success) {
			this.#logger.debug(`Got OSC custom variable set value name "${variableName}" with an unusable value`)
			return
		}

		this.#logger.debug(`Got OSC custom variable set value name "${variableName}" to value "${variableValue.data}"`)

		this.#serviceApi.setCustomVariableValue(variableName, variableValue.data)
	}
}
