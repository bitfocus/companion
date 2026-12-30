import { faKeyboard } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DropdownChoice } from '@companion-app/shared/Model/Common.js'
import { useKeyboardLayoutMap } from '~/Hooks/useKeyboardLayoutMap.js'
import { Button } from './Button.js'
import { DropdownInputField } from './DropdownInputField.js'
import { InputGroup } from './Form.js'
import { KEYBOARD_KEY_CODES, keyboardKeyLabel } from './KeyboardKeyCodes.js'

/** Keys which only modify another, so are skipped while waiting for a key to be pressed */
const MODIFIER_CODES = new Set([
	'ShiftLeft',
	'ShiftRight',
	'ControlLeft',
	'ControlRight',
	'AltLeft',
	'AltRight',
	'MetaLeft',
	'MetaRight',
	'CapsLock',
	'Fn',
])

interface KeyboardKeyInputFieldProps {
	id: string | undefined
	/** The `KeyboardEvent.code` of the key, or null when none is chosen */
	value: string | null
	setValue: (value: string) => void
	disabled: boolean
}

/**
 * Pick a key on the keyboard: press it, or choose it from a list. The value is the `KeyboardEvent.code`, so it is
 * the same physical key whatever the keyboard layout
 */
export function KeyboardKeyInputField({
	id,
	value,
	setValue,
	disabled,
}: KeyboardKeyInputFieldProps): React.JSX.Element {
	const layoutMap = useKeyboardLayoutMap()
	const [capturing, setCapturing] = useState(false)

	const choices = useMemo(() => {
		const codes = value && !KEYBOARD_KEY_CODES.includes(value) ? [value, ...KEYBOARD_KEY_CODES] : KEYBOARD_KEY_CODES
		return codes.map((code): DropdownChoice<string> => ({ id: code, label: keyboardKeyLabel(code, layoutMap) }))
	}, [value, layoutMap])

	useEffect(() => {
		if (!capturing || disabled) return

		const onKeyDown = (e: KeyboardEvent) => {
			if (MODIFIER_CODES.has(e.code) || !e.code) return
			// The key is the value, so it mustn't also do whatever it normally does
			e.preventDefault()
			e.stopPropagation()

			setValue(e.code)
			setCapturing(false)
		}

		window.addEventListener('keydown', onKeyDown, { capture: true })
		return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
	}, [capturing, disabled, setValue])

	const toggleCapturing = useCallback(() => setCapturing((v) => !v), [])
	const stopCapturing = useCallback(() => setCapturing(false), [])

	return (
		<InputGroup>
			<DropdownInputField<string>
				htmlName={id}
				className="flex-1"
				choices={choices}
				value={value ?? ''}
				setValue={setValue}
				disabled={disabled}
				checkValid={(v) => !!v}
			/>
			<Button
				color="secondary"
				active={capturing}
				disabled={disabled}
				onClick={toggleCapturing}
				onBlur={stopCapturing}
				title={capturing ? 'Press a key, or click to cancel' : 'Press a key to choose it'}
			>
				<FontAwesomeIcon icon={faKeyboard} />
				{capturing && <span className="ms-1">Press a key…</span>}
			</Button>
		</InputGroup>
	)
}
