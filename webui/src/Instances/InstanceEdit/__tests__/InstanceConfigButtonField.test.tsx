import { fireEvent, render, screen } from '@testing-library/react'
import { TRPCClientError } from '@trpc/client'
import { describe, expect, it, vi } from 'vitest'
import type { CompanionInputFieldButtonExtended } from '@companion-app/shared/Model/Options.js'
import { InstanceConfigButtonField } from '../InstanceConfigButtonField.js'

function renderButton(
	field: Partial<CompanionInputFieldButtonExtended>,
	isDirty: boolean,
	press: (fieldId: string) => Promise<void> = async () => {}
) {
	const definition: CompanionInputFieldButtonExtended = {
		id: 'rescan',
		type: 'button',
		label: 'Rescan',
		disabledWhileDirty: false,
		pressState: 'ready',
		...field,
	}
	render(<InstanceConfigButtonField inputId="input" definition={definition} isDirty={isDirty} press={press} />)
	return screen.getByRole('button', { name: 'Rescan' })
}

describe('InstanceConfigButtonField', () => {
	it('presses the field when ready', () => {
		const press = vi.fn(async () => {})
		fireEvent.click(renderButton({}, false, press))

		expect(press).toHaveBeenCalledWith('rescan')
	})

	it('is disabled until the module handles it', () => {
		expect(renderButton({ pressState: 'unavailable' }, false)).toBeDisabled()
	})

	it('is disabled while running', () => {
		expect(renderButton({ pressState: 'running' }, false)).toBeDisabled()
	})

	it('is disabled while there are unsaved changes, only when the field asks for it', () => {
		const blocked = renderButton({ disabledWhileDirty: true }, true)
		expect(blocked).toBeDisabled()
		expect(blocked).toHaveAttribute('title', 'Save your changes first')
	})

	it('ignores unsaved changes by default', () => {
		expect(renderButton({}, true)).toBeEnabled()
	})

	it('shows the error of a failed press', async () => {
		const error = TRPCClientError.from({
			error: { message: 'Device offline', code: -32603, data: { code: 'SERVICE_UNAVAILABLE', userError: true } },
		})
		fireEvent.click(
			renderButton({}, false, async () => {
				throw error
			})
		)

		expect(await screen.findByText('Device offline')).toBeInTheDocument()
	})
})
