import z from 'zod'
import type { ObjectPatch } from '../Diff.js'
import type { LedGaugeDescription } from '../Graphics/GaugeLeds.js'
import type { SomeCompanionInputField } from './Options.js'

export interface ObjectsDiff<T> {
	added: Record<string, T>
	changed: Record<string, ObjectPatch<T>>
	removed: string[]
}

export interface AppVersionInfo {
	appVersion: string
	appBuild: string
}
export interface AppUpdateInfo {
	message: string
	message2: string | undefined
	link: string | undefined
}

/**
 * Status of the Linux udev rules that grant access to USB surfaces.
 * On non-Linux platforms `supported` is false and nothing else is meaningful.
 */
export interface UdevRulesStatus {
	/** Whether udev rules are relevant here (linux with usb, and not inside a container) */
	supported: boolean
	/** Which build/file is in use */
	mode: 'desktop' | 'headless'
	/** Whether the installed rules are out of date and need (re)applying */
	needsApply: boolean
	/** Absolute path to the generated rules file */
	generatedPath: string
	/** Absolute path the rules should be installed to */
	installedPath: string
	/** A shell command the user can run manually to apply the rules */
	applyCommand: string
	/** Whether Companion can apply the rules itself (desktop, pkexec available, local client) */
	canAutoApply: boolean
}

export interface ControlLocation {
	pageNumber: number
	row: number
	column: number
}

/**
 * A location as a `page/row/column` string, which its type comes from. It is branded so that one can only be made by
 * `formatLocation` or this schema, rather than written by hand
 */
export const zodControlLocationString = z
	.templateLiteral([z.number(), '/', z.number(), '/', z.number()])
	.brand<'ControlLocationString', 'inout'>()

export type ControlLocationString = z.output<typeof zodControlLocationString>

export interface EmulatorConfig {
	emulator_keyboard_grid_enable: boolean
	emulator_control_enable: boolean
	emulator_key_mappings: EmulatorKeyMapping[]
	emulator_prompt_fullscreen: boolean
	emulator_columns: number
	emulator_rows: number
}

/** A row of the emulator's custom key mappings table. A row being edited may be incomplete */
export interface EmulatorKeyMapping {
	/** The `KeyboardEvent.code` of the key */
	code: string | null
	row: number | null
	column: number | null
}

export interface EmulatorImage {
	x: number
	y: number
	buffer: string | false
}

export interface EmulatorLockedState {
	characterCount: number
}

export type EmulatorImageCache = Record<number, Record<number, string | false | undefined> | undefined>

/** What a bonjour-device field discovers: the query of a connection's module, or of a Link transport type */
export type BonjourQuerySource =
	| { type: 'connection'; connectionId: string; queryId: string }
	| { type: 'link-transport'; transportType: string; fieldId: string }

/** A query for services to discover, as a module manifest or a Link transport type describes one */
export interface BonjourQuery {
	type: string
	protocol: 'tcp' | 'udp'
	port?: number
	txt?: Record<string, string>
	addressFamily?: 'ipv4' | 'ipv6' | 'ipv4+6'
	/** Leave out services whose txt record has all of these values, eg this installation's own announcement */
	excludeTxt?: Record<string, string>
}

export interface ClientBonjourService {
	subId: string
	fqdn: string
	name: string
	/** The mDNS hostname, eg "device.local" */
	hostname: string
	/** The query it matched */
	type: string
	protocol: 'tcp' | 'udp'
	/** The index of the query it matched, in the order of the queries: the first is preferred */
	queryIndex: number
	port: number
	addresses: string[]
	txt: Record<string, string>
}

export type ClientBonjourEvent =
	| {
			type: 'up'
			service: ClientBonjourService
	  }
	| {
			type: 'down'
			fqdn: string
	  }

export interface EventDefinition {
	name: string
	description?: string
	options: SomeCompanionInputField[]
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ClientEventDefinition extends EventDefinition {}

export interface WrappedImage {
	image: string | null
	isUsed: boolean
	/** The button's background, as a css colour: all a control which shows only a colour gets of it */
	color: string
	/** The gauge the button drives a surface's leds with, or null when it drives none */
	leds: LedGaugeDescription | null
}

/**
 * The state of the config-fields editor for a connection/surface, as streamed to the UI.
 * A single subscription emits one of these whenever anything relevant changes (config saved,
 * module changed, enable/disable, child process ready/stopped/crashed), so the UI does not have
 * to reconcile a query, the instance-status subscription and derived running-state separately.
 */
export type ClientEditInstanceConfigState =
	| { type: 'loading' } // child exists but the config fields are not available yet
	| {
			type: 'config' // running: config fields are loaded
			fields: Array<SomeCompanionInputField>
			useNewLayout: boolean
			config?: unknown
			secrets?: unknown
	  }
	| { type: 'notRunning'; reason: 'disabled' | 'missing' | 'starting' | 'crashed' }
	| { type: 'error'; message: string } // failed to load the config fields (threw/timed out)

export type DropdownChoiceId = string | number
/**
 * An option for a dropdown input
 *
 * Available for actions/feedbacks/config
 */
export interface DropdownChoice<TId extends DropdownChoiceId = DropdownChoiceId> {
	/** Value of the option */
	id: TId
	/** Label to show to users */
	label: string
	/** Show the option but do not let it be picked */
	disabled?: boolean
}
