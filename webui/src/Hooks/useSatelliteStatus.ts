import { useSubscription } from '@trpc/tanstack-react-query'
import { useState } from 'react'
import type { SatelliteStatus } from '@companion-app/shared/Model/Satellite.js'
import { trpc } from '~/Resources/TRPC'

/** Subscribe to the satellite clients and their approval. Returns null until the first value is received */
export function useSatelliteStatus(): SatelliteStatus | null {
	const [status, setStatus] = useState<SatelliteStatus | null>(null)

	useSubscription(
		trpc.satellites.watchStatus.subscriptionOptions(undefined, {
			onData: (data) => setStatus(data),
			onError: (error) => {
				console.error('Failed to subscribe to satellite status:', error)
			},
		})
	)

	return status
}
