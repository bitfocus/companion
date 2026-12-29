import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Canvas, GlobalFonts, loadImage } from '@napi-rs/canvas'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import type { ElementRasterCanvas } from '@companion-app/shared/Graphics/ElementRaster.js'
import { GraphicsLayeredButtonRenderer } from '@companion-app/shared/Graphics/LayeredRenderer.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { RendererButtonStyle } from '@companion-app/shared/Model/Render.js'
import {
	ButtonGraphicsDecorationType,
	ButtonGraphicsElementUsage,
	type DrawImageBuffer,
} from '@companion-app/shared/Model/StyleModel.js'
import { Image } from '../../lib/Graphics/Image.js'
import { decodeImage } from '../../lib/Graphics/ImageCache/DecodeImage.js'
import { ImageCacheStore, type RemoteImageSource } from '../../lib/Graphics/ImageCache/ImageCacheStore.js'
import { computeOversampling, GraphicsRenderer } from '../../lib/Graphics/Renderer.js'
import type { Logger } from '../../lib/Log/Controller.js'
import { makeAnimatedGif, toDataUrl } from './ImageCache/AnimatedImageFixtures.js'

/** Where no remote element has an image */
const NO_REMOTE_IMAGES: RemoteImageSource = { getImage: async () => null, onReleased: () => {} }

const __dirname = dirname(fileURLToPath(import.meta.url))
const FONTS_DIR = join(__dirname, '../../../assets/Fonts')

beforeAll(() => {
	GlobalFonts.registerFromPath(join(FONTS_DIR, 'Arimo-Regular.ttf'), 'Companion-sans')
	// typos:disable-line wdth is part of the filename
	GlobalFonts.registerFromPath(join(FONTS_DIR, 'NotoSansMono-wdth-wght.ttf'), 'Companion-mono')
})

/** Bytes per pixel for the raw pixel formats used in these tests. */
const CHANNELS = { rgb: 3, rgba: 4 } as const

/** Build a minimal valid layered button style for the renderer. */
function makeStyle(overrides: Partial<RendererButtonStyle> = {}): RendererButtonStyle {
	return {
		style: 'button-layered',
		drawType: 'button',
		elements: [],
		decoration: ButtonGraphicsDecorationType.Border,
		show_status_icons: false,
		location: { pageNumber: 1, row: 2, column: 3 },
		pushed: false,
		stepCurrent: 1,
		stepCount: 1,
		button_status: undefined,
		action_running: undefined,
		decodedImages: null,
		...overrides,
	}
}

/** Create a solid-color PNG data URL of the given size. */
function makePngDataUrl(width: number, height: number, color = '#ff0000'): string {
	const canvas = new Canvas(width, height)
	const ctx = canvas.getContext('2d')
	ctx.fillStyle = color
	ctx.fillRect(0, 0, width, height)
	return canvas.toDataURL('image/png')
}

describe('computeOversampling', () => {
	test('short edge <= 96 gets the full factor of 4', () => {
		expect(computeOversampling(1, 1)).toBe(4)
		expect(computeOversampling(72, 72)).toBe(4)
		expect(computeOversampling(96, 96)).toBe(4)
	})

	test('short edge 97..168 gets a factor of 2', () => {
		expect(computeOversampling(97, 97)).toBe(2)
		expect(computeOversampling(100, 100)).toBe(2)
		expect(computeOversampling(168, 168)).toBe(2)
	})

	test('short edge > 168 disables oversampling (factor of 1)', () => {
		expect(computeOversampling(169, 169)).toBe(1)
		expect(computeOversampling(200, 200)).toBe(1)
		expect(computeOversampling(288, 288)).toBe(1)
	})

	test('the decision is keyed on the short edge, not the long one', () => {
		expect(computeOversampling(300, 72)).toBe(4)
		expect(computeOversampling(300, 100)).toBe(2)
		expect(computeOversampling(300, 200)).toBe(1)
	})

	test('is stable under 90 degree rotation (width/height swap)', () => {
		expect(computeOversampling(300, 72)).toBe(computeOversampling(72, 300))
		expect(computeOversampling(300, 100)).toBe(computeOversampling(100, 300))
	})

	test('maxOversampling caps the size-based result', () => {
		expect(computeOversampling(72, 72, 1)).toBe(1)
		expect(computeOversampling(72, 72, 2)).toBe(2)
		expect(computeOversampling(72, 72, 3)).toBe(3)
	})

	test('the cap never raises the factor above the size-based rule', () => {
		// 100px short edge => size rule gives 2; a higher cap must not increase it
		expect(computeOversampling(100, 100, 4)).toBe(2)
		// 200px short edge => size rule gives 1
		expect(computeOversampling(200, 200, 4)).toBe(1)
	})
})

describe('GraphicsRenderer', () => {
	describe('drawBlank', () => {
		const location: ControlLocation = { pageNumber: 1, row: 2, column: 3 }

		describe('cacheKey', () => {
			test('without a topbar every blank shares one key', () => {
				expect(GraphicsRenderer.generateBlankImage(false, location).cacheKey).toBe('blank:no-bar')
				expect(GraphicsRenderer.generateBlankImage(false, { pageNumber: 9, row: 9, column: 9 }).cacheKey).toBe(
					'blank:no-bar'
				)
				expect(GraphicsRenderer.generateBlankImage(false, null).cacheKey).toBe('blank:no-bar')
			})

			test('with a topbar the key is derived from the location', () => {
				expect(GraphicsRenderer.generateBlankImage(true, location).cacheKey).toBe('blank:1/2/3')
			})

			test('with a topbar, different locations get different keys', () => {
				const a = GraphicsRenderer.generateBlankImage(true, { pageNumber: 1, row: 0, column: 0 })
				const b = GraphicsRenderer.generateBlankImage(true, { pageNumber: 1, row: 0, column: 1 })
				expect(a.cacheKey).not.toBe(b.cacheKey)
			})

			test('with a topbar but no location falls back to a stable key', () => {
				expect(GraphicsRenderer.generateBlankImage(true, null).cacheKey).toBe('blank:bar')
			})

			test('topbar and no-topbar blanks never collide', () => {
				expect(GraphicsRenderer.generateBlankImage(true, location).cacheKey).not.toBe(
					GraphicsRenderer.generateBlankImage(false, location).cacheKey
				)
			})
		})

		describe('render', () => {
			test('style is null (a blank has no processed style)', () => {
				expect(GraphicsRenderer.generateBlankImage(false, location).style).toBeNull()
			})

			test('produces a buffer of width*height*channels for rgb and rgba', async () => {
				const render = GraphicsRenderer.generateBlankImage(false, location)
				const rgb = await render.drawNative(72, 72, null, 'rgb')
				const rgba = await render.drawNative(72, 72, null, 'rgba')
				expect(rgb).toHaveLength(72 * 72 * CHANNELS.rgb)
				expect(rgba).toHaveLength(72 * 72 * CHANNELS.rgba)
			})

			test('renders the topbar variant (needs fonts) to the requested size', async () => {
				const render = GraphicsRenderer.generateBlankImage(true, location)
				const buffer = await render.drawNative(72, 72, null, 'rgba')
				expect(buffer).toHaveLength(72 * 72 * CHANNELS.rgba)
			})

			test('output is sized to the requested target regardless of rotation', async () => {
				const render = GraphicsRenderer.generateBlankImage(false, location)
				const buffer = await render.drawNative(96, 96, 90, 'rgba')
				expect(buffer).toHaveLength(96 * 96 * CHANNELS.rgba)
			})
		})
	})

	describe('drawLockIcon', () => {
		test('has a single fixed content key', () => {
			expect(GraphicsRenderer.drawLockIcon().cacheKey).toBe('lock-icon')
			expect(GraphicsRenderer.drawLockIcon().cacheKey).toBe(GraphicsRenderer.drawLockIcon().cacheKey)
		})

		test('carries the lock icon style', () => {
			const render = GraphicsRenderer.drawLockIcon()
			expect(render.style?.type).toBe('button')
			expect(render.style?.text?.text).toBe('🔒')
		})

		test('renders to the requested size', async () => {
			const buffer = await GraphicsRenderer.drawLockIcon().drawNative(72, 72, null, 'rgba')
			expect(buffer).toHaveLength(72 * 72 * CHANNELS.rgba)
		})
	})

	describe('drawButtonImageBuffer', () => {
		test('produces a buffer of width*height*channels for rgb and rgba', async () => {
			const style = makeStyle()
			const rgb = await GraphicsRenderer.drawButtonImageBuffer(
				style,
				{ width: 72, height: 72, oversampling: 1 },
				null,
				'rgb'
			)
			const rgba = await GraphicsRenderer.drawButtonImageBuffer(
				style,
				{ width: 72, height: 72, oversampling: 1 },
				null,
				'rgba'
			)
			expect(rgb).toHaveLength(72 * 72 * CHANNELS.rgb)
			expect(rgba).toHaveLength(72 * 72 * CHANNELS.rgba)
		})

		test('honours the requested target resolution', async () => {
			const buffer = await GraphicsRenderer.drawButtonImageBuffer(
				makeStyle(),
				{ width: 128, height: 64, oversampling: 2 },
				null,
				'rgba'
			)
			expect(buffer).toHaveLength(128 * 64 * CHANNELS.rgba)
		})

		test('rotation keeps the output at the requested target resolution', async () => {
			const buffer = await GraphicsRenderer.drawButtonImageBuffer(
				makeStyle(),
				{ width: 72, height: 72, oversampling: 1 },
				90,
				'rgba'
			)
			expect(buffer).toHaveLength(72 * 72 * CHANNELS.rgba)
		})

		describe('decoded images', () => {
			/** A style which draws an image, by default filling the button */
			function makeImageStyle(
				base64Image: string,
				fillMode: 'fit' | 'fill' | 'crop',
				bounds = { x: 0, y: 0, width: 1, height: 1 }
			): RendererButtonStyle {
				return makeStyle({
					elements: [
						{
							type: 'image',
							id: 'img',
							usage: ButtonGraphicsElementUsage.Image,
							enabled: true,
							opacity: 1,
							contentHash: 'img',
							...bounds,
							rotation: 0,
							base64Image,
							halign: 'center',
							valign: 'center',
							fillMode,
						},
					],
				})
			}

			/** Create a PNG with a different colour in each quadrant, so misplacement shows up */
			function makeQuadrantPngDataUrl(width: number, height: number): string {
				const canvas = new Canvas(width, height)
				const ctx = canvas.getContext('2d')
				const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00']
				for (let i = 0; i < 4; i++) {
					ctx.fillStyle = colors[i]
					ctx.fillRect((i % 2) * (width / 2), Math.floor(i / 2) * (height / 2), width / 2, height / 2)
				}
				return canvas.toDataURL('image/png')
			}

			async function resolveImages(style: RendererButtonStyle): Promise<RendererButtonStyle> {
				const logger = { warn: vi.fn() } as unknown as Logger
				const store = new ImageCacheStore(
					logger,
					async (source) => decodeImage(source, 32 * 1024 * 1024),
					64 * 1024 * 1024
				)
				return store.resolveDrawStyle(style, new Map(), { width: 72, height: 72 }, NO_REMOTE_IMAGES, true)
			}

			test.each(['fit', 'fill', 'crop'] as const)(
				'draws the same as the source image, with fillMode %s',
				async (fillMode) => {
					const style = makeImageStyle(makeQuadrantPngDataUrl(48, 32), fillMode)
					const resolved = await resolveImages(style)
					expect(resolved.decodedImages?.size).toBe(1)

					const resolution = { width: 72, height: 72, oversampling: 2 }
					const fromSource = await GraphicsRenderer.drawButtonImageBuffer(style, resolution, null, 'rgba')
					const fromDecoded = await GraphicsRenderer.drawButtonImageBuffer(resolved, resolution, null, 'rgba')
					expect(Buffer.from(fromDecoded).equals(Buffer.from(fromSource))).toBe(true)
				}
			)

			test('draws a large image at its full resolution', async () => {
				const style = makeImageStyle(makeQuadrantPngDataUrl(600, 400), 'fit')
				const resolved = await resolveImages(style)
				expect(resolved.decodedImages?.get('img')).toMatchObject({ width: 600, height: 400 })

				const resolution = { width: 72, height: 72, oversampling: 1 }
				const fromSource = await GraphicsRenderer.drawButtonImageBuffer(style, resolution, null, 'rgba')
				const fromDecoded = await GraphicsRenderer.drawButtonImageBuffer(resolved, resolution, null, 'rgba')

				// Skia scales down an Image source slightly differently to a Canvas, so allow the quadrant edges to differ
				let diffPixels = 0
				for (let i = 0; i < fromSource.length; i += 4) {
					for (let c = 0; c < 4; c++) {
						if (Math.abs(fromSource[i + c] - fromDecoded[i + c]) > 4) {
							diffPixels++
							break
						}
					}
				}
				expect(diffPixels / (fromSource.length / 4)).toBeLessThan(0.03)
			})

			test.each([
				[0, [255, 0, 0, 255]],
				[100, [0, 255, 0, 255]],
				[250, [0, 0, 255, 255]],
				// Looped back round
				[300, [255, 0, 0, 255]],
			])('draws the frame of an animated gif on screen at %ims', async (timeMs, expectedColor) => {
				const gif = makeAnimatedGif(8, 8, [
					{ color: [255, 0, 0], delayMs: 100 },
					{ color: [0, 255, 0], delayMs: 100 },
					{ color: [0, 0, 255], delayMs: 100 },
				])
				const style = makeImageStyle(toDataUrl('image/gif', gif), 'fill')

				const logger = { warn: vi.fn() } as unknown as Logger
				const store = new ImageCacheStore(logger, async (source) => decodeImage(source, 1024 * 1024), 1024 * 1024)
				const frames = await store.selectAnimationFrames(style.elements, timeMs)
				expect(frames.animations).toEqual([{ frameCount: 3, durationMs: 300 }])
				const resolved = await store.resolveDrawStyle(
					style,
					frames.frameIndices,
					{ width: 72, height: 72 },
					NO_REMOTE_IMAGES,
					true
				)

				const buffer = await GraphicsRenderer.drawButtonImageBuffer(
					resolved,
					{ width: 72, height: 72, oversampling: 1 },
					null,
					'rgba'
				)
				const centre = (36 * 72 + 36) * 4
				expect([...buffer.subarray(centre, centre + 4)]).toEqual(expectedColor)
			})

			test('draws a segment of an image spanning several buttons the same as the source image', async () => {
				// An image 4 buttons wide, positioned to show its second quarter, as for one control of an lcd strip
				const style = makeImageStyle(makeQuadrantPngDataUrl(800, 100), 'fill', { x: -1, y: 0, width: 4, height: 1 })
				const resolved = await resolveImages(style)
				expect(resolved.decodedImages?.get('img')).toMatchObject({ width: 800, height: 100 })

				const resolution = { width: 200, height: 100, oversampling: 1 }
				const fromSource = await GraphicsRenderer.drawButtonImageBuffer(style, resolution, null, 'rgba')
				const fromDecoded = await GraphicsRenderer.drawButtonImageBuffer(resolved, resolution, null, 'rgba')
				expect(Buffer.from(fromDecoded).equals(Buffer.from(fromSource))).toBe(true)

				// The second quarter is the right of the red (top) and blue (bottom) halves
				const pixelAt = (x: number, y: number) => [...fromDecoded.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)]
				expect(pixelAt(100, 10)).toEqual([255, 0, 0, 255])
				expect(pixelAt(100, 90)).toEqual([0, 0, 255, 255])
			})
		})
	})

	describe('createImagePreview', () => {
		test('preserves dimensions for images at or below the 200px cap', async () => {
			const result = await GraphicsRenderer.createImagePreview(makePngDataUrl(150, 100))
			expect(result.width).toBe(150)
			expect(result.height).toBe(100)
			expect(result.previewDataUrl.startsWith('data:image/webp')).toBe(true)
		})

		test('downsizes a large landscape image to fit 200px on the long edge', async () => {
			const result = await GraphicsRenderer.createImagePreview(makePngDataUrl(400, 200))
			// Reported dimensions are the ORIGINAL size
			expect(result.width).toBe(400)
			expect(result.height).toBe(200)
			expect(result.previewDataUrl.startsWith('data:image/webp')).toBe(true)
		})

		test('downsizes a large portrait image to fit 200px on the long edge', async () => {
			const result = await GraphicsRenderer.createImagePreview(makePngDataUrl(200, 400))
			expect(result.width).toBe(200)
			expect(result.height).toBe(400)
		})

		test('rejects with a friendly error for an unloadable image', async () => {
			await expect(GraphicsRenderer.createImagePreview('not-a-valid-data-url')).rejects.toThrow(
				'Failed to process image'
			)
		})
	})

	describe('drawImageBuffers', () => {
		/** A raw RGBA pixel buffer of the given size, filled with one color. */
		function makeRgbaBuffer(width: number, height: number): DrawImageBuffer {
			const buffer = Buffer.alloc(width * height * 4)
			for (let i = 0; i < width * height; i++) {
				buffer[i * 4] = 10
				buffer[i * 4 + 1] = 20
				buffer[i * 4 + 2] = 30
				buffer[i * 4 + 3] = 255
			}
			return {
				buffer,
				x: 0,
				y: 0,
				width,
				height,
				drawScale: undefined,
				pixelFormat: 'RGBA',
			}
		}

		test('returns an image data url', async () => {
			const result = await GraphicsRenderer.drawImageBuffers(false, [makeRgbaBuffer(72, 72)])
			expect(result.startsWith('data:image/')).toBe(true)
		})

		test('handles an empty buffer list', async () => {
			const result = await GraphicsRenderer.drawImageBuffers(false, [])
			expect(result.startsWith('data:image/')).toBe(true)
		})

		test('renders with and without a topbar', async () => {
			const withBar = await GraphicsRenderer.drawImageBuffers(true, [makeRgbaBuffer(72, 58)])
			const withoutBar = await GraphicsRenderer.drawImageBuffers(false, [makeRgbaBuffer(72, 72)])
			expect(withBar.startsWith('data:image/')).toBe(true)
			expect(withoutBar.startsWith('data:image/')).toBe(true)
		})

		test('skips entries with no buffer without throwing', async () => {
			const emptyEntry: DrawImageBuffer = {
				buffer: undefined,
				x: 0,
				y: 0,
				width: 72,
				height: 72,
				drawScale: undefined,
				pixelFormat: 'RGBA',
			}
			const result = await GraphicsRenderer.drawImageBuffers(false, [emptyEntry])
			expect(result.startsWith('data:image/')).toBe(true)
		})
	})
})

describe('drawElementRaster', () => {
	const canvas: ElementRasterCanvas = {
		width: 92,
		height: 78,
		paddingX: 10,
		paddingY: 10,
		defaultDecoration: ButtonGraphicsDecorationType.None,
	}

	function makeText(overrides: Record<string, unknown> = {}) {
		return {
			id: 'text-1',
			usage: ButtonGraphicsElementUsage.Automatic,
			enabled: true,
			opacity: 1,
			contentHash: '',
			type: 'text' as const,
			x: 0.1,
			y: 0.1,
			width: 0.8,
			height: 0.8,
			rotation: 15,
			text: 'Hello world, this text wraps',
			fontsize: 30,
			fontsizeAllowShrink: true,
			font: 'companion-sans' as const,
			weight: 'normal' as const,
			styles: [],
			color: 0xffffff,
			outlineColor: 0xff0000,
			halign: 'center' as const,
			valign: 'center' as const,
			...overrides,
		}
	}

	test('composited at the origin, matches drawing the element within the whole button', async () => {
		const style = makeStyle({
			decoration: ButtonGraphicsDecorationType.None,
			elements: [
				{
					id: 'group-1',
					usage: ButtonGraphicsElementUsage.Automatic,
					enabled: true,
					opacity: 1,
					contentHash: '',
					type: 'group',
					x: 0.1,
					y: 0,
					width: 0.9,
					height: 1,
					rotation: 20,
					squareCoords: false,
					children: [makeText()],
				},
			],
		})

		const raster = await GraphicsRenderer.drawElementRaster(style, 'text-1', canvas)
		expect(raster).not.toBeNull()
		expect(raster!.image.startsWith('data:image/png;base64,')).toBe(true)

		// Composite the raster onto an empty canvas, as the preview does
		const composited = new Canvas(canvas.width, canvas.height)
		const compositedCtx = composited.getContext('2d')
		compositedCtx.drawImage(await loadImage(raster!.image), 0, 0)

		// Draw the whole button the normal way
		const expected = Image.create(canvas.width, canvas.height, 1, null)
		await GraphicsLayeredButtonRenderer.draw(expected, style, new Set(), null, {
			x: canvas.paddingX,
			y: canvas.paddingY,
		})

		const actualData = compositedCtx.getImageData(0, 0, canvas.width, canvas.height).data
		const expectedData = expected.buffer()
		let maxDiff = 0
		for (let i = 0; i < actualData.length; i += 4) {
			// Compare premultiplied, as the colour of a near-transparent pixel doesn't survive a round trip
			const actualAlpha = actualData[i + 3]
			const expectedAlpha = expectedData[i + 3]
			maxDiff = Math.max(maxDiff, Math.abs(actualAlpha - expectedAlpha))
			for (let c = 0; c < 3; c++) {
				const a = (actualData[i + c] * actualAlpha) / 255
				const e = (expectedData[i + c] * expectedAlpha) / 255
				maxDiff = Math.max(maxDiff, Math.abs(a - e))
			}
		}
		expect(maxDiff).toBeLessThanOrEqual(2)

		// And reports where the element was drawn, as plain data
		const geometry = await GraphicsLayeredButtonRenderer.draw(
			Image.create(canvas.width, canvas.height, 1, null),
			style,
			new Set(),
			null,
			{ x: canvas.paddingX, y: canvas.paddingY }
		)
		const expectedGeometry = geometry.find((entry) => entry.id === 'text-1')!
		const plain = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({
			x,
			y,
			width,
			height,
		})
		expect(raster!.renderedAt).toEqual({
			bounds: plain(expectedGeometry.bounds),
			rotations: expectedGeometry.rotations.map(({ pivot, angle }) => ({ pivot: plain(pivot), angle })),
		})
	})

	test('covers the whole canvas', async () => {
		const style = makeStyle({
			decoration: ButtonGraphicsDecorationType.None,
			elements: [makeText({ x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0, text: 'Hi' })],
		})

		const raster = await GraphicsRenderer.drawElementRaster(style, 'text-1', canvas)
		const image = await loadImage(raster!.image)
		expect({ width: image.width, height: image.height }).toEqual({ width: canvas.width, height: canvas.height })
	})

	test('is a transparent image when nothing is drawn, and null for a missing element', async () => {
		const style = makeStyle({ elements: [makeText({ text: '' })] })

		const raster = await GraphicsRenderer.drawElementRaster(style, 'text-1', canvas)
		const decoded = new Canvas(canvas.width, canvas.height)
		const decodedCtx = decoded.getContext('2d')
		decodedCtx.drawImage(await loadImage(raster!.image), 0, 0)
		const data = decodedCtx.getImageData(0, 0, canvas.width, canvas.height).data
		expect(data.some((value, i) => i % 4 === 3 && value !== 0)).toBe(false)

		expect(await GraphicsRenderer.drawElementRaster(style, 'missing', canvas)).toBeNull()
	})
})
