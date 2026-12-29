/*
 * This file is part of the Companion project
 * Copyright (c) 2018 Bitfocus AS
 * Authors: William Viker <william@bitfocus.io>, Håkon Nessjøen <haakon@bitfocus.io>
 *
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for companion along with
 * this program.
 *
 */

import { EventEmitter } from 'node:events'
import debounceFn from 'debounce-fn'
import isEqual from 'fast-deep-equal'
import type { EmulatorConfig, EmulatorImage, EmulatorLockedState } from '@companion-app/shared/Model/Common.js'
import type {
	CompanionSurfaceConfigField,
	GridSize,
	SurfaceAppearanceDefinition,
	SurfaceSchemaLayoutDefinition,
} from '@companion-app/shared/Model/Surfaces.js'
import { PREVIEW_RENDER_SIZE, type ImageResult } from '../../Graphics/ImageResult.js'
import LogController from '../../Log/Controller.js'
import { ImageWriteQueue } from '../../Resources/ImageWriteQueue.js'
import { OffsetConfigFields, RotationConfigField } from '../CommonConfigFields.js'
import { buildGridSurfaceLayout } from '../LayoutSummary.js'
import type { DrawButtonItem, SurfacePanel, SurfacePanelEvents, SurfacePanelInfo } from '../Types.js'

export function EmulatorRoom(id: string): string {
	return `emulator:${id}`
}

const DefaultConfig: EmulatorConfig = {
	emulator_keyboard_grid_enable: true,
	emulator_control_enable: false,
	emulator_key_mappings: [],
	emulator_prompt_fullscreen: false,

	emulator_columns: 8,
	emulator_rows: 4,
}

const configFields: CompanionSurfaceConfigField[] = [
	{
		id: 'emulator_rows',
		type: 'number',
		label: 'Row count',
		default: DefaultConfig.emulator_rows,
		min: 1,
		step: 1,
		max: 100,
	},
	{
		id: 'emulator_columns',
		type: 'number',
		label: 'Column count',
		default: DefaultConfig.emulator_columns,
		min: 1,
		step: 1,
		max: 100,
	},
	...OffsetConfigFields,
	RotationConfigField,
	{
		id: 'emulator_keyboard_grid_enable',
		type: 'checkbox',
		label: 'Enable keyboard grid',
		tooltip: 'Press the buttons of the top four rows with the keys 1–0, Q–P, A–; and Z–/',
		default: DefaultConfig.emulator_keyboard_grid_enable,
	},
	{
		id: 'emulator_control_enable',
		type: 'checkbox',
		label: 'Enable support for Logitech R400/Mastercue/DSan',
		default: DefaultConfig.emulator_control_enable,
	},
	{
		id: 'emulator_key_mappings',
		type: 'internal:table',
		label: 'Custom key mappings',
		tooltip: 'Press a button with a key. These take priority over the keyboard grid and the remotes above',
		default: [],
		columns: [
			{ id: 'code', type: 'internal:keyboard-key', label: 'Key', default: null },
			{ id: 'row', type: 'number', label: 'Row', min: 0, max: 99, step: 1, default: 0 },
			{ id: 'column', type: 'number', label: 'Column', min: 0, max: 99, step: 1, default: 0 },
		],
	},
	{
		id: 'emulator_prompt_fullscreen',
		type: 'checkbox',
		label: 'Prompt to enter fullscreen',
		default: DefaultConfig.emulator_prompt_fullscreen,
	},
]

export type EmulatorUpdateEvents = {
	emulatorConfig: [id: string, diff: EmulatorConfig | null]
	emulatorImages: [id: string, images: EmulatorImage[], clearCache: boolean]
	emulatorLocked: [id: string, lockedState: EmulatorLockedState | false]
}

function getCacheKey(x: number, y: number): string {
	return `${x}/${y}`
}

export class SurfaceIPElgatoEmulator extends EventEmitter<SurfacePanelEvents> implements SurfacePanel {
	readonly #logger = LogController.createLogger('Surface/IP/ElgatoEmulator')

	readonly #emulatorId: string

	readonly #events: Pick<EventEmitter<EmulatorUpdateEvents>, 'emit' | 'listenerCount'>

	#lastSentConfigJson: EmulatorConfig = structuredClone(DefaultConfig)

	#lastLockedState: EmulatorLockedState | false = false

	readonly #pendingBufferUpdates = new Map<string, [x: number, y: number, buffer: string | false]>()

	#imageCache = new Map<string, ImageResult>()

	readonly #drawQueue: ImageWriteQueue<string, [DrawButtonItem]>

	readonly info: SurfacePanelInfo

	#emitChanged = debounceFn(
		() => {
			if (this.#pendingBufferUpdates.size > 0) {
				const newImages: EmulatorImage[] = []
				for (const [x, y, buffer] of this.#pendingBufferUpdates.values()) {
					newImages.push({ x, y, buffer })
				}

				this.#pendingBufferUpdates.clear()

				if (this.#events.listenerCount('emulatorImages') > 0) {
					this.#events.emit('emulatorImages', this.#emulatorId, newImages, false)
				}
			}
		},
		{
			wait: 5,
			maxWait: 50,
			before: false,
			after: true,
		}
	)

	constructor(events: Pick<EventEmitter<EmulatorUpdateEvents>, 'emit' | 'listenerCount'>, emulatorId: string) {
		super()

		this.#events = events
		this.#emulatorId = emulatorId

		this.info = {
			description: 'Emulator',
			configFields: configFields,
			surfaceId: `emulator:${emulatorId}`,
			location: null,
			isRemote: false, // Emulators are virtual local surfaces
		}

		this.#logger.debug('Adding Elgato Streamdeck Emulator')

		this.#drawQueue = new ImageWriteQueue(this.#logger, async (key: string, item: DrawButtonItem) => {
			if (this.#events.listenerCount('emulatorImages') === 0) return

			const dataUrl = await item.defaultRender.drawNativeEncoded(PREVIEW_RENDER_SIZE, PREVIEW_RENDER_SIZE, null, 'png')
			if (this.#imageCache.get(key) !== item.defaultRender) return // Discard render if the cache has already moved on
			if (!dataUrl) {
				this.#logger.debug('draw call had no data-url')
				return
			}
			this.#queueImageUpdate(key, item.x, item.y, dataUrl)
		})
	}

	/**
	 * Queue an image to be sent to connected clients.
	 * Skipped when none are connected, as a client connecting later gets the full set from latestImages()
	 */
	#queueImageUpdate(key: string, x: number, y: number, buffer: string | false): void {
		if (this.#events.listenerCount('emulatorImages') === 0) return

		this.#pendingBufferUpdates.set(key, [x, y, buffer])
		this.#emitChanged()
	}

	get gridSize(): GridSize {
		return {
			columns: this.#lastSentConfigJson?.emulator_columns || 8,
			rows: this.#lastSentConfigJson?.emulator_rows || 4,
		}
	}

	get surfaceLayout(): SurfaceSchemaLayoutDefinition {
		// The emulator draws every button itself, at the same size the button preview images are rendered at
		return buildGridSurfaceLayout(this.gridSize, { w: PREVIEW_RENDER_SIZE, h: PREVIEW_RENDER_SIZE })
	}

	// The emulator's face is its plain grid, derived from the layout
	get surfaceAppearance(): SurfaceAppearanceDefinition | null {
		return null
	}

	// Not a model any module declares
	get surfaceModelId(): string | null {
		return null
	}

	latestConfig(): EmulatorConfig {
		return this.#lastSentConfigJson
	}

	async latestImages(): Promise<EmulatorImage[]> {
		const images: EmulatorImage[] = []

		for (let y = 0; y < this.gridSize.rows; y++) {
			for (let x = 0; x < this.gridSize.columns; x++) {
				const key = getCacheKey(x, y)
				const render = this.#imageCache.get(key)
				images.push({
					x,
					y,
					buffer: render
						? await render.drawNativeEncoded(PREVIEW_RENDER_SIZE, PREVIEW_RENDER_SIZE, null, 'png')
						: false,
				})
			}
		}

		return images
	}

	lockedState(): EmulatorLockedState | false {
		return this.#lastLockedState
	}

	/**
	 * Process the information from the GUI and what is saved in database
	 */
	setConfig(config: EmulatorConfig, _force = false): void {
		// Populate some defaults
		if (!config.emulator_columns) config.emulator_columns = DefaultConfig.emulator_columns
		if (!config.emulator_rows) config.emulator_rows = DefaultConfig.emulator_rows

		// Send config to clients
		if (this.#events.listenerCount('emulatorConfig') > 0) {
			if (!isEqual(this.#lastSentConfigJson, config)) {
				this.#events.emit('emulatorConfig', this.#emulatorId, config)
			}
		}

		// Handle resize
		const oldSize = this.gridSize
		if (config.emulator_columns !== oldSize.columns || config.emulator_rows !== oldSize.rows) {
			// Cells within the new size are about to be redrawn, so only those outside it need clearing
			for (let y = 0; y < oldSize.rows; y++) {
				for (let x = 0; x < oldSize.columns; x++) {
					if (x < config.emulator_columns && y < config.emulator_rows) continue

					const key = getCacheKey(x, y)
					this.#imageCache.delete(key)
					this.#queueImageUpdate(key, x, y, false)
				}
			}

			setImmediate(() => {
				// Trigger the redraw after this call has completed
				this.emit('resized')
			})
		}

		this.#lastSentConfigJson = structuredClone(config)
	}

	setLocked(locked: boolean, characterCount: number): void {
		if (locked) {
			this.#lastLockedState = { characterCount }
		} else {
			this.#lastLockedState = false
		}

		// Clear the deck when locking
		this.clearDeck()

		if (this.#events.listenerCount('emulatorLocked') > 0) {
			this.#events.emit('emulatorLocked', this.#emulatorId, this.#lastLockedState)
		}
	}

	quit(): void {}

	/**
	 * Draw a button
	 */
	draw(item: DrawButtonItem): void {
		const size = this.gridSize
		if (item.x < 0 || item.y < 0 || item.x >= size.columns || item.y >= size.rows) return

		this.#imageCache.set(getCacheKey(item.x, item.y), item.defaultRender)
		this.#drawQueue.queue(getCacheKey(item.x, item.y), item)
	}

	clearDeck(): void {
		this.#logger.silly('elgato.prototype.clearDeck()')

		// clear all images
		this.#imageCache.clear()
		this.#pendingBufferUpdates.clear()

		if (this.#events.listenerCount('emulatorImages') > 0) {
			this.#events.emit('emulatorImages', this.#emulatorId, [], true)
		}
	}
}
