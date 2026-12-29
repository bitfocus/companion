import { createFileRoute } from '@tanstack/react-router'
import { SatellitesOverviewPanel } from '~/Surfaces/Satellites/SatellitesOverviewPanel.js'

export const Route = createFileRoute('/_app/surfaces_/satellites/')({
	component: SatellitesOverviewPanel,
})
