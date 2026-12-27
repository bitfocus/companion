import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ExecutionModeButton } from '../ExecutionModeButton'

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
