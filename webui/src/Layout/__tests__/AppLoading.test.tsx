import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AppLoading } from '../AppSplash.js'

describe('AppLoading', () => {
	it('says which server it is trying to reach before it connects', () => {
		render(<AppLoading progress={0} connected={false} />)

		expect(screen.getByRole('heading', { name: 'Connecting to Companion' })).toBeInTheDocument()
		expect(screen.getByRole('status')).toHaveTextContent(`Trying to reach ${window.location.host}`)
	})

	it('shows the loading progress once connected', () => {
		render(<AppLoading progress={62.4} connected />)

		expect(screen.getByRole('heading', { name: 'Loading configuration' })).toBeInTheDocument()
		expect(screen.getByText('62%')).toBeInTheDocument()
		expect(screen.queryByRole('status')).not.toBeInTheDocument()
	})
})
