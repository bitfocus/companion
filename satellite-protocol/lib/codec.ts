import {
	SATELLITE_BITMAP_FORMATS,
	SATELLITE_CONTROL_EVENTS,
	SATELLITE_VARIABLE_ENCODINGS,
	type SatelliteBitmapFormat,
	type SatelliteControlEvent,
	type SatelliteVariableEncoding,
} from './constants.js'

/**
 * Keys that could pollute the prototype chain if parsed params were ever copied onto a normal object
 * downstream. The parsed object is prototype-less, so these are harmless on it directly, but they are
 * dropped anyway.
 */
export const BANNED_PROPS: ReadonlySet<string> = new Set([
	'__proto__',
	'constructor',
	'prototype',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__',
])

/**
 * The parameters of a Satellite API message.
 * A parameter given without a value (`FLAG`) is `true`, anything else is the raw string value.
 */
export type ParsedParams = Record<string, string | true | undefined>

/**
 * Arguments for a Satellite API message to be sent
 */
export type SatelliteMessageArgs = Record<string, string | number | boolean>

/**
 * Check if Satellite API value is falsey
 */
export const isFalsey = (val: unknown): boolean => {
	// eslint-disable-next-line no-extra-boolean-cast
	return (typeof val === 'string' && val.toLowerCase() == 'false') || val == '0' || !Boolean(val)
}

/**
 * Check if Satellite API value is truthy
 */
export const isTruthy = (val: unknown): boolean => {
	return (
		!isFalsey(val) &&
		((typeof val === 'string' && (val.toLowerCase() == 'true' || val.toLowerCase() == 'yes')) || Number(val) >= 1)
	)
}

/**
 * Checks if parameter is one of the list and returns it if so.
 * If it is not in the list but a trueish value, the defaultVal will be returned.
 * Otherwise returns null.
 */
export function parseStringParamWithBooleanFallback<T extends string>(
	list: T[],
	defaultVal: T,
	parameter: unknown
): T | null {
	const param = String(parameter) as T
	if (list.includes(param)) {
		return param
	}
	if (isTruthy(parameter)) {
		return defaultVal
	}
	return null
}

/**
 * Validate a client-reported bitmap format, falling back to `rgb` when absent or unknown.
 * Older satellites won't send a format, and we must never assume a decoder they didn't advertise.
 */
export function parseSatelliteBitmapFormat(value: string | boolean | undefined): SatelliteBitmapFormat {
	if (typeof value === 'string' && SATELLITE_BITMAP_FORMATS.includes(value as SatelliteBitmapFormat)) {
		return value as SatelliteBitmapFormat
	}
	return 'rgb'
}

/**
 * Validate a variable value encoding (ENCODING on SET-VARIABLE-VALUE/VARIABLE-VALUE, or VARIABLE_ENCODING on ADD-DEVICE).
 * Absent means `string`, as before the encoding existed.
 * @returns the encoding, or null if it is not one the protocol defines
 */
export function parseSatelliteVariableEncoding(value: string | true | undefined): SatelliteVariableEncoding | null {
	if (value === undefined) return 'string'
	if (typeof value === 'string' && SATELLITE_VARIABLE_ENCODINGS.includes(value as SatelliteVariableEncoding)) {
		return value as SatelliteVariableEncoding
	}
	return null
}

/**
 * Validate the EVENT of a CONTROL-EVENT.
 * @returns the event, or null if it is not one the protocol defines. Clients must ignore those, so that newer
 * versions can add more
 */
export function parseSatelliteControlEvent(value: string | true | undefined): SatelliteControlEvent | null {
	if (typeof value === 'string' && SATELLITE_CONTROL_EVENTS.includes(value as SatelliteControlEvent)) {
		return value as SatelliteControlEvent
	}
	return null
}

/**
 * Validate the comma-separated CONTROL_EVENTS of an ADD-DEVICE.
 * Absent means none. Unknown events are dropped, so that a client can ask for events a newer version defines.
 */
export function parseSatelliteControlEvents(value: string | true | undefined): SatelliteControlEvent[] {
	if (typeof value !== 'string') return []

	const events = new Set<SatelliteControlEvent>()
	for (const name of value.split(',')) {
		const event = parseSatelliteControlEvent(name)
		if (event) events.add(event)
	}
	return Array.from(events)
}

/**
 * Encode a variable value as the text to be base64 encoded into VALUE.
 * With the `string` encoding, a non-string value is sent as its text (objects as JSON) and undefined as an empty string.
 * With the `json` encoding, undefined is sent as null, as JSON can't describe it.
 */
export function encodeSatelliteVariableValue(value: unknown, encoding: SatelliteVariableEncoding): string {
	if (encoding === 'json') return JSON.stringify(value) ?? 'null'

	if (typeof value === 'string') return value
	if (value === undefined) return ''
	if (typeof value === 'number' || typeof value === 'boolean') return value.toString()
	return JSON.stringify(value) ?? ''
}

/**
 * Decode a variable value from the base64 decoded text of VALUE.
 * Throws if the `json` encoding is used and the text is not valid JSON.
 */
export function decodeSatelliteVariableValue(text: string, encoding: SatelliteVariableEncoding): unknown {
	if (encoding === 'json') return JSON.parse(text)
	return text
}

/**
 * Parse the parameters of a Satellite API message (the line, after the command name)
 */
export function parseLineParameters(line: string): ParsedParams {
	const makeSafe = (index: number) => {
		return index === -1 ? Number.POSITIVE_INFINITY : index
	}

	const fragments = ['']
	let quotes = 0

	let i = 0
	while (i < line.length) {
		// Find the next characters of interest
		const spaceIndex = makeSafe(line.indexOf(' ', i))
		const slashIndex = makeSafe(line.indexOf('\\', i))
		const quoteIndex = makeSafe(line.indexOf('"', i))

		// Find which is closest
		const o = Math.min(spaceIndex, slashIndex, quoteIndex)
		if (!isFinite(o)) {
			// None were found, copy the remainder and stop
			const slice = line.substring(i)
			fragments[fragments.length - 1] += slice

			break
		} else {
			// copy the slice before this character
			const slice = line.substring(i, o)
			fragments[fragments.length - 1] += slice

			const c = line[o]
			if (c == '\\') {
				// If char is a slash, the character following it is of interest
				// Future: does this consider non \" chars?
				fragments[fragments.length - 1] += line[o + 1] ?? ''

				i = o + 2
			} else {
				i = o + 1

				// Figure out what the char was
				if (c === '"') {
					quotes ^= 1
				} else if (!quotes && c === ' ') {
					fragments.push('')
				} else {
					fragments[fragments.length - 1] += c
				}
			}
		}
	}

	const res: ParsedParams = Object.create(null)

	for (const fragment of fragments) {
		// Split on the first `=` only, keeping the rest of the value intact. A plain
		// `split('=', 2)` would truncate at the first `=`, which corrupts values that
		// legitimately contain it - e.g. the base64 `=` padding of a `data:` url bitmap,
		// breaking image decoding.
		const splitIndex = fragment.indexOf('=')
		if (splitIndex === -1) {
			// Skip empty fragments (from consecutive/leading/trailing spaces) and dangerous keys
			if (fragment === '' || BANNED_PROPS.has(fragment)) continue
			res[fragment] = true
		} else {
			const key = fragment.substring(0, splitIndex)
			if (key === '' || BANNED_PROPS.has(key)) continue
			res[key] = fragment.substring(splitIndex + 1)
		}
	}

	return res
}

/**
 * The keys a message can carry. Anything else (a space, `=` or `"`) would break the message apart
 */
const MESSAGE_KEY_PATTERN = /^[A-Za-z0-9_-]+$/

/**
 * Quote a string value, escaping the characters {@link parseLineParameters} treats specially inside quotes.
 * A newline can't be escaped, as messages are split into lines before they are parsed.
 */
function quoteValue(value: string): string {
	if (/[\r\n]/.test(value)) throw new Error('Satellite message values must not contain newlines')
	return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`
}

/**
 * Format a Satellite API message, including the terminating newline.
 * Booleans are sent as `1`/`0`, numbers bare and strings quoted (with `\` and `"` escaped).
 * Throws if a key isn't a plain identifier, a number isn't finite, or a string value contains a newline,
 * as any of those would produce a message the receiver can't parse back.
 */
export function formatSatelliteMessage(
	messageName: string,
	status: 'OK' | 'ERROR' | null,
	deviceId: string | null,
	args: SatelliteMessageArgs
): string {
	return formatSatelliteLine(messageName, status, deviceId, args) + '\n'
}

/**
 * Format a Satellite API message without its terminating newline, as the handshake prologue needs it.
 * See `formatSatelliteMessage`.
 */
export function formatSatelliteLine(
	messageName: string,
	status: 'OK' | 'ERROR' | null,
	deviceId: string | null,
	args: SatelliteMessageArgs
): string {
	const chunks: string[] = [messageName]
	if (status) chunks.push(status)
	if (deviceId) chunks.push(`DEVICEID=${quoteValue(deviceId)}`)

	for (const [key, value] of Object.entries(args)) {
		if (!MESSAGE_KEY_PATTERN.test(key)) throw new Error(`Invalid satellite message key: ${JSON.stringify(key)}`)

		let valueStr: string
		if (typeof value === 'boolean') {
			valueStr = value ? '1' : '0'
		} else if (typeof value === 'number') {
			if (!Number.isFinite(value)) throw new Error(`Satellite message value for ${key} must be a finite number`)
			valueStr = value.toString()
		} else {
			valueStr = quoteValue(value)
		}
		chunks.push(`${key}=${valueStr}`)
	}

	return chunks.join(' ')
}

/**
 * Split a received line into the command name and the parameters body, at the first space.
 * The command is returned as received; Companion matches it case-insensitively.
 */
export function splitSatelliteCommand(line: string): { command: string; body: string } {
	const i = line.indexOf(' ')
	return {
		command: i === -1 ? line : line.slice(0, i),
		body: i === -1 ? '' : line.slice(i + 1),
	}
}

export interface SatelliteLineBufferResult {
	/** The complete lines received, without their terminating newline (or a trailing carriage return) */
	lines: string[]
	/**
	 * True when a line exceeded the maximum length, whether complete or not. It and anything after it have been
	 * discarded, and the connection should be closed as it can't be resynchronised.
	 */
	overflow: boolean
}

/** The parts of the WHATWG TextDecoder used here, which node and browsers both provide */
interface StreamingTextDecoder {
	decode(input?: Uint8Array, options?: { stream?: boolean }): string
}
declare const TextDecoder: new (label: 'utf-8') => StreamingTextDecoder

/**
 * Accumulates data received from a socket and splits it into lines (messages).
 */
export class SatelliteLineBuffer {
	readonly #maxLineLength: number
	#buffer = ''
	#decoder: StreamingTextDecoder | null = null

	/**
	 * @param maxLineLength - the maximum length of a line, eg `MAX_LINE_LENGTH`
	 */
	constructor(maxLineLength: number) {
		this.#maxLineLength = maxLineLength
	}

	/**
	 * Add received data. Bytes are decoded as UTF-8, and may end in the middle of a character, which is completed by
	 * the next bytes pushed
	 */
	push(data: string | Uint8Array): SatelliteLineBufferResult {
		if (typeof data === 'string') {
			this.#buffer += data
		} else {
			this.#decoder ??= new TextDecoder('utf-8')
			this.#buffer += this.#decoder.decode(data, { stream: true })
		}

		const lines: string[] = []
		let offset = 0
		let i: number
		let overflow = false
		while ((i = this.#buffer.indexOf('\n', offset)) !== -1) {
			const line = this.#buffer.slice(offset, i)
			if (line.length > this.#maxLineLength) {
				overflow = true
				break
			}
			lines.push(line.endsWith('\r') ? line.slice(0, -1) : line)
			offset = i + 1
		}
		this.#buffer = this.#buffer.slice(offset)

		// Also guard against a peer streaming data forever without ever sending a newline,
		// which would otherwise grow the buffer unbounded ("buffer bomb").
		if (this.#buffer.length > this.#maxLineLength) overflow = true
		if (overflow) this.#buffer = ''

		return { lines, overflow }
	}

	/**
	 * Discard any incomplete line, eg when the connection is reset
	 */
	clear(): void {
		this.#buffer = ''
		this.#decoder = null
	}
}
