import { faGamepad } from '@fortawesome/free-solid-svg-icons'
import { Outlet, useMatchRoute } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useSatelliteStatus } from '~/Hooks/useSatelliteStatus.js'
import { PageHeader } from '~/Layout/PageHeader.js'
import { PageToolbar } from '~/Layout/PageToolbar.js'
import { SplitPanels } from '~/Layout/SplitPanels.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { SurfacesNav } from '../SurfacesNav.js'
import { buildSatelliteEntries } from './SatelliteEntries.js'
import { SatellitesList } from './SatellitesList.js'
import { SatelliteStatusContext } from './SatelliteStatusContext.js'

/** The satellite clients connected to this Companion, and which of them are approved */
export function SatellitesPage(): React.JSX.Element {
	const status = useSatelliteStatus()
	const entries = useMemo(() => (status ? buildSatelliteEntries(status) : null), [status])

	const routeMatch = useMatchRoute()({ to: '/surfaces/satellites/$satelliteId' })
	const selectedId = routeMatch ? routeMatch.satelliteId : null

	return (
		<div className="page-shell">
			<PageHeader icon={faGamepad} title="Surfaces" helpAction="/user-guide/remote-control/satellite" />

			<SurfacesNav />

			<SatelliteStatusContext.Provider value={status}>
				<SplitPanels.Root
					empty={null}
					showing={selectedId ? 'secondary' : 'primary'}
					resize={{ storageKey: 'surfaces-satellites' }}
				>
					<SplitPanels.Primary>
						<MyErrorBoundary>
							<div className="flex flex-col h-full min-h-0 gap-2">
								<PageToolbar>
									<div>
										<h2 className="text-sm font-semibold mb-1">Satellites</h2>
										<p className="text-xs text-muted mb-0">
											Satellite clients, such as the Companion Satellite app, connect to Companion to add their
											surfaces. When approval is required, a new client must be approved here before it can add any.
										</p>
									</div>
								</PageToolbar>

								<div className="flex-1 min-h-0 scrollable-content list-card">
									<SatellitesList entries={entries} selectedId={selectedId} />
								</div>
							</div>
						</MyErrorBoundary>
					</SplitPanels.Primary>

					<SplitPanels.Secondary>
						<div className="secondary-panel-simple">
							<MyErrorBoundary>
								<Outlet />
							</MyErrorBoundary>
						</div>
					</SplitPanels.Secondary>
				</SplitPanels.Root>
			</SatelliteStatusContext.Provider>
		</div>
	)
}
