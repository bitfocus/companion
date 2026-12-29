import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useKeyboardLayoutMap } from '~/Hooks/useKeyboardLayoutMap.js'
import { keyboardKeyLabel } from '../KeyboardKeyCodes.js'
import { KeyboardKeyInputField } from '../KeyboardKeyInputField.js'
import { MenuPortalContext } from '../MenuPortalContext.js'

function renderField(value: string | null, disabled = false) {
	const setValue = vi.fn()
	const utils = render(
		<MenuPortalContext.Provider value={document.body}>
			<KeyboardKeyInputField id="key" value={value} setValue={setValue} disabled={disabled} />
		</MenuPortalContext.Provider>
	)
	return { ...utils, setValue }
}

describe('keyboardKeyLabel', () => {
	it.each([
		['KeyQ', 'Q'],
		['Digit1', '1'],
		['ArrowLeft', '←'],
		['PageDown', 'Page Down'],
		['Numpad5', 'Numpad 5'],
		['NumpadAdd', 'Numpad +'],
		['MediaPlayPause', 'Media Play Pause'],
		['F5', 'F5'],
	])('labels %s as %s', (code, label) => {
		expect(keyboardKeyLabel(code, null)).toBe(label)
	})

	it('uses the character from the keyboard layout', () => {
		const layout = new Map([
			['KeyZ', 'y'],
			['Semicolon', 'ö'],
			['Space', ' '],
		])
		expect(keyboardKeyLabel('KeyZ', layout)).toBe('Y')
		expect(keyboardKeyLabel('Semicolon', layout)).toBe('Ö')
		// Not a printable label
		expect(keyboardKeyLabel('Space', layout)).toBe('Space')
		// Not in the layout
		expect(keyboardKeyLabel('PageUp', layout)).toBe('Page Up')
	})
})

describe('KeyboardKeyInputField', () => {
	it('shows the label of the key', () => {
		renderField('PageDown')
		expect(screen.getByRole('combobox')).toHaveValue('Page Down')
	})

	it('sets the next key pressed', async () => {
		const { setValue } = renderField(null)
		await userEvent.click(screen.getByTitle('Press a key to choose it'))
		expect(screen.getByText('Press a key…')).toBeInTheDocument()

		// Modifiers alone are skipped
		fireEvent.keyDown(window, { code: 'ShiftLeft', key: 'Shift' })
		expect(setValue).not.toHaveBeenCalled()

		const event = new KeyboardEvent('keydown', { code: 'PageDown', key: 'PageDown', cancelable: true })
		act(() => {
			window.dispatchEvent(event)
		})
		expect(setValue).toHaveBeenCalledWith('PageDown')
		expect(event.defaultPrevented).toBe(true)
		expect(screen.queryByText('Press a key…')).not.toBeInTheDocument()

		// Stops listening once a key is set
		fireEvent.keyDown(window, { code: 'KeyA', key: 'a' })
		expect(setValue).toHaveBeenCalledTimes(1)
	})

	it('cancels when clicked again', async () => {
		const { setValue } = renderField('KeyA')
		const button = screen.getByTitle('Press a key to choose it')
		await userEvent.click(button)
		await userEvent.click(button)
		expect(screen.queryByText('Press a key…')).not.toBeInTheDocument()

		fireEvent.keyDown(window, { code: 'KeyB', key: 'b' })
		expect(setValue).not.toHaveBeenCalled()
	})

	it('does not listen when disabled', () => {
		renderField('KeyA', true)
		expect(screen.getByTitle('Press a key to choose it')).toBeDisabled()
	})

	it('shows a key which is not in the list', () => {
		renderField('Lang1')
		expect(screen.getByRole('combobox')).toHaveValue('Lang1')
	})
})

describe('useKeyboardLayoutMap', () => {
	afterEach(() => {
		Reflect.deleteProperty(navigator, 'keyboard')
	})

	it('is null without the Keyboard API', () => {
		const { result } = renderHook(() => useKeyboardLayoutMap())
		expect(result.current).toBeNull()
	})

	it('reads the layout again when it changes', async () => {
		let layout = new Map([['KeyZ', 'z']])
		const keyboard = Object.assign(new EventTarget(), { getLayoutMap: async () => layout })
		Object.defineProperty(navigator, 'keyboard', { value: keyboard, configurable: true })

		const { result } = renderHook(() => useKeyboardLayoutMap())
		await waitFor(() => expect(result.current?.get('KeyZ')).toBe('z'))

		layout = new Map([['KeyZ', 'y']])
		act(() => {
			keyboard.dispatchEvent(new Event('layoutchange'))
		})
		await waitFor(() => expect(result.current?.get('KeyZ')).toBe('y'))
	})
})
