import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useEffect, useMemo } from 'react'
import { isVirtualConnectionId } from '@companion-app/shared/ConnectionId.js'
import { assertNever } from '@companion-app/shared/Util.js'
import { Grid } from '~/Components/Grid'
import './Presets.css'
import { LoadingRetryOrError } from '~/Resources/Loading.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import type { ButtonsHistory } from '../ButtonsUrl.js'
import { LinkPresetsPages } from './LinkPresetsPages.js'
import { PresetDefinitionsStore, usePresetsDefinitions } from './PresetDefinitionsStore.js'
import { PresetsConnectionList } from './PresetsConnectionList.js'
import { PresetsSectionsList } from './PresetsSectionsList.js'
import type { PresetsSource } from './PresetsSource.js'

interface ConnectionPresetsProps {
	/** What the presets are being chosen from, or null while choosing one */
	source: PresetsSource | null
	setSource: (source: PresetsSource | null, history: ButtonsHistory) => void
}

export const ConnectionPresets = observer(function ConnectionPresets({ source, setSource }: ConnectionPresetsProps) {
	const { connections } = useContext(RootAppStoreContext)

	const clearSelection = useCallback(() => setSource(null, 'push'), [setSource])
	const selectConnection = useCallback(
		(connectionId: string) => setSource({ kind: 'connection', connectionId }, 'push'),
		[setSource]
	)
	const selectInstallation = useCallback(
		(peerId: string) => setSource({ kind: 'installation', peerId }, 'push'),
		[setSource]
	)

	const presetsDefinitionsStore = useMemo(() => new PresetDefinitionsStore(), [])

	const { isReady, loadError, restartSub } = usePresetsDefinitions(presetsDefinitionsStore)

	// A connection which has gone (or a stale link to one) leaves nothing to show, so go back to choosing.
	// The custom presets are not a connection, so are never missing, and nothing is missing from a list not yet known.
	const missingConnection =
		connections.isLoaded &&
		source?.kind === 'connection' &&
		!isVirtualConnectionId(source.connectionId) &&
		!connections.getInfo(source.connectionId)
	useEffect(() => {
		if (missingConnection) setSource(null, 'replace')
	}, [missingConnection, setSource])

	if (!isReady) {
		// Show loading or an error
		return (
			<Grid.Row>
				<LoadingRetryOrError error={loadError} dataReady={false} doRetry={restartSub} design="pulse" />
			</Grid.Row>
		)
	}

	switch (source?.kind) {
		case 'connection': {
			const { connectionId } = source
			return (
				<PresetsSectionsList
					key={connectionId}
					presets={presetsDefinitionsStore.presets.get(connectionId)}
					connectionInfo={connections.getInfo(connectionId)}
					selectedConnectionId={connectionId}
					clearSelectedConnectionId={clearSelection}
				/>
			)
		}
		case 'installation':
			return <LinkPresetsPages key={source.peerId} peerId={source.peerId} clearSelection={clearSelection} />
		case undefined:
			return (
				<PresetsConnectionList
					presetsDefinitionsStore={presetsDefinitionsStore}
					setConnectionId={selectConnection}
					setPeerId={selectInstallation}
				/>
			)
		default:
			assertNever(source)
			return null
	}
})
