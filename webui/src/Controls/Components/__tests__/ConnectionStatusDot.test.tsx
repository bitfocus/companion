import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { InstanceStatusEntry } from '@companion-app/shared/Model/InstanceStatus.js'
import { RootAppStoreContext, type RootAppStore } from '~/Stores/RootAppStore.js'
import { ConnectionStatusDot } from '../ConnectionStatusDot.js'

function renderDot(enabled: boolean | null, status: Partial<InstanceStatusEntry> | undefined) {
	const store = {
		connections: { getInfo: () => (enabled === null ? undefined : { enabled }) },
		instanceStatuses: { getStatus: () => status },
	} as unknown as RootAppStore
	const { container } = render(
		<RootAppStoreContext.Provider value={store}>
			<ConnectionStatusDot connectionId="conn1" />
		</RootAppStoreContext.Provider>
	)
	return container.firstElementChild
}

describe('ConnectionStatusDot', () => {
	it('shows a good connection', () => {
		const dot = renderDot(true, { category: 'good', level: 'ok', message: null })
		expect(dot).toHaveAttribute('data-tone', 'good')
		expect(dot).toHaveAttribute('title', 'Connection: ok')
	})

	it('shows a failing connection with its message', () => {
		const dot = renderDot(true, { category: 'error', level: 'error', message: 'Connection refused' })
		expect(dot).toHaveAttribute('data-tone', 'error')
		expect(dot).toHaveAttribute('title', 'Connection: Connection refused')
	})

	it('shows a disabled connection as disabled, whatever its last status', () => {
		const dot = renderDot(false, { category: 'good', level: 'ok', message: null })
		expect(dot).toHaveAttribute('data-tone', 'disabled')
		expect(dot).toHaveAttribute('title', 'Connection: Disabled')
	})

	it('shows nothing for what is not a connection', () => {
		expect(renderDot(null, undefined)).toBeNull()
	})
})
