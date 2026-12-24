import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Canvas, GlobalFonts } from '@napi-rs/canvas'
import { beforeAll, describe, expect, test } from 'vitest'
import type { ElementGeometry } from '@companion-app/shared/Graphics/Geometry.js'
import { GraphicsLayeredButtonRenderer } from '@companion-app/shared/Graphics/LayeredRenderer.js'
import type { RendererButtonStyle } from '@companion-app/shared/Model/Render.js'
import type {
	ButtonGraphicsBoxDrawElement,
	ButtonGraphicsCircleDrawElement,
	ButtonGraphicsGaugeDrawElement,
	ButtonGraphicsGroupDrawElement,
	ButtonGraphicsImageDrawElement,
	ButtonGraphicsLineDrawElement,
	ButtonGraphicsRasterDrawElement,
	ButtonGraphicsReferenceDrawElement,
	ButtonGraphicsRemoteDrawElement,
	ButtonGraphicsTextDrawElement,
	SomeButtonGraphicsDrawElement,
} from '@companion-app/shared/Model/StyleLayersModel.js'
import { ButtonGraphicsDecorationType, ButtonGraphicsElementUsage } from '@companion-app/shared/Model/StyleModel.js'
import { Image } from '../../lib/Graphics/Image.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const FONTS_DIR = join(__dirname, '../../../assets/Fonts')

const DEFAULT_PADDING = { x: 2, y: 2 }

/** Create a small PNG data URL for image element tests. */
function makeDataUrl(width: number, height: number, color: string): string {
	const canvas = new Canvas(width, height)
	const ctx = canvas.getContext('2d')
	ctx.fillStyle = color
	ctx.fillRect(0, 0, width, height)
	return canvas.toDataURL('image/png')
}

/** Build a minimal RendererButtonStyle. */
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

const ELEMENT_BASE = {
	usage: ButtonGraphicsElementUsage.Automatic,
	enabled: true,
	opacity: 1,
	contentHash: '',
}

function makeTextElement(overrides: Partial<ButtonGraphicsTextDrawElement> = {}): ButtonGraphicsTextDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'text-1',
		type: 'text',
		x: 0,
		y: 0,
		width: 1,
		height: 1,
		rotation: 0,
		text: 'Hello',
		fontsize: 100,
		fontsizeAllowShrink: true,
		font: 'companion-sans',
		weight: 'normal',
		styles: [],
		color: 0xffffff, // white
		outlineColor: 0xff000000, // alpha=0 → no outline
		halign: 'center',
		valign: 'center',
		...overrides,
	}
}

function makeBoxElement(overrides: Partial<ButtonGraphicsBoxDrawElement> = {}): ButtonGraphicsBoxDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'box-1',
		type: 'box',
		x: 0,
		y: 0,
		width: 1,
		height: 1,
		rotation: 0,
		color: 0xff0000, // red
		cornerRadius: 0,
		borderWidth: 0,
		borderColor: 0,
		borderPosition: 'inside',
		...overrides,
	}
}

function makeLineElement(overrides: Partial<ButtonGraphicsLineDrawElement> = {}): ButtonGraphicsLineDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'line-1',
		type: 'line',
		fromX: 0,
		fromY: 0,
		toX: 1,
		toY: 1,
		borderWidth: 0.01,
		borderColor: 0xffffff, // white
		borderPosition: 'center',
		...overrides,
	}
}

function makeCircleElement(overrides: Partial<ButtonGraphicsCircleDrawElement> = {}): ButtonGraphicsCircleDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'circle-1',
		type: 'circle',
		x: 0,
		y: 0,
		width: 1,
		height: 1,
		color: 0x0000ff, // blue
		startAngle: 0,
		endAngle: 360,
		drawSlice: false,
		borderOnlyArc: false,
		borderWidth: 0,
		borderColor: 0,
		borderPosition: 'inside',
		...overrides,
	}
}

function makeImageElement(
	base64Image: string | null,
	overrides: Partial<ButtonGraphicsImageDrawElement> = {}
): ButtonGraphicsImageDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'image-1',
		type: 'image',
		x: 0,
		y: 0,
		width: 1,
		height: 1,
		rotation: 0,
		base64Image,
		halign: 'center',
		valign: 'center',
		fillMode: 'fit',
		...overrides,
	}
}

function makeGroupElement(
	children: SomeButtonGraphicsDrawElement[],
	overrides: Partial<ButtonGraphicsGroupDrawElement> = {}
): ButtonGraphicsGroupDrawElement {
	return {
		...ELEMENT_BASE,
		id: 'group-1',
		type: 'group',
		x: 0,
		y: 0,
		width: 1,
		height: 1,
		rotation: 0,
		squareCoords: false,
		children,
		...overrides,
	}
}

beforeAll(() => {
	GlobalFonts.registerFromPath(join(FONTS_DIR, 'Arimo-Regular.ttf'), 'Companion-sans')
	// typos:disable-line wdth is part of the filename
	GlobalFonts.registerFromPath(join(FONTS_DIR, 'NotoSansMono-wdth-wght.ttf'), 'Companion-mono')
})

describe('GraphicsLayeredButtonRenderer', () => {
	describe('decoration', () => {
		test('decoration=topbar - top bar drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.TopBar }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('decoration=border, not pushed - nothing drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.Border }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('decoration=border, pushed - border drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.Border, pushed: true }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('decoration=none - nothing drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.None }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('topbar - long location label does not overflow the bar into the padding', async () => {
			// A tall, narrow button gives a large bar font in a narrow bar, so the label overflows without clipping
			const width = 50
			const img = Image.create(width, 120, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.TopBar,
					location: { pageNumber: 999, row: 999, column: 999 },
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)

			const barMaxX = DEFAULT_PADDING.x + (width - DEFAULT_PADDING.x * 2)
			const data = img.canvasImage.getContext('2d').getImageData(0, 0, width, 120).data
			let paintedInPadding = 0
			for (let y = 0; y < 40; y++) {
				for (let x = barMaxX; x < width; x++) {
					if (data[(y * width + x) * 4 + 3] > 10) paintedInPadding++
				}
			}
			expect(paintedInPadding).toBe(0)
		})
	})

	describe('show_status_icons', () => {
		test('show_status_icons=true with error - icon drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.TopBar, show_status_icons: true, button_status: 'error' }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('show_status_icons=false with error - icon suppressed', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.TopBar,
					show_status_icons: false,
					button_status: 'error',
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('element types', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('remote element draws its fetched image, fitted', async () => {
			// A red 2:1 image, drawn into a squarer button
			const buffer = new SharedArrayBuffer(4 * 2 * 4)
			new Uint8Array(buffer).set(Array.from({ length: 8 }, () => [255, 0, 0, 255]).flat())
			const remote: ButtonGraphicsRemoteDrawElement = {
				...ELEMENT_BASE,
				id: 'remote',
				type: 'remote',
				x: 0,
				y: 0,
				width: 1,
				height: 1,
				source: 'control1',
				revision: 'r1',
			}

			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [remote],
					decodedImages: new Map([['remote', { buffer, width: 4, height: 2, frameIndex: 0 }]]),
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()

			// Nothing fetched for it, so nothing drawn
			const empty = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				empty,
				makeStyle({ ...drawOpts, elements: [remote] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			const blank = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(blank, makeStyle({ ...drawOpts }), new Set(), null, DEFAULT_PADDING)
			expect(empty.buffer()).toEqual(blank.buffer())
		})

		test('remote element scaled much smaller is averaged, rather than aliased', async () => {
			// 1px black and white stripes, drawn about 8.5 times smaller
			const size = 512
			const buffer = new SharedArrayBuffer(size * size * 4)
			const pixels = new Uint8Array(buffer)
			for (let i = 0; i < size * size; i++) pixels.set(i % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4)
			const remote: ButtonGraphicsRemoteDrawElement = {
				...ELEMENT_BASE,
				id: 'remote',
				type: 'remote',
				x: 0,
				y: 0,
				width: 1,
				height: 1,
				source: 'control1',
				revision: 'r1',
			}

			const img = Image.create(60, 60, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					show_status_icons: false,
					elements: [remote],
					decodedImages: new Map([['remote', { buffer, width: size, height: size, frameIndex: 0 }]]),
				}),
				new Set(),
				null,
				{ x: 0, y: 0 }
			)

			// Away from the edges, every pixel is close to grey
			const out = img.buffer()
			const greys: number[] = []
			for (let y = 8; y < 52; y++) for (let x = 8; x < 52; x++) greys.push(out[(y * 60 + x) * 4])
			expect(Math.min(...greys)).toBeGreaterThan(96)
			expect(Math.max(...greys)).toBeLessThan(160)
		})

		test('remote element at its own size in an oversampled canvas is copied exactly, so resolves to its pixels', async () => {
			// A 1px checkerboard of the button's own size, drawn 4 times oversampled
			const size = 16
			const buffer = new SharedArrayBuffer(size * size * 4)
			const pixels = new Uint8Array(buffer)
			for (let y = 0; y < size; y++)
				for (let x = 0; x < size; x++)
					pixels.set((x + y) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * size + x) * 4)
			const remote: ButtonGraphicsRemoteDrawElement = {
				...ELEMENT_BASE,
				id: 'remote',
				type: 'remote',
				x: 0,
				y: 0,
				width: 1,
				height: 1,
				source: 'control1',
				revision: 'r1',
			}

			const img = Image.create(size, size, 4, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					show_status_icons: false,
					elements: [remote],
					decodedImages: new Map([['remote', { buffer, width: size, height: size, frameIndex: 0 }]]),
				}),
				new Set(),
				null,
				{ x: 0, y: 0 }
			)

			// Each pixel of it is a whole 4x4 block of the canvas, which the oversampling averages back to that pixel
			const out = img.buffer()
			const canvasWidth = size * 4
			for (let y = 0; y < canvasWidth; y++) {
				for (let x = 0; x < canvasWidth; x++) {
					const source = pixels[(Math.floor(y / 4) * size + Math.floor(x / 4)) * 4]
					expect(out[(y * canvasWidth + x) * 4]).toBe(source)
				}
			}
		})

		test('text element', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement()] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text element with outline', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ outlineColor: 0xff0000 })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text outline does not spike at acute corners', async () => {
			const img = Image.create(288, 232, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeTextElement({ text: 'M', outlineColor: 0xff0000, fontsize: 200, fontsizeAllowShrink: false })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text element with translucent color', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ color: 'rgba(255, 255, 255, 0.5)' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text element with weight and styles', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeTextElement({
							fontsize: 30,
							fontsizeAllowShrink: false,
							weight: 'bold',
							styles: ['italic', 'underline', 'strikethrough'],
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		// The text outline width is proportional to the font size, so it should keep a consistent visual
		// weight relative to the text across canvas sizes, oversampling factors and font sizes (rather than
		// being a fixed pixel width). These snapshots let us eyeball the thickness across that matrix.
		describe('text outline thickness', () => {
			const resolutions = [
				{ name: '72x58 1x', width: 72, height: 58, oversampling: 1 },
				{ name: '72x58 2x', width: 72, height: 58, oversampling: 2 },
				{ name: '144x116 1x', width: 144, height: 116, oversampling: 1 },
				{ name: '288x232 1x', width: 288, height: 232, oversampling: 1 },
			] as const
			const fontSizes = [25, 50, 100, 200] as const

			for (const res of resolutions) {
				for (const fontsize of fontSizes) {
					test(`${res.name} - fontsize ${fontsize}`, async () => {
						const img = Image.create(res.width, res.height, res.oversampling, null)
						await GraphicsLayeredButtonRenderer.draw(
							img,
							makeStyle({
								...drawOpts,
								elements: [makeTextElement({ outlineColor: 0xff0000, fontsize, fontsizeAllowShrink: false })],
							}),
							new Set(),
							null,
							DEFAULT_PADDING
						)
						await expect(img.canvasImage).toMatchImageSnapshot()
					})
				}
			}
		})

		test('box element', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeBoxElement()] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box element with corner radius', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeBoxElement({ x: 0.1, y: 0.1, width: 0.8, height: 0.8, cornerRadius: 0.4 })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box element with corner radius and border', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeBoxElement({
							x: 0.1,
							y: 0.1,
							width: 0.8,
							height: 0.8,
							cornerRadius: 1, // fully rounded
							borderWidth: 0.05,
							borderColor: 0xffffff,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('line element', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeLineElement()] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		// A thick horizontal line offset to one side of its path (looking from start to end)
		test.each(['left', 'center', 'right'] as const)('line element position %s', async (borderPosition) => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeLineElement({
							fromX: 0,
							fromY: 0.5,
							toX: 1,
							toY: 0.5,
							borderWidth: 0.2,
							borderColor: 0xff0000,
							borderPosition,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test.each(['left', 'center', 'right'] as const)(
			'line element with zero width draws nothing (%s)',
			async (borderPosition) => {
				const img = Image.create(72, 58, 1, null)
				await GraphicsLayeredButtonRenderer.draw(
					img,
					makeStyle({
						decoration: ButtonGraphicsDecorationType.None,
						elements: [
							makeLineElement({
								fromX: 0,
								fromY: 0.5,
								toX: 1,
								toY: 0.5,
								borderWidth: 0,
								borderColor: 0xff0000,
								borderPosition,
							}),
						],
					}),
					new Set(),
					null,
					DEFAULT_PADDING
				)
				const data = img.canvasImage.getContext('2d').getImageData(0, 0, 72, 58).data
				let painted = 0
				for (let i = 3; i < data.length; i += 4) if (data[i] > 10) painted++
				expect(painted).toBe(0)
			}
		)

		test('circle element', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeCircleElement()] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('image element with base64 png', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeImageElement(makeDataUrl(36, 36, '#00cc00'))] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('image element with null base64 - nothing drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeImageElement(null)] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('group element with text child', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeGroupElement([makeTextElement()])] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('skipDraw', () => {
		test('element with enabled=false - not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement({ enabled: false })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('element id in elementsToHide - not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement({ id: 'hidden-box' })] }),
				new Set(['hidden-box']),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('selectedElementId', () => {
		test('null - no red crosshair', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement()] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('matching element id - red crosshair at element bounds', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement({ id: 'sel-box' })] }),
				new Set(),
				'sel-box',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('a selected horizontal line is not hidden under its own selection marker', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					elements: [
						makeLineElement({
							id: 'sel-line',
							fromX: 0,
							fromY: 0.5,
							toX: 1,
							toY: 0.5,
							borderWidth: 0.05,
							borderColor: 0xffffff,
						}),
					],
				}),
				new Set(),
				'sel-line',
				DEFAULT_PADDING
			)
			// The white line runs across the vertical centre; its bounds are padded so the red marker sits
			// above/below it. The centre pixel must therefore still be the (white) line, not the (red) marker.
			const data = img.canvasImage.getContext('2d').getImageData(0, 0, 72, 58).data
			const i = (29 * 72 + 36) * 4
			expect(data[i + 1]).toBeGreaterThan(150) // green high → the white line, not the red marker
		})

		test('rotated element - marker follows the element rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					elements: [makeBoxElement({ id: 'sel-box', x: 0.25, y: 0.25, width: 0.5, height: 0.5, rotation: 30 })],
				}),
				new Set(),
				'sel-box',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('selected child inside a rotated group - marker follows the group rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			const child = makeBoxElement({ id: 'sel-child', x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeGroupElement([child], { rotation: 25 })] }),
				new Set(),
				'sel-child',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('padding', () => {
		test('no padding - box fills full draw area', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement({ color: 0x00ffff })] }),
				new Set(),
				null,
				{ x: 0, y: 0 }
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('large padding - box inset from all edges', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ elements: [makeBoxElement({ color: 0x00ffff })] }),
				new Set(),
				null,
				{ x: 8, y: 8 }
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('combined', () => {
		test('full button: topbar + text + error icon + pushed', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.TopBar,
					show_status_icons: true,
					pushed: true,
					button_status: 'error',
					elements: [makeTextElement({ text: 'ACTION' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('group with squareCoords=true and text child', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					elements: [makeGroupElement([makeTextElement({ text: 'SQ' })], { squareCoords: true })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('skipDraw per element type', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('text element with enabled=false - not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ enabled: false })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('image element with enabled=false - not drawn even with valid base64', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeImageElement(makeDataUrl(36, 36, '#00cc00'), { enabled: false })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('line element with enabled=false - not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeLineElement({ enabled: false })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('circle element with enabled=false - not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeCircleElement({ enabled: false })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('group element with enabled=false - group and children not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeGroupElement([makeBoxElement({ color: 0xff0000 })], { enabled: false })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('group in elementsToHide - children also not drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeGroupElement([makeBoxElement({ color: 0xff0000 })], { id: 'hidden-group' })],
				}),
				new Set(['hidden-group']),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('image error case', () => {
		// drawBase64Image returns false (error) for load failures, null for intentional skips (no data,
		// scale<=0, too-small). Only false triggers the red cross in #drawImageElement.
		test('invalid base64 image - draws red error cross', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.Border,
					elements: [makeImageElement('data:image/png;base64,NOTVALIDBASE64NOTVALIDBASE64NOTVALIDBASE64!!!')],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('selectedElementId through nesting', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('group element selected - crosshair at group bounds', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement([makeBoxElement()], {
							id: 'sel-group',
							x: 0.1,
							y: 0.1,
							width: 0.8,
							height: 0.8,
						}),
					],
				}),
				new Set(),
				'sel-group',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('child element inside group selected - crosshair at child bounds within group', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement([makeBoxElement({ id: 'sel-child', x: 0.25, y: 0.25, width: 0.5, height: 0.5 })], {
							x: 0.1,
							y: 0.1,
							width: 0.8,
							height: 0.8,
						}),
					],
				}),
				new Set(),
				'sel-child',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('selected child inside hidden group - bounds still computed, crosshair drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeGroupElement([makeBoxElement({ id: 'sel-child-hidden' })], { id: 'hidden-group' })],
				}),
				new Set(['hidden-group']),
				'sel-child-hidden',
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('box properties', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('box at sub-bounds position', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeBoxElement({ x: 0.1, y: 0.2, width: 0.4, height: 0.6 })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box with border inside', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeBoxElement({ borderWidth: 0.05, borderColor: 0xffff00, borderPosition: 'inside' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box with border outside', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					// Inset so the outward border stays within the button rect (a full-bleed box's outside
					// border falls entirely in the padding and would be clipped, drawing nothing to test).
					elements: [
						makeBoxElement({
							x: 0.15,
							y: 0.15,
							width: 0.7,
							height: 0.7,
							borderWidth: 0.05,
							borderColor: 0xffff00,
							borderPosition: 'outside',
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box with rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeBoxElement({ rotation: 45, x: 0.25, y: 0.25, width: 0.5, height: 0.5 })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('box with opacity - semi-transparent over another element', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeBoxElement({ color: 0x0000ff }),
						makeBoxElement({ id: 'box-2', color: 0xff0000, opacity: 0.5, x: 0.1, y: 0.1, width: 0.8, height: 0.8 }),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('text properties', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('text halign left', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ halign: 'left' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text halign right', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ halign: 'right' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text valign top', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ valign: 'top' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text valign bottom', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ valign: 'bottom' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text fixed fontsize', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeTextElement({ fontsize: 18, fontsizeAllowShrink: false, text: 'Big' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text empty string - nothing drawn', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ text: '' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text with rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeTextElement({ rotation: 45, x: 0.1, y: 0.1, width: 0.8, height: 0.8 })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('text companion-mono font', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeTextElement({ font: 'companion-mono' })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('circle properties', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('circle partial arc (0 to 270 degrees)', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [makeCircleElement({ startAngle: 0, endAngle: 270 })] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('circle with drawSlice=true', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeCircleElement({ startAngle: 0, endAngle: 270, drawSlice: true })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('circle with borderOnlyArc=true', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeCircleElement({
							startAngle: 0,
							endAngle: 270,
							borderOnlyArc: true,
							borderWidth: 0.05,
							borderColor: 0xffff00,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('circle with visible border', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeCircleElement({ borderWidth: 0.05, borderColor: 0xffff00, borderPosition: 'inside' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('image properties', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('image fillMode=fill - stretches to fill bounds ignoring aspect ratio', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeImageElement(makeDataUrl(100, 20, '#ff6600'), { fillMode: 'fill' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('image fillMode=crop - crops to fill bounds', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [makeImageElement(makeDataUrl(100, 20, '#ff6600'), { fillMode: 'crop' })],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('image with rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeImageElement(makeDataUrl(36, 18, '#0099ff'), {
							rotation: 45,
							x: 0.1,
							y: 0.1,
							width: 0.8,
							height: 0.8,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})
	})

	describe('group properties', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		test('group with multiple children at different sub-bounds', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement(
							[
								makeBoxElement({ id: 'box-top', color: 0xff0000, x: 0, y: 0, width: 1, height: 0.5 }),
								makeBoxElement({ id: 'box-bottom', color: 0x0000ff, x: 0, y: 0.5, width: 1, height: 0.5 }),
							],
							{ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }
						),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('nested groups - group inside group', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement(
							[
								makeGroupElement([makeBoxElement({ color: 0x00ff00 })], {
									id: 'inner-group',
									x: 0.25,
									y: 0.25,
									width: 0.5,
									height: 0.5,
								}),
							],
							{ id: 'outer-group' }
						),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('group with rotation', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement([makeBoxElement({ color: 0xff8800 })], {
							rotation: 30,
							x: 0.1,
							y: 0.1,
							width: 0.8,
							height: 0.8,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		test('off-centre group with rotation - pivots about the group centre, not the canvas centre', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					...drawOpts,
					elements: [
						makeGroupElement([makeBoxElement({ color: 0xff8800 })], {
							rotation: 30,
							x: 0,
							y: 0,
							width: 0.4,
							height: 0.4,
						}),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			await expect(img.canvasImage).toMatchImageSnapshot()
		})

		// A child in a rotated group must render identically to the same box standalone, even when it
		// overflows the image (a nested layer must not clip it in the un-rotated frame). Both fully opaque
		// and translucent children are covered, since the translucent path composites through a layer.
		test.each([1, 0.5])(
			'a rotated group whose child overflows the image matches the box standalone (opacity %s)',
			async (opacity) => {
				const pos = { x: 0.4, y: 0.2, width: 1.0, height: 0.6 }

				const standalone = Image.create(72, 58, 1, null)
				await GraphicsLayeredButtonRenderer.draw(
					standalone,
					makeStyle({ ...drawOpts, elements: [makeBoxElement({ ...pos, rotation: 45, opacity })] }),
					new Set(),
					null,
					DEFAULT_PADDING
				)

				const grouped = Image.create(72, 58, 1, null)
				await GraphicsLayeredButtonRenderer.draw(
					grouped,
					makeStyle({
						...drawOpts,
						elements: [
							makeGroupElement([makeBoxElement({ x: 0, y: 0, width: 1, height: 1, opacity })], {
								...pos,
								rotation: 45,
							}),
						],
					}),
					new Set(),
					null,
					DEFAULT_PADDING
				)

				const a = standalone.canvasImage.getContext('2d').getImageData(0, 0, 72, 58).data
				const b = grouped.canvasImage.getContext('2d').getImageData(0, 0, 72, 58).data
				let differing = 0
				for (let i = 0; i < a.length; i += 4) {
					if (Math.abs(a[i + 3] - b[i + 3]) > 8) differing++ // compare per-pixel coverage (alpha)
				}
				expect(differing).toBe(0)
			}
		)
	})

	describe('gauge element', () => {
		const DEFAULT_STOPS: ButtonGraphicsGaugeDrawElement['stops'] = [
			{ value: 0, color: 0x00ff00, gradient: false },
			{ value: 66, color: 0xffff00, gradient: false },
			{ value: 85, color: 0xff0000, gradient: false },
		]

		function makeGaugeElement(overrides: Partial<ButtonGraphicsGaugeDrawElement> = {}): ButtonGraphicsGaugeDrawElement {
			return {
				...ELEMENT_BASE,
				id: 'gauge-1',
				type: 'gauge',
				x: 0,
				y: 0,
				width: 1,
				height: 1,
				rotation: 0,
				value: 50,
				min: 0,
				max: 100,
				origin: 0,
				symmetric: false,
				orientation: 'horizontal',
				reverse: false,
				trackWidth: 100,
				startAngle: 0,
				endAngle: 360,
				ringWidth: 20,
				roundedEnds: true,
				fillEnabled: true,
				multiColour: true,
				fillWidth: 100,
				stops: DEFAULT_STOPS,
				markerEnabled: false,
				markerColor: 0xffffff,
				markerWidth: 15,
				trackStyle: 'transparent',
				trackAmount: 70,
				...overrides,
				markerValue: overrides.markerValue ?? null,
			}
		}

		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		async function drawGauge(gauge: ButtonGraphicsGaugeDrawElement, size = { w: 72, h: 58 }): Promise<Canvas> {
			const img = Image.create(size.w, size.h, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [gauge] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			return img.canvasImage
		}

		test('value=0 - only inactive background visible', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 0 }))).toMatchImageSnapshot()
		})

		test('value=50 - first segment partially active', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 50 }))).toMatchImageSnapshot()
		})

		test('value=75 - two segments active (green + yellow), red inactive', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 75 }))).toMatchImageSnapshot()
		})

		test('value=100 - all segments active, no inactive', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 100 }))).toMatchImageSnapshot()
		})

		test('reverse=true - fills from right', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 50, reverse: true }))).toMatchImageSnapshot()
		})

		test('multiColour=false - single color for entire active region', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 75, multiColour: false }))).toMatchImageSnapshot()
		})

		test('trackStyle=dimmed - inactive portions darkened', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 50, trackStyle: 'dimmed', trackAmount: 70 }))
			).toMatchImageSnapshot()
		})

		test('trackAmount=0 - inactive portions invisible', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 50, trackAmount: 0 }))).toMatchImageSnapshot()
		})

		test('trackAmount=100 - inactive same as active color', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 50, trackAmount: 100 }))).toMatchImageSnapshot()
		})

		test('orientation=vertical reverse=false - fills from bottom', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 50, orientation: 'vertical' }))).toMatchImageSnapshot()
		})

		test('orientation=vertical reverse=true - fills from top', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 50, orientation: 'vertical', reverse: true }))
			).toMatchImageSnapshot()
		})

		test('empty stops - nothing drawn', async () => {
			await expect(await drawGauge(makeGaugeElement({ stops: [] }))).toMatchImageSnapshot()
		})

		test('single segment - full bar one color', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 50, stops: [{ value: 0, color: 0x0088ff }] }))
			).toMatchImageSnapshot()
		})

		// Helper: draw a gauge on top of a dark box so inactive transparent arcs are visible
		async function drawRing(
			overrides: Partial<ButtonGraphicsGaugeDrawElement>,
			size = { w: 72, h: 72 }
		): Promise<Canvas> {
			const img = Image.create(size.w, size.h, 1, null)
			const bg = makeBoxElement({ color: 0x222222 })
			const gauge = makeGaugeElement({ orientation: 'ring', ...overrides })
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements: [bg, gauge] }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			return img.canvasImage
		}

		test('ring value=33 - one color, within first segment', async () => {
			await expect(await drawRing({ value: 33 })).toMatchImageSnapshot()
		})

		test('ring value=50 - midway through first segment', async () => {
			await expect(await drawRing({ value: 50 })).toMatchImageSnapshot()
		})

		test('ring value=66 - exactly at first segment boundary', async () => {
			await expect(await drawRing({ value: 66 })).toMatchImageSnapshot()
		})

		test('ring value=75 - crossing into yellow segment', async () => {
			await expect(await drawRing({ value: 75 })).toMatchImageSnapshot()
		})

		test('ring value=90 - crossing into red segment', async () => {
			await expect(await drawRing({ value: 90 })).toMatchImageSnapshot()
		})

		test('ring value=0 - inactive arc only (dark bg makes it visible)', async () => {
			await expect(await drawRing({ value: 0 })).toMatchImageSnapshot()
		})

		test('ring value=100 - fully active', async () => {
			await expect(await drawRing({ value: 100 })).toMatchImageSnapshot()
		})

		test('ring value=75 dimmed inactive - both halves clearly visible', async () => {
			await expect(await drawRing({ value: 75, trackStyle: 'dimmed', trackAmount: 40 })).toMatchImageSnapshot()
		})

		test('ring reverse=true value=75 - counter-clockwise', async () => {
			await expect(await drawRing({ value: 75, reverse: true })).toMatchImageSnapshot()
		})

		test('ring thin ringWidth=8', async () => {
			await expect(await drawRing({ value: 75, ringWidth: 8 })).toMatchImageSnapshot()
		})

		test('ring thick ringWidth=40', async () => {
			await expect(await drawRing({ value: 75, ringWidth: 40 })).toMatchImageSnapshot()
		})

		test('ring multiColour=false value=75 - single color active', async () => {
			await expect(await drawRing({ value: 75, multiColour: false })).toMatchImageSnapshot()
		})

		test('ring roundedEnds=false value=75 - flat ends', async () => {
			await expect(await drawRing({ value: 75, roundedEnds: false })).toMatchImageSnapshot()
		})

		test('ring in non-square element - stays circular', async () => {
			await expect(await drawRing({ value: 50 }, { w: 72, h: 58 })).toMatchImageSnapshot()
		})

		test('unsorted stops - sorted before rendering', async () => {
			await expect(
				await drawGauge(
					makeGaugeElement({
						value: 75,
						stops: [
							{ value: 85, color: 0xff0000 },
							{ value: 0, color: 0x00ff00 },
							{ value: 66, color: 0xffff00 },
						],
					})
				)
			).toMatchImageSnapshot()
		})

		// --- Value mapping: min / max / origin / symmetric ---

		test('min/max maps an arbitrary range onto the gauge', async () => {
			// Audio-style range: value 0 sits ~91% of the way along -232..24
			await expect(await drawGauge(makeGaugeElement({ value: 0, min: -232, max: 24 }))).toMatchImageSnapshot()
		})

		test('negative range with auto origin fills from the minimum (not backwards)', async () => {
			// Reported bug: a volume gauge -80..0 with the default ("auto") origin. Value -20 sits 75% along
			// the track, and the fill must grow from the quiet end (min) up to 75% rather than from 0dB backwards.
			await expect(
				await drawGauge(makeGaugeElement({ value: -20, min: -80, max: 0, origin: null }))
			).toMatchImageSnapshot()
		})

		test('origin at midpoint - pan fills right of centre', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 75, origin: 50, stops: [{ value: 0, color: 0x00aaff }] }))
			).toMatchImageSnapshot()
		})

		test('origin at midpoint - pan fills left of centre', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 25, origin: 50, stops: [{ value: 0, color: 0x00aaff }] }))
			).toMatchImageSnapshot()
		})

		test('symmetric - fill grows both ways from origin (stereo width)', async () => {
			await expect(
				await drawGauge(
					makeGaugeElement({ value: 60, origin: 50, symmetric: true, stops: [{ value: 0, color: 0x00ff88 }] })
				)
			).toMatchImageSnapshot()
		})

		// --- Track width: fill is wider than the (narrowed) track ---

		test('trackWidth=40 - fill wider than track', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 60, trackWidth: 40 }))).toMatchImageSnapshot()
		})

		test('vertical trackWidth=50 - narrow track, full-width fill', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 60, orientation: 'vertical', trackWidth: 50 }))
			).toMatchImageSnapshot()
		})

		test('ring trackWidth=50 - track narrower than fill within ring width', async () => {
			await expect(await drawRing({ value: 75, trackWidth: 50 })).toMatchImageSnapshot()
		})

		test('fillWidth=40 - fill narrower than track', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 60, fillWidth: 40 }))).toMatchImageSnapshot()
		})

		test('vertical fillWidth=50 - narrow fill, full-width track', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 60, orientation: 'vertical', fillWidth: 50 }))
			).toMatchImageSnapshot()
		})

		test('ring fillWidth=50 - fill narrower than track within ring width', async () => {
			await expect(await drawRing({ value: 75, fillWidth: 50 })).toMatchImageSnapshot()
		})

		test('fillWidth=40 within trackWidth=70 - fill sits inside a narrowed track', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 60, trackWidth: 70, fillWidth: 40 }))
			).toMatchImageSnapshot()
		})

		// --- Fill toggle ---

		test('fillEnabled=false - only the track renders', async () => {
			await expect(await drawGauge(makeGaugeElement({ value: 75, fillEnabled: false }))).toMatchImageSnapshot()
		})

		// --- Gradient stops ---

		test('gradient stop - blends toward the next stop color', async () => {
			await expect(
				await drawGauge(
					makeGaugeElement({
						value: 100,
						stops: [
							{ value: 0, color: 0x00ff00, gradient: true },
							{ value: 100, color: 0xff0000, gradient: false },
						],
					})
				)
			).toMatchImageSnapshot()
		})

		test('first stop not at zero - anchored so no gap forms', async () => {
			await expect(
				await drawGauge(
					makeGaugeElement({
						value: 100,
						stops: [
							{ value: 40, color: 0x00ff00 },
							{ value: 80, color: 0xff0000 },
						],
					})
				)
			).toMatchImageSnapshot()
		})

		test('stop color with alpha - semi-transparent fill', async () => {
			// 0x8000ff00 is 50%-transparent green (alpha packed into the top byte, inverted).
			await expect(
				await drawGauge(makeGaugeElement({ value: 100, multiColour: false, stops: [{ value: 0, color: 0x8000ff00 }] }))
			).toMatchImageSnapshot()
		})

		// --- Marker ---

		test('marker - line at value, rounded caps with roundedEnds', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 50, markerEnabled: true, markerValue: null, markerColor: 0xffffff }))
			).toMatchImageSnapshot()
		})

		test('marker - independent value follows its own position in either direction', async () => {
			const drawW = 72 - DEFAULT_PADDING.x * 2
			const drawH = 58 - DEFAULT_PADDING.y * 2
			const markerInset = (drawH * 0.15) / 2
			const markerX = (value: number) =>
				DEFAULT_PADDING.x + markerInset + (value / 100) * (drawW - markerInset * 2)

			for (const [value, markerValue] of [
				[25, 75],
				[75, 25],
			]) {
				const canvas = await drawGauge(
					makeGaugeElement({ value, markerValue, markerEnabled: true, markerColor: 0xffffff })
				)
				const data = canvas.getContext('2d').getImageData(0, 0, 72, 58).data
				const y = Math.round(DEFAULT_PADDING.y + drawH / 2)
				const whiteXs = Array.from({ length: 72 }, (_, x) => x).filter((x) => {
					if (x < DEFAULT_PADDING.x + 8 || x > 72 - DEFAULT_PADDING.x - 8) return false
					const pixel = (y * 72 + x) * 4
					return (
						data[pixel] > 230 && data[pixel + 1] > 230 && data[pixel + 2] > 230 && data[pixel + 3] > 0
					)
				})
				const whiteCenter = (Math.min(...whiteXs) + Math.max(...whiteXs)) / 2
				expect(Math.abs(whiteCenter - markerX(markerValue))).toBeLessThanOrEqual(1)
			}
		})

		test('marker - flat caps when roundedEnds=false', async () => {
			await expect(
				await drawGauge(makeGaugeElement({ value: 50, markerEnabled: true, markerColor: 0xffffff, roundedEnds: false }))
			).toMatchImageSnapshot()
		})

		test('marker - mirrors in symmetric mode', async () => {
			await expect(
				await drawGauge(
					makeGaugeElement({
						value: 60,
						origin: 50,
						symmetric: true,
						markerEnabled: true,
						markerColor: 0xffffff,
						stops: [{ value: 0, color: 0x00ff88 }],
					})
				)
			).toMatchImageSnapshot()
		})

		test('ring marker - arc bead following the curve', async () => {
			await expect(
				await drawRing({ value: 50, markerEnabled: true, markerColor: 0xffffff, markerWidth: 25 })
			).toMatchImageSnapshot()
		})

		test('marker stays within the gauge bounds at every value (no overhang, consistent size)', async () => {
			// A sub-bounds gauge so any marker overhang would land outside its own box (and would make the
			// gauge look wider at value min/max). The painted content must stay within [gaugeLeft, gaugeRight]
			// for every value - i.e. the same width regardless of value.
			const pos = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }
			const drawW = 72 - DEFAULT_PADDING.x * 2
			const gaugeLeft = DEFAULT_PADDING.x + pos.x * drawW
			const gaugeRight = gaugeLeft + pos.width * drawW

			for (const value of [0, 50, 100]) {
				const canvas = await drawGauge(
					makeGaugeElement({ ...pos, value, markerEnabled: true, markerColor: 0xffffff, markerWidth: 40 })
				)
				const data = canvas.getContext('2d').getImageData(0, 0, 72, 58).data
				let minX = 72
				let maxX = -1
				for (let y = 0; y < 58; y++) {
					for (let px = 0; px < 72; px++) {
						if (data[(y * 72 + px) * 4 + 3] > 10) {
							if (px < minX) minX = px
							if (px > maxX) maxX = px
						}
					}
				}
				expect(minX).toBeGreaterThanOrEqual(Math.floor(gaugeLeft) - 1) // no overhang past the left edge
				expect(maxX).toBeLessThanOrEqual(Math.ceil(gaugeRight) + 1) // nor the right edge
			}
		})

		// --- Circular start/end angle (gap positioning) ---

		test('ring partial arc - gap at the bottom (270° arc)', async () => {
			await expect(await drawRing({ value: 75, startAngle: 225, endAngle: 135 })).toMatchImageSnapshot()
		})

		test('ring partial arc - rounded track ends follow roundedEnds', async () => {
			await expect(
				await drawRing({ value: 40, startAngle: 225, endAngle: 135, roundedEnds: true })
			).toMatchImageSnapshot()
		})

		test('ring partial arc - flat track ends when roundedEnds=false', async () => {
			await expect(
				await drawRing({ value: 40, startAngle: 225, endAngle: 135, roundedEnds: false })
			).toMatchImageSnapshot()
		})
	})

	describe('css color formats', () => {
		const drawOpts = { decoration: ButtonGraphicsDecorationType.Border, show_status_icons: false } as const

		async function renderCanvas(elements: SomeButtonGraphicsDrawElement[]) {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ ...drawOpts, elements }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			return img.canvasImage
		}

		const renderPng = async (elements: SomeButtonGraphicsDrawElement[]): Promise<Buffer> =>
			(await renderCanvas(elements)).toBuffer('image/png')

		// Every css form of red must render identically to the packed-number form (0xff0000)
		test.each([
			['hex', '#ff0000'],
			['hex short', '#f00'],
			['rgb', 'rgb(255, 0, 0)'],
			['rgb spaces', 'rgb(255 0 0)'],
			['hsl', 'hsl(0, 100%, 50%)'],
		])('text color as %s renders identical to the numeric form', async (_name, css) => {
			const fromString = await renderPng([makeTextElement({ color: css })])
			const fromNumber = await renderPng([makeTextElement({ color: 0xff0000 })])
			expect(fromString.equals(fromNumber)).toBe(true)
		})

		test('box element with a css color string', async () => {
			await expect(await renderCanvas([makeBoxElement({ color: '#00c800' })])).toMatchImageSnapshot()
		})

		test('text outline as a css color string draws an outline', async () => {
			await expect(await renderCanvas([makeTextElement({ outlineColor: 'rgb(255, 0, 0)' })])).toMatchImageSnapshot()
		})

		test('a fully transparent css outline draws no outline', async () => {
			const cssTransparent = await renderPng([makeTextElement({ outlineColor: 'rgba(0, 0, 0, 0)' })])
			const numericTransparent = await renderPng([makeTextElement({ outlineColor: 0xff000000 })]) // alpha byte 0xff = transparent
			expect(cssTransparent.equals(numericTransparent)).toBe(true)
		})
	})

	describe('element geometry', () => {
		// A 72x58 image with 2px padding and no decoration leaves a 68x54 content area at (2, 2)
		async function drawGeometry(elements: SomeButtonGraphicsDrawElement[]): Promise<ElementGeometry[]> {
			const img = Image.create(72, 58, 1, null)
			return GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({ decoration: ButtonGraphicsDecorationType.None, elements }),
				new Set(),
				null,
				DEFAULT_PADDING
			)
		}

		function rectOf(entry: ElementGeometry) {
			const { x, y, width, height } = entry.bounds
			return { x, y, width, height }
		}

		test('resolves a top-level element against the content bounds', async () => {
			const geometry = await drawGeometry([makeBoxElement({ id: 'a', x: 0.25, y: 0.5, width: 0.5, height: 0.25 })])

			expect(geometry).toHaveLength(1)
			expect(rectOf(geometry[0])).toEqual({ x: 2 + 17, y: 2 + 27, width: 34, height: 13.5 })
			expect(geometry[0].rotations).toEqual([])
		})

		test('emits parents before their children, in draw order', async () => {
			const geometry = await drawGeometry([
				makeBoxElement({ id: 'under' }),
				makeGroupElement([makeBoxElement({ id: 'child' })], { id: 'g' }),
			])

			expect(geometry.map((entry) => entry.id)).toEqual(['under', 'g', 'child'])
		})

		test('composes a child against its group, not the content bounds', async () => {
			// Group occupies the right half; the child fills the left half of that
			const geometry = await drawGeometry([
				makeGroupElement([makeBoxElement({ id: 'child', width: 0.5 })], { id: 'g', x: 0.5, width: 0.5 }),
			])

			expect(rectOf(geometry[1])).toEqual({ x: 2 + 34, y: 2, width: 17, height: 54 })
		})

		test('squareCoords records the pre-square group bounds but gives children the square space', async () => {
			const geometry = await drawGeometry([
				makeGroupElement([makeBoxElement({ id: 'child' })], { id: 'g', squareCoords: true }),
			])

			expect(rectOf(geometry[0])).toEqual({ x: 2, y: 2, width: 68, height: 54 })
			// The square is 54x54, centred horizontally within the 68-wide group
			expect(rectOf(geometry[1])).toEqual({ x: 2 + 7, y: 2, width: 54, height: 54 })
		})

		test('a rotated element records a rotation about its own bounds', async () => {
			const geometry = await drawGeometry([makeBoxElement({ id: 'a', rotation: 30 })])

			expect(geometry[0].rotations).toEqual([{ pivot: geometry[0].bounds, angle: 30 }])
		})

		test('nested rotations accumulate outermost-first, pivoting about the square group space', async () => {
			const geometry = await drawGeometry([
				makeGroupElement([makeBoxElement({ id: 'child', rotation: 40 })], {
					id: 'g',
					rotation: 25,
					squareCoords: true,
				}),
			])

			const [groupEntry, childEntry] = geometry
			// The group rotates about the square space it hands its children, not its own wider bounds
			const groupPivot = groupEntry.rotations[0].pivot
			expect({ x: groupPivot.x, y: groupPivot.y, width: groupPivot.width, height: groupPivot.height }).toEqual({
				x: 2 + 7,
				y: 2,
				width: 54,
				height: 54,
			})

			expect(childEntry.rotations).toEqual([
				{ pivot: groupPivot, angle: 25 },
				{ pivot: childEntry.bounds, angle: 40 },
			])
		})

		test('hidden and disabled elements still report their geometry', async () => {
			const img = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					elements: [
						makeBoxElement({ id: 'hidden' }),
						makeBoxElement({ id: 'off', enabled: false }),
						makeBoxElement({ id: 'shown' }),
					],
				}),
				new Set(['hidden']),
				null,
				DEFAULT_PADDING
			)

			expect(geometry.map((entry) => entry.id)).toEqual(['hidden', 'off', 'shown'])
		})
	})

	describe('raster element', () => {
		/** A raster of a 16x16 green square, at the top left of the canvas */
		function makeRasterElement(
			overrides: Partial<ButtonGraphicsRasterDrawElement> = {}
		): ButtonGraphicsRasterDrawElement {
			return {
				...ELEMENT_BASE,
				id: 'raster-1',
				type: 'raster',
				x: 0.25,
				y: 0.25,
				width: 0.5,
				height: 0.5,
				rotation: 0,
				image: makeDataUrl(16, 16, '#00ff00'),
				renderedAt: { bounds: { x: 0, y: 0, width: 1, height: 1 }, rotations: [] },
				...overrides,
			}
		}

		function pixelAt(img: Image, x: number, y: number): number[] {
			return Array.from(img.canvasImage.getContext('2d').getImageData(x, y, 1, 1).data)
		}

		/**
		 * Draw a raster, as rendered when its element was placed by `renderedWithin`
		 * @param within The elements of the button now, given the raster to place
		 */
		async function drawRaster(
			within: (raster: ButtonGraphicsRasterDrawElement) => SomeButtonGraphicsDrawElement[],
			renderedWithin: (raster: ButtonGraphicsRasterDrawElement) => SomeButtonGraphicsDrawElement[] = within,
			overrides: Partial<ButtonGraphicsRasterDrawElement> = {},
			hidden: ReadonlySet<string> = new Set()
		): Promise<{ img: Image; geometry: ElementGeometry[] }> {
			const makeStyleOf = (elements: SomeButtonGraphicsDrawElement[]) =>
				makeStyle({ decoration: ButtonGraphicsDecorationType.None, elements })

			// Where the element was placed when its raster was rendered
			const renderedGeometry = await GraphicsLayeredButtonRenderer.draw(
				Image.create(72, 58, 1, null),
				makeStyleOf(renderedWithin(makeRasterElement(overrides))),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			const renderedAt = renderedGeometry.find((entry) => entry.id === 'raster-1')!

			const img = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyleOf(within(makeRasterElement({ ...overrides, renderedAt }))),
				hidden,
				null,
				DEFAULT_PADDING
			)
			return { img, geometry }
		}

		test('is drawn 1:1 at the origin when still where it was rendered, whatever its transforms', async () => {
			const { img } = await drawRaster((raster) => [makeGroupElement([raster], { rotation: 45, x: 0.5 })], undefined, {
				rotation: 30,
			})

			expect(pixelAt(img, 8, 8)).toEqual([0, 255, 0, 255])
			expect(pixelAt(img, 15, 15)).toEqual([0, 255, 0, 255])
			// Still within the clip to the button
			expect(pixelAt(img, 1, 1)[3]).toBe(0)
			expect(pixelAt(img, 16, 16)[3]).toBe(0)
		})

		test('follows its element when it has moved since it was rendered', async () => {
			const { img } = await drawRaster(
				(raster) => [makeGroupElement([raster], { x: 0.25 })],
				(raster) => [makeGroupElement([raster], { x: 0 })]
			)

			// A quarter of the 68px content area to the right
			expect(pixelAt(img, 8, 8)[3]).toBe(0)
			expect(pixelAt(img, 8 + 17, 8)).toEqual([0, 255, 0, 255])
			expect(pixelAt(img, 15 + 17, 15)).toEqual([0, 255, 0, 255])
			expect(pixelAt(img, 16 + 17, 8)[3]).toBe(0)
		})

		test('follows its element when a parent has rotated since it was rendered', async () => {
			const { img } = await drawRaster(
				(raster) => [makeGroupElement([raster], { rotation: 90 })],
				(raster) => [makeGroupElement([raster], { rotation: 0 })]
			)

			// Rotated a quarter turn about the centre of the group, which fills the content area (2, 2, 68, 54)
			expect(pixelAt(img, 8, 8)[3]).toBe(0)
			const [x, y] = [36 - (14.5 - 29), 29 + (14.5 - 36)]
			expect(pixelAt(img, Math.floor(x), Math.floor(y))).toEqual([0, 255, 0, 255])
		})

		test('is drawn with its opacity, and that of its parents', async () => {
			const { img } = await drawRaster((raster) => [makeGroupElement([raster], { opacity: 0.5 })], undefined, {
				opacity: 0.5,
			})

			expect(pixelAt(img, 8, 8)[3]).toBeCloseTo(64, -1)
		})

		test('is not drawn when hidden or disabled', async () => {
			const hidden = await drawRaster((raster) => [raster], undefined, {}, new Set(['raster-1']))
			expect(pixelAt(hidden.img, 8, 8)[3]).toBe(0)

			const disabled = await drawRaster((raster) => [raster], undefined, { enabled: false })
			expect(pixelAt(disabled.img, 8, 8)[3]).toBe(0)
		})

		test('is not drawn when it was rendered with no area to map from', async () => {
			const img = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.draw(
				img,
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					elements: [
						makeRasterElement({ renderedAt: { bounds: { x: 0, y: 0, width: 0, height: 10 }, rotations: [] } }),
					],
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)
			expect(pixelAt(img, 8, 8)[3]).toBe(0)
		})

		test('reports the geometry of the element it replaces', async () => {
			const within = (element: SomeButtonGraphicsDrawElement) => [makeGroupElement([element], { rotation: 20 })]
			const bounds = { x: 0.1, y: 0.2, width: 0.5, height: 0.3, rotation: 15 }

			const { geometry: rasterGeometry } = await drawRaster((raster) => within(raster), undefined, bounds)
			const textGeometry = await GraphicsLayeredButtonRenderer.draw(
				Image.create(72, 58, 1, null),
				makeStyle({
					decoration: ButtonGraphicsDecorationType.None,
					elements: within(makeTextElement({ id: 'raster-1', ...bounds })),
				}),
				new Set(),
				null,
				DEFAULT_PADDING
			)

			expect(rasterGeometry).toEqual(textGeometry)
		})
	})

	describe('drawSingleElement', () => {
		test('draws only the element, laid out as within the whole button', async () => {
			const box = makeBoxElement({ id: 'target', x: 0.25, y: 0.25, width: 0.5, height: 0.5, color: 0x00ff00 })
			const style = makeStyle({
				decoration: ButtonGraphicsDecorationType.None,
				elements: [
					makeBoxElement({ id: 'sibling', color: 0xff0000 }),
					makeGroupElement([box, makeBoxElement({ id: 'sibling-2', color: 0x0000ff })], {
						x: 0.5,
						width: 0.5,
						rotation: 20,
					}),
				],
			})

			const single = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.drawSingleElement(single, style, 'target', DEFAULT_PADDING)

			const full = Image.create(72, 58, 1, null)
			const fullGeometry = await GraphicsLayeredButtonRenderer.draw(
				full,
				style,
				new Set(['sibling', 'sibling-2']),
				null,
				DEFAULT_PADDING
			)

			expect(single.buffer().equals(full.buffer())).toBe(true)
			expect(geometry).toEqual(fullGeometry.find((entry) => entry.id === 'target'))
		})

		test('draws an element that a reference draws, laid out within the reference', async () => {
			const reference: ButtonGraphicsReferenceDrawElement = {
				...ELEMENT_BASE,
				id: 'ref',
				type: 'reference',
				x: 0.25,
				y: 0.1,
				width: 0.75,
				height: 0.8,
				rotation: 15,
				children: [
					makeBoxElement({ id: 'remote-box', color: 0xff0000 }),
					makeTextElement({ id: 'remote-text', width: 0.5, text: 'Hi', outlineColor: 0x000000 }),
				],
			}
			const style = makeStyle({ decoration: ButtonGraphicsDecorationType.None, elements: [reference] })

			const single = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.drawSingleElement(
				single,
				style,
				'remote-text',
				DEFAULT_PADDING
			)

			const full = Image.create(72, 58, 1, null)
			const fullGeometry = await GraphicsLayeredButtonRenderer.draw(
				full,
				style,
				new Set(['remote-box']),
				null,
				DEFAULT_PADDING
			)

			expect(single.buffer().equals(full.buffer())).toBe(true)
			expect(geometry).toEqual(fullGeometry.find((entry) => entry.id === 'remote-text'))
		})

		test("doesn't draw the decoration, but still lays out within the content area", async () => {
			const style = makeStyle({
				decoration: ButtonGraphicsDecorationType.TopBar,
				pushed: true,
				elements: [makeBoxElement({ id: 'target' })],
			})

			const img = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.drawSingleElement(img, style, 'target', DEFAULT_PADDING)

			const fullGeometry = await GraphicsLayeredButtonRenderer.draw(
				Image.create(72, 58, 1, null),
				style,
				new Set(),
				null,
				DEFAULT_PADDING
			)
			expect(geometry).toEqual(fullGeometry.find((entry) => entry.id === 'target'))

			// The top bar area is left empty
			const data = img.canvasImage.getContext('2d').getImageData(2, 2, 68, 1).data
			expect(data.some((value, i) => i % 4 === 3 && value !== 0)).toBe(false)
		})

		test('ignores the opacity of the element and its parents, as the preview applies those', async () => {
			const style = makeStyle({
				decoration: ButtonGraphicsDecorationType.None,
				elements: [
					makeGroupElement(
						[
							makeBoxElement({ id: 'opaque', width: 0.5 }),
							makeBoxElement({ id: 'faded', x: 0.5, width: 0.5, opacity: 0.5 }),
						],
						{ opacity: 0.25 }
					),
				],
			})

			const opaque = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.drawSingleElement(opaque, style, 'opaque', DEFAULT_PADDING)
			expect(opaque.canvasImage.getContext('2d').getImageData(10, 29, 1, 1).data[3]).toBe(255)

			const faded = Image.create(72, 58, 1, null)
			await GraphicsLayeredButtonRenderer.drawSingleElement(faded, style, 'faded', DEFAULT_PADDING)
			expect(faded.canvasImage.getContext('2d').getImageData(60, 29, 1, 1).data[3]).toBe(255)
		})

		test('returns null for an unknown element', async () => {
			const img = Image.create(72, 58, 1, null)
			const geometry = await GraphicsLayeredButtonRenderer.drawSingleElement(
				img,
				makeStyle({ elements: [makeBoxElement()] }),
				'missing',
				DEFAULT_PADDING
			)
			expect(geometry).toBeNull()
		})
	})
})
