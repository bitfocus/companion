/*
 * This file is part of the Companion project
 * Copyright (c) 2018 Bitfocus AS
 * Authors: William Viker <william@bitfocus.io>, Håkon Nessjøen <haakon@bitfocus.io>, Dorian Meid <meid@backstage.org>
 *
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for companion along with
 * this program.
 */

import { Canvas, ImageData, loadImage, type Image as CanvasImage, type SKRSContext2D } from '@napi-rs/canvas'
import {
	ImageBase,
	ImagePoolBase,
	type LineStyle,
	type TextLayoutCache,
} from '@companion-app/shared/Graphics/ImageBase.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import LogController from '../Log/Controller.js'
import { uint8ArrayToBuffer } from '../Resources/BufferUtil.js'

export { LineStyle }

class ImagePool extends ImagePoolBase<Image> {
	readonly #width: number
	readonly #height: number
	readonly #oversampling: number

	constructor(width: number, height: number, oversampling: number) {
		super()

		this.#width = width
		this.#height = height
		this.#oversampling = oversampling
	}

	createImage(textLayoutCache: TextLayoutCache | null): Image {
		const realwidth = this.#width * this.#oversampling
		const realheight = this.#height * this.#oversampling

		const canvas = new Canvas(realwidth, realheight)
		const context2d = canvas.getContext('2d')

		return new Image(
			this,
			canvas,
			context2d,
			this.#width,
			this.#height,
			realwidth,
			realheight,
			this.#oversampling,
			textLayoutCache
		)
	}
}

/**
 * Class for generating an image and rendering some content to it
 */
export class Image extends ImageBase<CanvasImage | Canvas> {
	readonly #canvas: Canvas
	readonly #context2d: SKRSContext2D

	readonly realwidth: number
	readonly realheight: number

	readonly #oversampling: number

	/** The factor the image is rendered larger than its `width`x`height` by */
	get oversampling(): number {
		return this.#oversampling
	}

	get canvasImage(): Canvas {
		return this.#canvas
	}

	constructor(
		pool: ImagePool,
		canvas: Canvas,
		context2d: SKRSContext2D,
		width: number,
		height: number,
		realwidth: number,
		realheight: number,
		oversampling: number,
		textLayoutCache: TextLayoutCache | null
	) {
		super(LogController.createLogger('Graphics/Image'), pool, context2d, width, height, textLayoutCache)

		this.#canvas = canvas
		this.#context2d = context2d

		this.realwidth = realwidth
		this.realheight = realheight
		this.#oversampling = oversampling

		this.initialiseContext()
	}

	/**
	 * Re-apply the oversampling transform and other context state that gets wiped by `reset()`
	 */
	protected override initialiseContext(): void {
		this.#context2d.scale(this.#oversampling, this.#oversampling)
		// @ts-expect-error Unknown property but we may need it?
		this.#context2d.textWrap = false
	}

	static create(width: number, height: number, oversampling: number, textLayoutCache: TextLayoutCache | null): Image {
		if (oversampling === undefined) oversampling = 1

		const pool = new ImagePool(width, height, oversampling)
		return pool.createImage(textLayoutCache)
	}

	protected drawImage(
		image: CanvasImage | Canvas,
		sx: number,
		sy: number,
		sw: number,
		sh: number,
		dx: number,
		dy: number,
		dw: number,
		dh: number
	): void {
		// The canvas crops an svg with no intrinsic size when drawn from a source rect under a transform (eg the
		// oversampling), so draw the whole image instead, clipped to the destination when only part of it is wanted
		if (sx === 0 && sy === 0 && sw === image.width && sh === image.height) {
			this.#context2d.drawImage(image, dx, dy, dw, dh)
			return
		}

		const scaleX = dw / sw
		const scaleY = dh / sh
		this.#context2d.save()
		try {
			this.#context2d.beginPath()
			this.#context2d.rect(dx, dy, dw, dh)
			this.#context2d.clip()
			this.#context2d.drawImage(image, dx - sx * scaleX, dy - sy * scaleY, image.width * scaleX, image.height * scaleY)
		} finally {
			this.#context2d.restore()
		}
	}

	protected async loadBase64Image(base64Image: string): Promise<CanvasImage> {
		return loadBase64Image(base64Image)
	}

	protected loadPixelBuffer(data: Uint8Array, width: number, height: number): CanvasImage | Canvas | null {
		let imageData: ImageData
		try {
			// ImageData rejects a view of a SharedArrayBuffer (as the decoded image cache uses), so copy those
			const pixels =
				data.buffer instanceof SharedArrayBuffer
					? new Uint8ClampedArray(data)
					: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
			imageData = new ImageData(pixels, width, height)
		} catch (error) {
			this.logger.error(`Can't draw pixel buffer, creating ImageData from buffer failed: ${stringifyError(error)}`)
			return null
		}

		// createImageBitmap() works async, so this intermediate canvas is a synchronous workaround
		const imageCanvas = new Canvas(imageData.width, imageData.height)
		const imageContext2d = imageCanvas.getContext('2d')
		imageContext2d.putImageData(imageData, 0, 0)

		return imageCanvas
	}

	/**
	 * returns the pixels of the image in a buffer
	 * color order is RGBA, with staight alpha
	 * @returns RGBA buffer of the pixels
	 */
	buffer(): Buffer {
		const buffer = uint8ArrayToBuffer(this.#context2d.getImageData(0, 0, this.realwidth, this.realheight).data)
		return buffer
	}

	// /**
	//  * returns the image as a data-url
	//  */
	// toDataURL(): Promise<string> {
	// 	return this.canvas.toDataURLAsync('image/png')
	// }

	/**
	 * returns the image as a data-url
	 */
	toDataURLSync(): string {
		return this.#canvas.toDataURL('image/png')
	}
}
/**
 * Load an image from a data url or a bare base64 string
 */
export async function loadBase64Image(base64Image: string): Promise<CanvasImage> {
	const trimmedImage = base64Image.trim()
	if (trimmedImage.startsWith('data:image')) {
		return loadImage(trimmedImage)
	} else if (isBase64(trimmedImage)) {
		// Ideally we could avoid this check for a valid base64 image, but that can result in the canvas segfaulting
		return loadImage(Buffer.from(trimmedImage, 'base64'))
	} else {
		throw new Error('Invalid base64 image format')
	}
}

function isBase64(trimmedImage: string): boolean {
	// Basic check: valid base64 string (no data URL prefix, only base64 chars, length multiple of 4)
	const base64Regex = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
	return trimmedImage.length > 0 && base64Regex.test(trimmedImage)
}
