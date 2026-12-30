import { createFileRoute, Navigate } from '@tanstack/react-router'
import { SatellitePanel } from '~/Surfaces/Satellites/SatellitePanel.js'
import { useSatelliteStatusContext } from '~/Surfaces/Satellites/SatelliteStatusContext.js'

function RouteComponent() {
	const status = useSatelliteStatusContext()
	const { satelliteId } = Route.useParams()

	const connection = status?.connections.find((c) => c.id === satelliteId)
	if (!connection) {
		// Wait for the status to load before deciding it doesn't exist
		if (!status) return null
		return <Navigate to="/surfaces/satellites" replace />
	}

	return <SatellitePanel key={satelliteId} connection={connection} />
}

export const Route = createFileRoute('/_app/surfaces_/satellites/$satelliteId')({
	component: RouteComponent,
})
