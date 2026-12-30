/*
 * This file is part of the Companion project
 * Copyright (c) 2019 Bitfocus AS
 * Authors: Håkon Nessjøen <haakon@bitfocus.io>, William Viker <william@bitfocus.io>
 *
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for companion along with
 * this program.
 */
import { EventEmitter } from 'node:events'
import debounceFn from 'debounce-fn'
import type { JsonValue, ReadonlyDeep } from 'type-fest'
import {
	BANNED_PROPS,
	encodeSatelliteVariableValue,
	type SatelliteBitmapFormat,
	type SatelliteControlStylePreset,
	type SatelliteMessageArgs,
	type SatelliteSurfaceAppearance,
	type SatelliteSurfaceLayout,
	type SatelliteVariableEncoding,
} from '@companion-app/satellite-protocol'
import type {
	CompanionSurfaceConfigField,
	GridSize,
	SurfaceAppearanceDefinition,
	SurfaceSchemaLayoutDefinition,
} from '@companion-app/shared/Model/Surfaces.js'
import type { VariableValue } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { VARIABLE_UNKNOWN_VALUE } from '@companion-app/shared/Variables.js'
import type { SurfaceControlEvent } from '@companion-surface/base'
import type { ImageResult } from '../../Graphics/ImageResult.js'
import { GraphicsRenderer } from '../../Graphics/Renderer.js'
import LogController from '../../Log/Controller.js'
import { ImageWriteQueue } from '../../Resources/ImageWriteQueue.js'
import type { SatelliteSocketWrapper } from '../../Service/Satellite/SatelliteApi.js'
import { sendSatelliteStyleMessage } from '../../Service/Satellite/SatelliteRenderUtil.js'
import { BrightnessConfigField, OffsetConfigFields, RotationConfigField } from '../CommonConfigFields.js'
import { createSurfaceConfigPayload } from '../PluginConfigFields.js'
import type {
	DrawButtonItem,
	SurfaceExecuteExpressionFn,
	SurfacePanel,
	SurfacePanelEvents,
	SurfacePanelInfo,
} from '../Types.js'
import { convertPanelIndexToXY, convertXYToIndexForPanel } from '../Util.js'

export interface SatelliteDeviceInfo {
	connectionId: string
	deviceId: string
	serial: string
	serialIsUnique: boolean
	productName: string
	socket: SatelliteSocketWrapper
	gridSize: GridSize
	supportsBrightness: boolean
	transferVariables: SatelliteTransferableValue[]
	supportsLockedState: boolean

	surfaceManifestFromClient: boolean
	surfaceManifest: SatelliteSurfaceLayout

	configFields: CompanionSurfaceConfigField[] | undefined

	canChangePage: string | undefined

	/** The bitmap encoding (rgb/png/webp) this surface negotiated for button images */
	bitmapFormat: SatelliteBitmapFormat

	/** The encoding (string/json) this surface asked to receive output variable values in */
	variableEncoding: SatelliteVariableEncoding
	/** The CONTROL-EVENT types the client asked to receive */
	controlEvents?: readonly SurfaceControlEvent[]
	/** The DEFAULT_NAME from ADD-DEVICE, empty if it was sent blank, or null if it wasn't sent */
	defaultName: string | null
}
export interface SatelliteTransferableValue {
	id: string
	type: 'input' | 'output'
	name: string
	description: string | undefined
}
interface SatelliteInputVariableInfo {
	id: string
	lastValue: VariableValue
}
interface SatelliteOutputVariableInfo {
	id: string
	lastReferencedVariables: ReadonlySet<string> | null
	lastValue: JsonValue | undefined
	triggerUpdate?: () => void
}

function generateConfigFields(
	deviceInfo: SatelliteDeviceInfo,
	inputVariables: Record<string, SatelliteInputVariableInfo>,
	outputVariables: Record<string, SatelliteOutputVariableInfo>
): CompanionSurfaceConfigField[] {
	const fields: CompanionSurfaceConfigField[] = [...OffsetConfigFields]
	if (deviceInfo.supportsBrightness) {
		fields.push(BrightnessConfigField)
	}
	fields.push(RotationConfigField)

	if (deviceInfo.canChangePage) {
		fields.push({
			id: 'canChangePage',
			type: 'checkbox',
			label: deviceInfo.canChangePage,
			default: false,
		})
	}

	if (deviceInfo.configFields && deviceInfo.configFields.length > 0) {
		fields.push(...deviceInfo.configFields)
	}

	for (const variable of deviceInfo.transferVariables) {
		if (BANNED_PROPS.has(variable.id)) continue
		if (variable.type === 'input') {
			const id = `satellite_input_${variable.id}`
			fields.push({
				id,
				type: 'custom-variable',
				label: variable.name,
				tooltip: variable.description,
			})

			inputVariables[variable.id] = {
				id,
				lastValue: '',
			}
		} else if (variable.type === 'output') {
			const id = `satellite_output_${variable.id}`

			fields.push({
				id,
				type: 'expression',
				label: variable.name,
				tooltip: variable.description,
				allowInvalidValues: true,
			})

			outputVariables[variable.id] = {
				id,
				lastReferencedVariables: null,
				lastValue: undefined,
			}
		}
	}

	return fields
}

function formatSurfaceXy(x: number, y: number): string {
	return `${y}/${x}`
}

interface ResolvedControlDefinition {
	// The id as reported by the client
	id: string
	// The row as reported by the client
	row: number
	// The column as reported by the client
	column: number
	// The styles requested by the client
	style: SatelliteControlStylePreset
}

function resolveControlDefinitions(
	surfaceManifest: ReadonlyDeep<SatelliteSurfaceLayout>
): ReadonlyMap<string, ResolvedControlDefinition[]> {
	const controlStyles = new Map<string, ResolvedControlDefinition[]>()

	for (const [id, spec] of Object.entries(surfaceManifest.controls)) {
		const xy = formatSurfaceXy(spec.column, spec.row)
		let arr = controlStyles.get(xy)
		if (!arr) {
			arr = []
			controlStyles.set(xy, arr)
		}

		let style = surfaceManifest.stylePresets.default
		if (spec.stylePreset) {
			style = surfaceManifest.stylePresets[spec.stylePreset] || style
		}

		arr.push({
			id,
			row: spec.row,
			column: spec.column,
			style,
		})
	}

	return controlStyles
}

export class SurfaceIPSatellite extends EventEmitter<SurfacePanelEvents> implements SurfacePanel {
	readonly #logger = LogController.createLogger('Surface/IP/Satellite')

	readonly #executeExpression: SurfaceExecuteExpressionFn
	readonly #writeQueue: ImageWriteQueue<string, [ResolvedControlDefinition, DrawButtonItem]>

	#config: Record<string, any>
	readonly #hasDeviceConfigFields: boolean

	readonly surfaceManifestFromClient: boolean
	readonly #surfaceManifest: ReadonlyDeep<SatelliteSurfaceLayout>
	readonly #controlDefinitions: ReadonlyMap<string, ResolvedControlDefinition[]>
	readonly #supportsLockedState: boolean
	readonly #bitmapFormat: SatelliteBitmapFormat
	readonly #variableEncoding: SatelliteVariableEncoding
	readonly #controlEvents: readonly SurfaceControlEvent[]
	/** Whether the client sent DEFAULT_NAME, so understands DEVICE-NAME */
	readonly #reportsName: boolean

	readonly #inputVariables: Record<string, SatelliteInputVariableInfo> = {}
	readonly #outputVariables: Record<string, SatelliteOutputVariableInfo> = {}

	readonly info: SurfacePanelInfo
	readonly gridSize: GridSize
	readonly surfaceLayout: SurfaceSchemaLayoutDefinition
	// Satellite has no declared models for a surface to be one of
	readonly surfaceModelId: string | null = null
	readonly deviceId: string
	readonly socket: SatelliteSocketWrapper

	/** How to draw the face of the surface; null until the client describes one with DEVICE-APPEARANCE */
	surfaceAppearance: SurfaceAppearanceDefinition | null = null

	// Cache for generated lock images by dimension
	#lockImage: ImageResult | null = null

	constructor(deviceInfo: SatelliteDeviceInfo, surfaceId: string, executeExpression: SurfaceExecuteExpressionFn) {
		super()

		this.#executeExpression = executeExpression

		this.gridSize = deviceInfo.gridSize

		this.deviceId = deviceInfo.deviceId

		this.socket = deviceInfo.socket

		this.surfaceManifestFromClient = deviceInfo.surfaceManifestFromClient
		this.surfaceLayout = deviceInfo.surfaceManifest
		this.#surfaceManifest = deviceInfo.surfaceManifest
		this.#controlDefinitions = resolveControlDefinitions(deviceInfo.surfaceManifest)
		this.#supportsLockedState = deviceInfo.supportsLockedState
		this.#bitmapFormat = deviceInfo.bitmapFormat
		this.#variableEncoding = deviceInfo.variableEncoding
		this.#controlEvents = deviceInfo.controlEvents ?? []
		this.#reportsName = deviceInfo.defaultName !== null

		this.#hasDeviceConfigFields = (deviceInfo.configFields ?? []).some((f) => f.type !== 'static-text')

		this.info = {
			description: deviceInfo.productName,
			configFields: generateConfigFields(deviceInfo, this.#inputVariables, this.#outputVariables),
			surfaceId: surfaceId,
			location: deviceInfo.socket.remoteAddress ?? null,
			isRemote: true, // Satellite connections are always remote
			canChangePage: !!deviceInfo.canChangePage,
			supportsControlEvents: this.#controlEvents.length > 0,
			defaultName: deviceInfo.defaultName || undefined,
		}

		this.#logger.info(`Adding Satellite device "${this.deviceId}"`)
		this.#logger.debug(`Device info: ${JSON.stringify(deviceInfo)}`)

		this.#config = {
			rotation: 0,
			brightness: 100,
		}

		this.#writeQueue = new ImageWriteQueue(this.#logger, async (_id, controlDefinition, drawItem) => {
			try {
				await this.#sendDraw(controlDefinition, drawItem)
			} catch (e) {
				this.#logger.debug(`scale image failed: ${stringifyError(e)}`)
				this.emit('remove')
				return
			}
		})

		// Send all variables immediately
		for (const [name, outputVariable] of Object.entries(this.#outputVariables)) {
			this.#triggerOutputVariable(name, outputVariable)
		}
	}

	setLocked(locked: boolean, characterCount: number): void {
		if (this.#supportsLockedState) {
			this.#logger.silly(`locked: ${locked} - ${characterCount}`)
			if (this.socket !== undefined) {
				let rotation = 0
				switch (this.#config.rotation) {
					case 'surface-90':
					case -90:
						rotation = -90
						break
					case 'surface180':
					case 180:
						rotation = 180
						break
					case 'surface90':
					case 90:
						rotation = 90
						break
				}
				this.socket.sendMessage('LOCKED-STATE', null, this.deviceId, {
					LOCKED: locked,
					CHARACTER_COUNT: characterCount,
					ROTATION: rotation,
				})
			}
		} else {
			// Clear the deck to blank anything we won't be drawing to
			this.clearDeck()

			if (!locked) return

			// Iterate through all controls and draw lock icons/text
			for (const definitions of this.#controlDefinitions.values()) {
				for (const definition of definitions) {
					// Queue the draw
					this.#writeQueue.queue(definition.id, definition, {
						x: definition.column,
						y: definition.row,
						defaultRender: this.#getLockImage(),
						location: null,
					})
				}
			}
		}
	}

	/**
	 * Get or generate a lock icon image for a given size
	 */
	#getLockImage(): ImageResult {
		if (!this.#lockImage) this.#lockImage = GraphicsRenderer.drawLockIcon()

		return this.#lockImage
	}

	#closed = false

	quit(): void {
		this.#closed = true
	}

	/**
	 * Tell the client about an event on the control(s) at this position
	 */
	controlEvent(x: number, y: number, event: SurfaceControlEvent): void {
		// A reconnecting client gets a new panel, so a press that started on this one must not reach it
		if (this.#closed || !this.#controlEvents.includes(event) || !this.socket) return

		const definitions = this.#controlDefinitions.get(formatSurfaceXy(x, y))
		if (!definitions) return

		for (const definition of definitions) {
			const params: SatelliteMessageArgs = { EVENT: event }
			if (!this.surfaceManifestFromClient) {
				const keyIndex = convertXYToIndexForPanel(definition.column, definition.row, this.gridSize)
				if (keyIndex === null) continue

				params['KEY'] = keyIndex
			} else {
				params['CONTROLID'] = definition.id
			}

			try {
				this.socket.sendMessage('CONTROL-EVENT', null, this.deviceId, params)
			} catch (e) {
				this.#logger.debug(`Control event failed: ${stringifyError(e)}`)
			}
		}
	}

	/**
	 * Draw a button
	 */
	async #sendDraw(controlDefinition: ResolvedControlDefinition, drawItem: DrawButtonItem): Promise<void> {
		if (!this.socket) return

		const params: SatelliteMessageArgs = {}

		// Include the global identifier depending on the mode
		if (!this.surfaceManifestFromClient) {
			const keyIndex = convertXYToIndexForPanel(controlDefinition.column, controlDefinition.row, this.gridSize)
			if (keyIndex === null) return

			params['KEY'] = keyIndex
		} else {
			params['CONTROLID'] = controlDefinition.id
		}

		if (drawItem.location) {
			params['LOCATION'] = `${drawItem.location.pageNumber}/${drawItem.location.row}/${drawItem.location.column}`
		}

		await sendSatelliteStyleMessage(
			this.socket,
			'KEY-STATE',
			this.deviceId,
			params,
			drawItem.defaultRender,
			controlDefinition.style,
			this.#config.rotation,
			this.#bitmapFormat
		)
	}

	/**
	 * parses a received key parameter
	 * @param key either as key number in legacy format starting at 0 or in row/column format starting at 0/0 top left
	 * @returns local key position in [x,y] format or null if input is not valid
	 */
	parseKeyParam(key: string): [x: number, y: number] | null {
		const keynum = Number(key)
		const keyParse = key.match(/^\+?(\d+)\/\+?(\d+)$/)

		if (
			Array.isArray(keyParse) &&
			Number(keyParse[1]) < this.gridSize.rows &&
			Number(keyParse[2]) < this.gridSize.columns
		) {
			return [Number(keyParse[2]), Number(keyParse[1])]
		} else if (!isNaN(keynum) && keynum < this.gridSize.columns * this.gridSize.rows && keynum >= 0) {
			return convertPanelIndexToXY(Number(key), this.gridSize)
		} else {
			return null
		}
	}

	/**
	 * Draw a button
	 */
	draw(item: DrawButtonItem): void {
		const definitions = this.#controlDefinitions.get(formatSurfaceXy(item.x, item.y))
		if (!definitions) return

		for (const definition of definitions) {
			this.#writeQueue.queue(definition.id, definition, item)
		}
	}

	/**
	 * Produce a click event
	 */
	doButton(column: number, row: number, state: boolean): void {
		this.emit('click', column, row, state)
	}
	doButtonFromId(controlId: string, state: boolean): boolean {
		const controlManifest = this.#surfaceManifest.controls[controlId]
		if (!controlManifest) return false

		this.emit('click', controlManifest.column, controlManifest.row, state)
		return true
	}

	doPincodeKey(pincodeKey: number): void {
		this.emit('pincodeKey', pincodeKey)
	}

	doChangePage(forward: boolean): void {
		if (!this.info.canChangePage || !this.#config.canChangePage) return
		this.emit('changePage', forward)
	}

	/**
	 * Produce a rotation event
	 * @param delta Signed rotation amount - sign is the direction, magnitude is the number of steps
	 */
	doRotate(column: number, row: number, delta: number): void {
		this.emit('rotate', column, row, delta)
	}
	doRotateFromId(controlId: string, delta: number): boolean {
		const controlManifest = this.#surfaceManifest.controls[controlId]
		if (!controlManifest) return false

		this.emit('rotate', controlManifest.column, controlManifest.row, delta)
		return true
	}

	/**
	 * Set the value of a variable from this surface
	 */
	setVariableValue(variableName: string, variableValue: VariableValue): void {
		const inputVariableInfo = this.#inputVariables[variableName]
		if (!inputVariableInfo) return // Not known

		inputVariableInfo.lastValue = variableValue

		const targetCustomVariable = this.#config[inputVariableInfo.id]
		if (!targetCustomVariable) return // Not configured

		this.emit('setCustomVariable', targetCustomVariable, variableValue)
	}

	clearDeck(): void {
		this.#logger.silly('elgato.prototype.clearDeck()')
		if (this.socket !== undefined) {
			this.socket.sendMessage('KEYS-CLEAR', null, this.deviceId, {})
		} else {
			this.#logger.debug('trying to emit to nonexistent socket: ', this.deviceId)
		}
	}

	/**
	 * Propagate variable changes
	 */
	onVariablesChanged(allChangedVariables: ReadonlySet<string>): void {
		for (const [name, outputVariable] of Object.entries(this.#outputVariables)) {
			if (!outputVariable.lastReferencedVariables) continue

			if (outputVariable.lastReferencedVariables.isDisjointFrom(allChangedVariables)) continue

			// There is a change, recalculate and send the value
			this.#triggerOutputVariable(name, outputVariable)
		}
	}

	#triggerOutputVariable(name: string, outputVariable: SatelliteOutputVariableInfo): void {
		if (!outputVariable.triggerUpdate)
			outputVariable.triggerUpdate = debounceFn(
				() => {
					let expressionResult: VariableValue | undefined = VARIABLE_UNKNOWN_VALUE

					const expressionText = this.#config[outputVariable.id]
					const parseResult = this.#executeExpression(expressionText ?? '', this.info.surfaceId)
					if (parseResult.ok) {
						expressionResult = parseResult.value
					} else {
						this.#logger.error(`expression parse error: ${parseResult.error}`)
						expressionResult = VARIABLE_UNKNOWN_VALUE
					}

					outputVariable.lastReferencedVariables = parseResult.variableIds.size > 0 ? parseResult.variableIds : null

					// Only send if the value has changed
					if (outputVariable.lastValue === expressionResult) return
					outputVariable.lastValue = expressionResult

					if (this.socket !== undefined) {
						const encodedValue = encodeSatelliteVariableValue(expressionResult, this.#variableEncoding)
						this.socket.sendMessage('VARIABLE-VALUE', null, this.deviceId, {
							VARIABLE: name,
							VALUE: Buffer.from(encodedValue).toString('base64'),
							// Only sent when opted in, as older clients don't know the param
							...(this.#variableEncoding === 'json' ? { ENCODING: 'json' } : {}),
						})
					} else {
						this.#logger.debug('trying to emit to nonexistent socket: ', this.deviceId)
					}
				},
				{
					before: false,
					after: true,
					wait: 5,
					maxWait: 20,
				}
			)

		outputVariable.triggerUpdate()
	}

	/**
	 * Process the information from the GUI and what is saved in database
	 * @returns false when nothing happens
	 */
	setConfig(config: Record<string, any>, force = false): void {
		if ((force || this.#config.brightness != config.brightness) && config.brightness !== undefined) {
			this.#setBrightness(config.brightness)
		}

		// Check if the variable name of the input variable has changed
		for (const inputVariable of Object.values(this.#inputVariables)) {
			if (config[inputVariable.id] && (force || this.#config[inputVariable.id] !== config[inputVariable.id])) {
				this.emit('setCustomVariable', config[inputVariable.id], inputVariable.lastValue)
			}
		}

		this.#config = config

		if (this.#hasDeviceConfigFields) {
			this.#sendDeviceConfig()
		}
	}

	#sendDeviceConfig(): void {
		const configValues = createSurfaceConfigPayload(this.info.configFields, this.#config)
		const encoded = Buffer.from(JSON.stringify(configValues)).toString('base64')
		this.socket.sendMessage('DEVICE-CONFIG', null, this.deviceId, { CONFIG: encoded })
	}

	setName(name: string): void {
		if (!this.#reportsName || this.#closed) return

		try {
			// A newline can't be sent, and the name is shown on one line anyway
			this.socket.sendMessage('DEVICE-NAME', null, this.deviceId, { NAME: name.replace(/[\r\n]+/g, ' ') })
		} catch (e) {
			this.#logger.debug(`Sending name failed: ${stringifyError(e)}`)
		}
	}

	updateAppearance(appearance: SatelliteSurfaceAppearance): void {
		this.surfaceAppearance = appearance
		this.emit('resized')
	}

	updateFirmwareUpdateInfo(firmwareUpdateUrl: string | null): void {
		this.info.hasFirmwareUpdates = firmwareUpdateUrl ? { updaterDownloadUrl: firmwareUpdateUrl } : undefined
		this.emit('firmwareUpdateInfo')
	}

	/**
	 * Set the brightness
	 * @param value 0-100
	 */
	#setBrightness(value: number): void {
		this.#logger.silly('brightness: ' + value)
		if (this.socket !== undefined) {
			this.socket.sendMessage('BRIGHTNESS', null, this.deviceId, {
				VALUE: value,
			})
		}
	}
}
