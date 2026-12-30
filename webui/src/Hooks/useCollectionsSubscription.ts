import { useSubscription, type DecorateSubscriptionProcedure, type FeatureFlags } from '@trpc/tanstack-react-query'
import { useState } from 'react'
import type { CollectionBase } from '@companion-app/shared/Model/Collections.js'
import type { GenericCollectionsStore } from '~/Stores/GenericCollectionsStore.js'

export function useGenericCollectionsSubscription<
	TInput,
	TOutput,
	TErrorShape,
	TFeatureFlags extends FeatureFlags,
	TLinkContext extends object,
>(
	store: GenericCollectionsStore<TOutput>,
	procedure: DecorateSubscriptionProcedure<{
		input: TInput
		output: AsyncIterable<CollectionBase<TOutput>[], never, any>
		transformer: false
		errorShape: TErrorShape
		featureFlags: TFeatureFlags
		linkContext: TLinkContext
	}>,
	input: TInput
): boolean {
	const [ready, setReady] = useState(false)

	useSubscription(
		procedure.subscriptionOptions(input, {
			onStarted: () => {
				setReady(false)
				store.resetCollections([])
			},
			onData: (data) => {
				setReady(true)
				// TODO - should this debounce?

				store.resetCollections(data)
			},
		})
	)

	return ready
}
