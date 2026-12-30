import { createFileRoute } from '@tanstack/react-router'
import { SatellitesPage } from '~/Surfaces/Satellites/SatellitesPage.js'

export const Route = createFileRoute('/_app/surfaces_/satellites')({
	component: SatellitesPage,
})
