import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import type { PresetsSource } from '../PresetsSource.js'

vi.mock('../PresetDefinitionsStore.js', () => ({
	PresetDefinitionsStore: class {
		presets = new Map()
	},
	usePresetsDefinitions: () => ({ isReady: true, loadError: null, restartSub: () => undefined }),
}))

// What each source shows is covered elsewhere; this is about which source is shown
vi.mock('../PresetsSectionsList.js', () => ({ PresetsSectionsList: () => <div data-testid="sections" /> }))
vi.mock('../PresetsConnectionList.js', () => ({ PresetsConnectionList: () => <div data-testid="connections" /> }))
vi.mock('../LinkPresetsPages.js', () => ({ LinkPresetsPages: () => <div data-testid="link" /> }))

const { ConnectionPresets } = await import('../Presets.js')
const { RootAppStoreContext } = await import('~/Stores/RootAppStore.js')

function setup(source: PresetsSource | null, isLoaded = true) {
	const setSource = vi.fn()
	// Deep partial of the root store - only the connections are reached for
	const rootStore: any = {
		connections: {
			isLoaded,
			getInfo: (connectionId: string) => (connectionId === 'conn1' ? { label: 'One' } : undefined),
		},
	}
	const result = render(
		<RootAppStoreContext.Provider value={rootStore}>
			<ConnectionPresets source={source} setSource={setSource} />
		</RootAppStoreContext.Provider>
	)
	return { ...result, setSource }
}

describe('which presets are shown', () => {
	it('shows the presets of a connection', () => {
		const { getByTestId, setSource } = setup({ kind: 'connection', connectionId: 'conn1' })

		expect(getByTestId('sections')).toBeInTheDocument()
		expect(setSource).not.toHaveBeenCalled()
	})

	it('goes back to choosing for a connection which has gone', () => {
		const { setSource } = setup({ kind: 'connection', connectionId: 'gone' })

		// A correction, rather than somewhere to come back from
		expect(setSource).toHaveBeenCalledWith(null, 'replace')
	})

	it('keeps a connection while the connections are not known', () => {
		// As when the connections were lost with the server, and so cleared
		const { setSource } = setup({ kind: 'connection', connectionId: 'gone' }, false)

		expect(setSource).not.toHaveBeenCalled()
	})

	it('shows the custom presets, which are not a connection', () => {
		const { getByTestId, setSource } = setup({ kind: 'connection', connectionId: CUSTOM_CONNECTION_ID })

		expect(getByTestId('sections')).toBeInTheDocument()
		expect(setSource).not.toHaveBeenCalled()
	})
})
