import { createContext, useContext } from 'react'
import type { SatelliteStatus } from '@companion-app/shared/Model/Satellite.js'

/** The status the Satellites page subscribes to, for its panels. Null until it has loaded */
export const SatelliteStatusContext = createContext<SatelliteStatus | null>(null)

export function useSatelliteStatusContext(): SatelliteStatus | null {
	return useContext(SatelliteStatusContext)
}
