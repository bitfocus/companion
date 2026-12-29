import type { DropdownChoice } from '@companion-app/shared/Model/Common.js'
import { DropdownChoiceSchema, type SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import type { UpdateConfigPanelMessage } from './IpcTypesNew.js'

/** The content a connection's config panel session has provided, on top of its static config fields */
export interface ConfigPanelOverlay {
	/** The choices of dropdowns with dynamicChoices, by field id */
	readonly choices: ReadonlyMap<string, DropdownChoice[]>
	/** The text of static-text fields, by field id */
	readonly text: ReadonlyMap<string, string>
	/** The ids of the buttons which have a handler */
	readonly buttons: ReadonlySet<string>
	/** The ids of the buttons with a press running */
	readonly runningButtons: ReadonlySet<string>
}

export interface SanitisedConfigPanelUpdate {
	choices: Map<string, DropdownChoice[]>
	text: Map<string, string>
	/** The ids of the buttons which have a handler, or null when they have not changed */
	buttons: Set<string> | null
	/** The ids of the fields the update could not be applied to */
	rejectedIds: string[]
}

/**
 * Check an update from the module against its config fields, as the module process is not trusted: choices are only
 * kept for dropdowns with dynamicChoices, text for static-text fields, and handlers for buttons. Malformed choices are
 * dropped.
 */
export function sanitiseConfigPanelUpdate(
	fields: SomeCompanionInputField[],
	update: UpdateConfigPanelMessage
): SanitisedConfigPanelUpdate {
	const fieldsById = new Map(fields.map((field) => [field.id, field]))
	const result: SanitisedConfigPanelUpdate = { choices: new Map(), text: new Map(), buttons: null, rejectedIds: [] }

	for (const [fieldId, choices] of Object.entries(update.choices ?? {})) {
		const field = fieldsById.get(fieldId)
		if (
			!field ||
			(field.type !== 'dropdown' && field.type !== 'multidropdown') ||
			!field.dynamicChoices ||
			!Array.isArray(choices)
		) {
			result.rejectedIds.push(fieldId)
			continue
		}

		const validChoices: DropdownChoice[] = []
		for (const choice of choices) {
			const parsed = DropdownChoiceSchema.safeParse(choice)
			if (parsed.success) validChoices.push(parsed.data)
		}
		result.choices.set(fieldId, validChoices)
	}

	for (const [fieldId, text] of Object.entries(update.text ?? {})) {
		const field = fieldsById.get(fieldId)
		if (field?.type !== 'static-text' || typeof text !== 'string') {
			result.rejectedIds.push(fieldId)
			continue
		}

		result.text.set(fieldId, text)
	}

	if (Array.isArray(update.buttons)) {
		result.buttons = new Set()
		for (const fieldId of update.buttons) {
			if (typeof fieldId !== 'string' || fieldsById.get(fieldId)?.type !== 'button') {
				result.rejectedIds.push(String(fieldId))
				continue
			}

			result.buttons.add(fieldId)
		}
	}

	return result
}

/**
 * The host side of a connection's config panel session: which session is running, and what it has provided.
 * The session id lets updates sent by a session which has since been stopped be told apart from the next one's.
 */
export class ConfigPanelSessionState {
	readonly #fields: SomeCompanionInputField[]

	#session: {
		id: number
		choices: Map<string, DropdownChoice[]>
		text: Map<string, string>
		buttons: Set<string>
		runningButtons: Set<string>
		/** Aborted when the session ends, to end the presses waiting on it */
		ended: AbortController
	} | null = null
	#nextSessionId = 1

	constructor(fields: SomeCompanionInputField[]) {
		this.#fields = fields
	}

	/** The content of the running session, or null when there is none */
	get overlay(): ConfigPanelOverlay | null {
		return this.#session
	}

	/** Start a session, returning its id, or null when one is already running */
	start(): number | null {
		if (this.#session) return null

		const id = this.#nextSessionId++
		this.#session = {
			id,
			choices: new Map(),
			text: new Map(),
			buttons: new Set(),
			runningButtons: new Set(),
			ended: new AbortController(),
		}
		return id
	}

	/** Stop the running session, returning its id, or null when there is none */
	stop(): number | null {
		const id = this.#session?.id ?? null
		this.#end()
		return id
	}

	#end(): void {
		this.#session?.ended.abort(new Error('The config panel session has ended'))
		this.#session = null
	}

	/**
	 * Forget the session if it is still the running one, as the module failed to start it
	 * @returns whether it was forgotten
	 */
	abandon(sessionId: number): boolean {
		if (this.#session?.id !== sessionId) return false
		this.#end()
		return true
	}

	/**
	 * Apply an update from the module. It is dropped when it is for a session other than the running one.
	 * @returns whether the content changed, and the fields the update could not be applied to
	 */
	applyUpdate(update: UpdateConfigPanelMessage): { changed: boolean; rejectedIds: string[] } {
		const session = this.#session
		if (!session || session.id !== update.sessionId) return { changed: false, rejectedIds: [] }

		const sanitised = sanitiseConfigPanelUpdate(this.#fields, update)
		for (const [fieldId, choices] of sanitised.choices) session.choices.set(fieldId, choices)
		for (const [fieldId, text] of sanitised.text) session.text.set(fieldId, text)
		if (sanitised.buttons) session.buttons = sanitised.buttons

		return {
			changed: sanitised.choices.size > 0 || sanitised.text.size > 0 || !!sanitised.buttons,
			rejectedIds: sanitised.rejectedIds,
		}
	}

	/**
	 * Begin a press of a button, when it has a handler and is not already running
	 * @returns the id of the session to send the press to, and a signal which aborts when that session ends, or null
	 * when the button can't be pressed
	 */
	beginPress(fieldId: string): { sessionId: number; sessionEnded: AbortSignal } | null {
		const session = this.#session
		if (!session?.buttons.has(fieldId) || session.runningButtons.has(fieldId)) return null

		session.runningButtons.add(fieldId)
		return { sessionId: session.id, sessionEnded: session.ended.signal }
	}

	/**
	 * End a press of a button
	 * @returns whether it was still running, in a session which is still running
	 */
	endPress(sessionId: number, fieldId: string): boolean {
		const session = this.#session
		if (session?.id !== sessionId) return false

		return session.runningButtons.delete(fieldId)
	}
}

/**
 * Show the content of a config panel session in the config fields: the choices of dynamic dropdowns, which are
 * 'ready' once the session has provided them, the text of static-text fields, and which buttons can be pressed
 */
export function applyConfigPanelOverlay(
	fields: SomeCompanionInputField[],
	overlay: ConfigPanelOverlay | null
): SomeCompanionInputField[] {
	if (!overlay) return fields

	return fields.map((field): SomeCompanionInputField => {
		switch (field.type) {
			case 'dropdown':
			case 'multidropdown': {
				const choices = field.dynamicChoices ? overlay.choices.get(field.id) : undefined
				return choices ? { ...field, choices, dynamicChoices: 'ready' as const } : field
			}
			case 'static-text': {
				const text = overlay.text.get(field.id)
				return text !== undefined ? { ...field, value: text } : field
			}
			case 'button': {
				if (overlay.runningButtons.has(field.id)) return { ...field, pressState: 'running' }
				return overlay.buttons.has(field.id) ? { ...field, pressState: 'ready' } : field
			}
			default:
				return field
		}
	})
}
