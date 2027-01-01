import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ActionExecutionMode } from '@companion-app/shared/Model/ActionExecutionMode.js'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { ExecutionModeButton } from '../ExecutionModeButton'
import { ExecutionModeField } from '../ExecutionModeField'
import { ExecutionModeContext, getChildExecutionMode } from '../ExecutionModes'

describe('ExecutionModeButton', () => {
	it.each([
		['concurrent', 'Execution mode: Concurrent'],
		['sequential', 'Execution mode: Sequential'],
	] as const)('says the mode of a %s list', (value, name) => {
		render(<ExecutionModeButton value={value} setValue={vi.fn()} />)

		expect(screen.getByRole('button', { name })).toBeInTheDocument()
	})

	it('offers both modes, each with what it does, and checks the current one', async () => {
		render(<ExecutionModeButton value="sequential" setValue={vi.fn()} />)

		await userEvent.click(screen.getByRole('button', { name: 'Execution mode: Sequential' }))

		const concurrent = await screen.findByRole('button', { name: /^Concurrent/ })
		const sequential = screen.getByRole('button', { name: /^Sequential/ })
		expect(concurrent).toHaveTextContent('Start every action at once')
		expect(sequential).toHaveTextContent('once the one before it has finished')
		expect(screen.getAllByLabelText('Selected')).toHaveLength(1)
		expect(sequential).toContainElement(screen.getByLabelText('Selected'))
	})

	it('sets the mode which is picked', async () => {
		const setValue = vi.fn()
		render(<ExecutionModeButton value="concurrent" setValue={setValue} />)

		await userEvent.click(screen.getByRole('button', { name: 'Execution mode: Concurrent' }))
		await userEvent.click(await screen.findByRole('button', { name: /^Sequential/ }))

		expect(setValue).toHaveBeenCalledExactlyOnceWith('sequential')
	})

	it('does nothing when the current mode is picked again', async () => {
		const setValue = vi.fn()
		render(<ExecutionModeButton value="concurrent" setValue={setValue} />)

		await userEvent.click(screen.getByRole('button', { name: 'Execution mode: Concurrent' }))
		await userEvent.click(await screen.findByRole('button', { name: /^Concurrent/ }))

		expect(setValue).not.toHaveBeenCalled()
	})
})

describe('ExecutionModeField', () => {
	function renderField(value: string, inherited: ActionExecutionMode | null, setValue = vi.fn()) {
		const utils = render(
			<ExecutionModeContext.Provider value={inherited}>
				<ExecutionModeField id="mode" value={value} setValue={setValue} disabled={false} />
			</ExecutionModeContext.Provider>
		)
		const trigger = utils.container.querySelector<HTMLButtonElement>('.dropdown-field-select-trigger')!
		return { trigger, setValue }
	}

	it.each([
		['inherit', 'sequential', 'Inherit (Sequential)'],
		['inherit', 'concurrent', 'Inherit (Concurrent)'],
		['inherit', null, 'Inherit'],
		['sequential', 'concurrent', 'Sequential'],
	] as const)('shows %s, inside %s actions, as %s', (value, inherited, label) => {
		const { trigger } = renderField(value, inherited)

		expect(trigger.textContent?.trim()).toBe(label)
	})

	it('offers inherit with the mode it resolves to, and the two modes', async () => {
		const { trigger } = renderField('inherit', 'sequential')

		await userEvent.click(trigger)

		const listbox = await screen.findByRole('listbox')
		expect(
			within(listbox)
				.getAllByRole('option')
				.map((o) => o.textContent)
		).toEqual(['Inherit (Sequential)', 'Concurrent', 'Sequential'])
	})

	it('sets the mode which is picked', async () => {
		const { trigger, setValue } = renderField('inherit', 'concurrent')

		await userEvent.click(trigger)
		await userEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'Sequential' }))

		expect(setValue).toHaveBeenCalledExactlyOnceWith('sequential')
	})
})

describe('getChildExecutionMode', () => {
	const fields: SomeCompanionInputField[] = [
		{ id: 'execution_mode', type: 'internal:execution_mode', label: 'Execution mode', default: 'inherit' },
	]

	it('passes on the mode it runs in for an entity without an execution mode field', () => {
		expect(getChildExecutionMode([], {}, 'sequential')).toBe('sequential')
		expect(getChildExecutionMode([], {}, null)).toBeNull()
	})

	it('uses the mode the field sets', () => {
		const options = { execution_mode: { isExpression: false, value: 'sequential' } } as const
		expect(getChildExecutionMode(fields, options, 'concurrent')).toBe('sequential')
		expect(getChildExecutionMode(fields, options, null)).toBe('sequential')
	})

	it('reads a value marked as an expression as the value, when the field disables expressions', () => {
		const options = { execution_mode: { isExpression: true, value: 'sequential' } } as const
		expect(getChildExecutionMode([{ ...fields[0], disableAutoExpression: true }], options, 'concurrent')).toBe(
			'sequential'
		)
		expect(getChildExecutionMode(fields, options, 'concurrent')).toBeNull()
	})

	it('passes on the mode it runs in when the field inherits, or has no value', () => {
		const options = { execution_mode: { isExpression: false, value: 'inherit' } } as const
		expect(getChildExecutionMode(fields, options, 'sequential')).toBe('sequential')
		expect(getChildExecutionMode(fields, {}, 'concurrent')).toBe('concurrent')
	})
})
