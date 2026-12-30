import { createFileRoute, Navigate } from '@tanstack/react-router'
import { useMemo } from 'react'
import { buildSatelliteEntries } from '~/Surfaces/Satellites/SatelliteEntries.js'
import { SatellitePanel } from '~/Surfaces/Satellites/SatellitePanel.js'
import { useSatelliteStatusContext } from '~/Surfaces/Satellites/SatelliteStatusContext.js'

function RouteComponent() {
	const status = useSatelliteStatusContext()
	const { satelliteId } = Route.useParams()

	const entry = useMemo(
		() => (status ? buildSatelliteEntries(status).find((e) => e.id === satelliteId) : undefined),
		[status, satelliteId]
	)
	if (!entry) {
		// Wait for the status to load before deciding it doesn't exist
		if (!status) return null
		return <Navigate to="/surfaces/satellites" replace />
	}

	return <SatellitePanel key={satelliteId} entry={entry} />
}

export const Route = createFileRoute('/_app/surfaces_/satellites/$satelliteId')({
	component: RouteComponent,
})
