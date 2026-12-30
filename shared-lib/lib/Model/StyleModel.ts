import type z from 'zod'
import type { CompanionAlignment, CompanionTextSize } from '@companion-module/base'
import type { ControlLocationString } from './Common.js'
import type { HorizontalAlignmentSchema, TextStyleSchema, VerticalAlignmentSchema } from './Options.js'
import type { SomeButtonGraphicsDrawElement } from './StyleLayersModel.js'

export type DrawStyleModel = DrawStyleLayeredButtonModel

export interface DrawStyleButtonStateProps {
	pushed: boolean

	stepCurrent: number
	stepCount: number

	button_status: 'error' | 'warning' | 'good' | undefined
	action_running: boolean | undefined
}

export interface DrawStyleLayeredButtonModel extends DrawStyleButtonStateProps {
	style: 'button-layered'
	drawType: 'button' | 'pagenum' | 'pageup' | 'pagedown'

	elements: SomeButtonGraphicsDrawElement[]

	/**
	 * Set when the button shows a button of another installation (a remote button), to mark it as one in its status
	 * icons when it has a top bar: `unreachable` while it shows the last image from an installation that has dropped out.
	 * Undefined for any other button
	 */
	link_status?: 'ok' | 'unreachable'

	/**
	 * Location strings (e.g. '1/0/0') transitively referenced by this button's elements.
	 * Only populated for layered buttons that went through reference element resolution.
	 */
	referencedLocations?: ReadonlySet<ControlLocationString>

	/**
	 * How long until every expression in this button's elements which depends on the render clock (e.g.
	 * oscillate()) repeats, in ms. When set, the button must be re-rendered on each clock tick.
	 */
	clockCycleMs?: number
}

export interface DrawImageBuffer {
	buffer: Buffer | string | undefined // Can be a Buffer or a base64 string
	x: number | undefined
	y: number | undefined
	width: number | undefined
	height: number | undefined
	drawScale: number | undefined
	pixelFormat: 'RGB' | 'RGBA' | 'ARGB' | undefined
}

export interface ButtonStyleProperties {
	text: string
	textExpression: boolean | undefined

	size: CompanionTextSize
	alignment: CompanionAlignment
	pngalignment: CompanionAlignment

	color: ColorValue
	bgcolor: ColorValue
	show_topbar: boolean | 'default' | undefined

	png64: string | null
}

export enum ButtonGraphicsDecorationType {
	FollowDefault = 'default',
	TopBar = 'topbar',
	// BottomBar = 'bottombar', // Future
	Border = 'border',
	None = 'none',
}

/**
 * A button decoration that has been fully resolved (global default + per-button override), so it is
 * always a concrete value and never `FollowDefault`.
 */
export type ResolvedButtonGraphicsDecoration = Exclude<
	ButtonGraphicsDecorationType,
	ButtonGraphicsDecorationType.FollowDefault
>

export enum ButtonGraphicsShowStatusIcons {
	FollowDefault = 'default',
	ShowAll = 'all',
	None = 'none',
}

export enum ButtonGraphicsElementUsage {
	Automatic = 'auto',
	Text = 'text',
	Color = 'color',
	Image = 'image',
	/** Drives a surface's addressable LED strip/ring. Internally `leds`; shown in the UI as "Gauge". */
	Leds = 'leds',
}

export type HorizontalAlignment = z.infer<typeof HorizontalAlignmentSchema>
export type VerticalAlignment = z.infer<typeof VerticalAlignmentSchema>

export type TextStyle = z.infer<typeof TextStyleSchema>

export type CompositeElementOptionKey = `opt:${string}`

/** The key a composite element stores one of its options at, as defined by its connection */
export function compositeElementOptionKey(optionId: string): CompositeElementOptionKey {
	return `opt:${optionId}`
}

/** The option id of a key of a composite element, or null if the key is not one of its options */
export function parseCompositeElementOptionKey(key: string): string | null {
	return key.startsWith('opt:') ? key.slice(4) : null
}

/**
 * A color value for a button graphics element property.
 *
 * Modules may provide either a number (e.g. `0xFF0000` for red) or a css string (e.g. `'#FF0000'` or `rgb(255, 0, 0)` for red).
 */
export type ColorValue = number | string
