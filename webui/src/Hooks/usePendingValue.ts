import { useCallback, useState } from 'react'

/** Edits sent, whose echoes haven't all arrived */
export interface PendingEdits<T> {
	/** Each edit sent and not yet echoed, as json, oldest first */
	sent: string[]
	/** The latest edit */
	value: T
}

/**
 * The edits still pending once a new value arrives. The echo of an edit retires it and those before it; the latest
 * one's echo, or a value which isn't an echo (a change from elsewhere), ends them
 */
export function pendingAfterValue<T>(pending: PendingEdits<T> | null, valueJson: string): PendingEdits<T> | null {
	if (!pending) return null
	const index = pending.sent.indexOf(valueJson)
	if (index === -1 || index === pending.sent.length - 1) return null
	return { sent: pending.sent.slice(index + 1), value: pending.value }
}

/** The edits still pending once a save fails. Unless a newer edit is waiting, the value is shown again */
export function pendingAfterFailure<T>(pending: PendingEdits<T> | null, json: string): PendingEdits<T> | null {
	if (!pending) return null
	const index = pending.sent.indexOf(json)
	if (index === -1) return pending
	if (index === pending.sent.length - 1) return null
	return { sent: pending.sent.filter((_, i) => i !== index), value: pending.value }
}

/**
 * For a value which each edit replaces whole: until the latest edit's echo arrives, the edits are shown and the next
 * builds on them. Otherwise a quick second edit would undo the first
 */
export function usePendingValue<T>(
	value: T | undefined,
	setValue: (value: T) => Promise<void> | void
): [value: T | undefined, commit: (value: T) => void] {
	const [state, setState] = useState<{ seen: T | undefined; pending: PendingEdits<T> | null }>({
		seen: value,
		pending: null,
	})

	let pending = state.pending
	if (state.seen !== value) {
		pending = pendingAfterValue(pending, toJson(value))
		setState({ seen: value, pending })
	}
	const current = pending ? pending.value : value

	const commit = useCallback(
		(next: T) => {
			const json = toJson(next)
			setState((prev) => ({ ...prev, pending: { sent: [...(prev.pending?.sent ?? []), json], value: next } }))
			Promise.resolve(setValue(next)).catch(() =>
				setState((prev) => ({ ...prev, pending: pendingAfterFailure(prev.pending, json) }))
			)
		},
		[setValue]
	)

	return [current, commit]
}

function toJson(value: unknown): string {
	return JSON.stringify(value ?? null)
}
