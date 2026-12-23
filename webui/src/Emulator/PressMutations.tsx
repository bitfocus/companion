import { useCallback, useEffect, useMemo } from 'react'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { trpc, useMutationExt } from '~/Resources/TRPC'
import { dsanMastercueKeymap, EmulatorKeyTracker, keyboardKeymap, logitecKeymap } from './Keymaps.js'

type ButtonPressFn = (location: ControlLocation, pressed: boolean) => void

export function useButtonPressHandler(emulatorId: string): ButtonPressFn {
	const pressedMutation = useMutationExt(trpc.surfaces.emulatorPressed.mutationOptions())

	return useCallback(
		(location: ControlLocation, pressed: boolean) => {
			if (!emulatorId) return
			if (pressed) {
				console.log('emulator:press', emulatorId, location)
				pressedMutation.mutate({
					id: emulatorId,
					column: location.column,
					row: location.row,
					pressed: true,
				})
			} else {
				console.log('emulator:release', emulatorId, location)
				pressedMutation.mutate({
					id: emulatorId,
					column: location.column,
					row: location.row,
					pressed: false,
				})
			}
		},
		[pressedMutation, emulatorId]
	)
}

function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false
	return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

export function useKeyboardListener(emulatorId: string, enableExtendedKeymap: boolean): void {
	const pressedMutation = useMutationExt(trpc.surfaces.emulatorPressed.mutationOptions())

	const keymap = useMemo(() => {
		if (enableExtendedKeymap) {
			return { ...keyboardKeymap, ...logitecKeymap, ...dsanMastercueKeymap }
		} else {
			return keyboardKeymap
		}
	}, [enableExtendedKeymap])

	// Outlives keymap changes, so a held key still releases the button it pressed
	const tracker = useMemo(() => new EmulatorKeyTracker(), [])

	// Register key handlers
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (!emulatorId || isTypingTarget(e.target)) return

			const target = tracker.keyDown(keymap, e)
			if (target) {
				console.log('emulator:press', emulatorId, target)
				pressedMutation.mutate({
					id: emulatorId,
					column: target[0],
					row: target[1],
					pressed: true,
				})
			}
		}

		const onKeyUp = (e: KeyboardEvent) => {
			if (!emulatorId) return

			const target = tracker.keyUp(e)
			if (target) {
				console.log('emulator:release', emulatorId, target)
				pressedMutation.mutate({
					id: emulatorId,
					column: target[0],
					row: target[1],
					pressed: false,
				})
			}
		}

		document.addEventListener('keydown', onKeyDown)
		document.addEventListener('keyup', onKeyUp)

		return () => {
			document.removeEventListener('keydown', onKeyDown)
			document.removeEventListener('keyup', onKeyUp)
		}
	}, [pressedMutation, tracker, keymap, emulatorId])
}
