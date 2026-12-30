/**
 * The connection id of the internal module, which provides the actions and feedbacks built into Companion
 */
export const INTERNAL_CONNECTION_ID = 'internal'

/**
 * The connection id which provides each custom action as an action, and each custom feedback as a feedback. A reserved
 * label, as `internal` is
 */
export const CUSTOM_CONNECTION_ID = 'custom'

/**
 * Connection ids which are provided by Companion itself, rather than by a user created connection.
 * Entities referencing these are always valid, even though there is no connection with this id.
 */
const VIRTUAL_CONNECTION_IDS: ReadonlySet<string> = new Set([INTERNAL_CONNECTION_ID, CUSTOM_CONNECTION_ID])

/**
 * Check if a connection id refers to the internal module
 */
export function isInternalConnectionId(connectionId: string | null | undefined): boolean {
	return connectionId === INTERNAL_CONNECTION_ID
}

/**
 * Check if a connection id refers to the custom actions and custom feedbacks. Which of them depends on the type of the
 * entity, see `isCustomActionCall` and `isCustomFeedbackUse`
 */
export function isCustomConnectionId(connectionId: string | null | undefined): boolean {
	return connectionId === CUSTOM_CONNECTION_ID
}

/**
 * Check if the id (`connectionId:elementId`) of a composite element refers to a custom element, rather than one from a
 * module
 */
export function isCustomElementId(compositeElementId: string): boolean {
	return compositeElementId.startsWith(`${CUSTOM_CONNECTION_ID}:`)
}

/**
 * Check if a connection id refers to something provided by Companion itself (eg the internal module), rather than a user created connection
 */
export function isVirtualConnectionId(connectionId: string | null | undefined): boolean {
	return !!connectionId && VIRTUAL_CONNECTION_IDS.has(connectionId)
}

/**
 * Get the label to show for a connection id provided by Companion itself, or undefined for any other connection id
 */
export function getVirtualConnectionLabel(connectionId: string): string | undefined {
	switch (connectionId) {
		case INTERNAL_CONNECTION_ID:
			return 'internal'
		case CUSTOM_CONNECTION_ID:
			return 'Custom'
		default:
			return undefined
	}
}

/**
 * Get all of the connection ids provided by Companion itself
 */
export function getVirtualConnectionIds(): ReadonlySet<string> {
	return VIRTUAL_CONNECTION_IDS
}
