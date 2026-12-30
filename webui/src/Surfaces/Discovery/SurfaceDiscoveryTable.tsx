import { faCheck, faPlus, faSearch } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from '@tanstack/react-router'
import { toJS } from 'mobx'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useRef } from 'react'
import { ParseExpression, ResolveExpression } from '@companion-app/shared/Expressions.js'
import type { SatelliteConnectionInfo } from '@companion-app/shared/Model/Satellite.js'
import type {
	ClientDiscoveredSurfaceInfoPlugin,
	ClientDiscoveredSurfaceInfoSatellite,
} from '@companion-app/shared/Model/Surfaces.js'
import { Button } from '~/Components/Button'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { Table } from '~/Components/Table.js'
import { useMutationErrorHandler } from '~/Hooks/useMutationErrorHandler'
import { useSatelliteStatus } from '~/Hooks/useSatelliteStatus.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { assertNever, useComputed } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { satelliteEntryIdForConnection } from '../Satellites/SatelliteEntries.js'
import { SetupSatelliteModal, type SetupSatelliteModalRef } from './SetupSatelliteModal.js'
import { useSurfaceDiscoveryContext } from './SurfaceDiscoveryContext.js'

export const SurfaceDiscoveryTable = observer(function SurfaceDiscoveryTable() {
	const handleError = useMutationErrorHandler()
	const navigate = useNavigate()

	const { discoveredSurfaces } = useSurfaceDiscoveryContext()
	const satelliteConnections = useSatelliteStatus()?.connections ?? []

	const setupSatelliteRef = useRef<SetupSatelliteModalRef>(null)

	const showSetupSatellite = useCallback((surfaceInfo: ClientDiscoveredSurfaceInfoSatellite) => {
		setupSatelliteRef.current?.show(surfaceInfo)
	}, [])

	const addRemotePluginSurfaceMutation = useMutationExt(trpc.surfaces.outbound.add.mutationOptions())
	const addConnection = useCallback(
		(surfaceInfo: ClientDiscoveredSurfaceInfoPlugin) => {
			addRemotePluginSurfaceMutation
				.mutateAsync({
					instanceId: surfaceInfo.instanceId,
					connectionId: surfaceInfo.id,
				})
				.then((id) => {
					void navigate({ to: '/surfaces/remote/$connectionId', params: { connectionId: id } })
				})
				.catch(handleError('Failed to setup connection'))
		},
		[addRemotePluginSurfaceMutation, navigate, handleError]
	)

	return (
		<>
			<SetupSatelliteModal ref={setupSatelliteRef} />

			<Table>
				<thead>
					<tr>
						<th>Name</th>
						<th>Address</th>
						<th>&nbsp;</th>
					</tr>
				</thead>
				<tbody>
					{Object.entries(discoveredSurfaces).map(([id, svc]) => {
						switch (svc?.surfaceType) {
							case 'satellite':
								return (
									<SatelliteRow
										key={id}
										surfaceInfo={svc}
										connections={satelliteConnections}
										showSetupSatellite={showSetupSatellite}
									/>
								)
							case 'plugin':
								return <PluginSurfaceRow key={id} surfaceInfo={svc} addConnection={addConnection} />
							case undefined:
								return null
							default:
								assertNever(svc)
								return null
						}
					})}
					{Object.values(discoveredSurfaces).length === 0 && (
						<tr>
							<td colSpan={7}>
								<NonIdealState icon={faSearch} text="Searching for remote surfaces" />
							</td>
						</tr>
					)}
				</tbody>
			</Table>
		</>
	)
})

interface SatelliteRowProps {
	surfaceInfo: ClientDiscoveredSurfaceInfoSatellite
	connections: SatelliteConnectionInfo[]
	showSetupSatellite: (surfaceInfo: ClientDiscoveredSurfaceInfoSatellite) => void
}

function SatelliteRow({ surfaceInfo, connections, showSetupSatellite }: SatelliteRowProps) {
	const navigate = useNavigate()

	// Matched by the key it announced, so only a client which encrypts can be matched
	const connection = surfaceInfo.fingerprint
		? connections.find((c) => c.fingerprint === surfaceInfo.fingerprint)
		: undefined

	const addressesSet = new Set(
		surfaceInfo.addresses.filter((address) => {
			// Skip ipv6 link-local
			return !address.startsWith('fe80::')
		})
	)
	if (addressesSet.size === 0) return null

	const addresses = Array.from(addressesSet).sort()

	return (
		<tr>
			<td>
				<div className="flex flex-col">
					<b>{surfaceInfo.name}</b>
					<span className="truncate" title="Companion Satellite">
						Companion Satellite
					</span>
				</div>
			</td>

			<td>
				{addresses.map((address) => {
					// Ensure ipv6 is formatted correctly for links
					const linkAddress = address.includes(':') ? `[${address}]` : address

					return (
						<p key={address} className="m-0">
							{surfaceInfo.apiEnabled ? (
								<a href={`http://${linkAddress}:${surfaceInfo.port}`} target="_blank">
									{address}
								</a>
							) : (
								address
							)}
						</p>
					)
				})}
			</td>
			<td>
				{connection ? (
					<Button
						size="sm"
						variant="outline"
						title="Show this connection"
						onClick={() =>
							void navigate({
								to: '/surfaces/satellites/$satelliteId',
								params: { satelliteId: satelliteEntryIdForConnection(connection) },
							})
						}
					>
						<FontAwesomeIcon icon={faCheck} className="me-1.5" /> Connected
					</Button>
				) : (
					<Button color="primary" size="sm" onClick={() => showSetupSatellite(surfaceInfo)} title="Setup Satellite">
						<FontAwesomeIcon icon={faPlus} className="me-1.5" /> Setup
					</Button>
				)}
			</td>
		</tr>
	)
}

interface PluginSurfaceRowProps {
	surfaceInfo: ClientDiscoveredSurfaceInfoPlugin
	addConnection: (surfaceInfo: ClientDiscoveredSurfaceInfoPlugin) => void
}

const PluginSurfaceRow = observer(function PluginSurfaceRow({ surfaceInfo, addConnection }: PluginSurfaceRowProps) {
	const { surfaceInstances, surfaces } = useContext(RootAppStoreContext)

	const instanceInfo = surfaceInstances.instances.get(surfaceInfo.instanceId)

	const isAlreadyAdded = useComputed(() => {
		// If no expression, can't match
		if (!instanceInfo?.remoteConfigMatches) return false

		try {
			const expression = ParseExpression(instanceInfo.remoteConfigMatches)
			const doesMatch = (otherConfig: Record<string, any>) => {
				try {
					const val = ResolveExpression(expression, {
						// Config-match expressions should be trivial - keep the budget tight
						maxOperations: 1000,
						maxCallDepth: 16,

						getVariableValue: (props) => {
							if (props.label === 'objA') {
								return toJS(surfaceInfo.config[props.name])
							} else if (props.label === 'objB') {
								return toJS(otherConfig[props.name])
							} else {
								throw new Error(`Unknown variable "${props.variableId}"`)
							}
						},
						parseVariables: null, // Not supported here
						blink: undefined, // Not supported here
						oscillate: undefined, // Not supported here

						defaultTimezone: undefined, // no timezone context
					})
					return !!val && val !== 'false' && val !== '0'
				} catch (e) {
					console.error('Failed to resolve expression', e)
					return false
				}
			}

			// Find a surface which matches
			for (const surface of surfaces.outboundSurfaces.values()) {
				if (surface.type === 'plugin' && surface.instanceId === surfaceInfo.instanceId && doesMatch(surface.config)) {
					return true
				}
			}

			return false
		} catch (e) {
			console.error('Failed to process remoteConfigMatches expression', e)
			return false
		}
	}, [instanceInfo, surfaceInfo, surfaces])

	return (
		<tr>
			<td>
				<div className="flex flex-col">
					<b>{surfaceInfo.name}</b>
					<span className="truncate" title={surfaceInfo.description}>
						{surfaceInfo.description}
					</span>
				</div>
			</td>
			<td>
				<p className="m-0">{surfaceInfo.address ?? '-'}</p>
			</td>
			<td>
				{isAlreadyAdded ? (
					<Button size="sm" variant="outline" title="Already added" disabled>
						<FontAwesomeIcon icon={faCheck} className="me-1.5" /> Already added
					</Button>
				) : (
					<Button color="primary" size="sm" onClick={() => addConnection(surfaceInfo)} title="Add Connection">
						<FontAwesomeIcon icon={faPlus} className="me-1.5" /> Add Connection
					</Button>
				)}
			</td>
		</tr>
	)
})
