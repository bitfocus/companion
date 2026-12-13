import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionLostOverlay } from '../ConnectionLostOverlay.js'

describe('ConnectionLostOverlay', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.setSystemTime(1000)
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('names the server it is trying to reach', () => {
		render(<ConnectionLostOverlay />)

		expect(screen.getByRole('alertdialog', { name: 'Connection lost' })).toBeInTheDocument()
		expect(screen.getByRole('status')).toHaveTextContent(`Trying to reach ${window.location.host}`)
	})

	it('counts how long the connection has been lost, outside the status so it is not announced every second', () => {
		render(<ConnectionLostOverlay />)
		const dialog = screen.getByRole('alertdialog')
		expect(dialog).toHaveTextContent('0s')

		act(() => {
			vi.advanceTimersByTime(65_000)
		})
		expect(dialog).toHaveTextContent('1m 05s')
		expect(screen.getByRole('status')).not.toHaveTextContent('1m 05s')
	})
})
