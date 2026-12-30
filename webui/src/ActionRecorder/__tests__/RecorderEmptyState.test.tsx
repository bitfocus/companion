import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { RecordSessionInfo } from '@companion-app/shared/Model/ActionRecorderModel.js'
import { RootAppStoreContext, type RootAppStore } from '~/Stores/RootAppStore.js'
import { RecorderEmptyState } from '../RecorderSession.js'

function renderEmptyState(anyCanRecord: boolean, session: Pick<RecordSessionInfo, 'isRunning' | 'connectionIds'>) {
	const store = {
		connections: {
			connections: new Map([['conn1', { hasRecordActionsHandler: anyCanRecord }]]),
		},
	} as unknown as RootAppStore
	render(
		<RootAppStoreContext.Provider value={store}>
			<RecorderEmptyState sessionInfo={{ id: 's1', actions: [], ...session }} />
		</RootAppStoreContext.Provider>
	)
}

describe('RecorderEmptyState', () => {
	it('says when no connection can record', () => {
		renderEmptyState(false, { isRunning: false, connectionIds: [] })
		expect(screen.getByText('No connections can record')).toBeInTheDocument()
	})

	it('says how to start when paused', () => {
		renderEmptyState(true, { isRunning: false, connectionIds: [] })
		expect(screen.getByText('Nothing recorded yet')).toBeInTheDocument()
	})

	it('asks for connections when recording without any', () => {
		renderEmptyState(true, { isRunning: true, connectionIds: [] })
		expect(screen.getByText('Recording…')).toBeInTheDocument()
		expect(screen.getByText(/Choose the connections to record from/)).toBeInTheDocument()
	})

	it('says actions will appear when recording from connections', () => {
		renderEmptyState(true, { isRunning: true, connectionIds: ['conn1'] })
		expect(screen.getByText(/actions they report appear here/)).toBeInTheDocument()
	})
})
