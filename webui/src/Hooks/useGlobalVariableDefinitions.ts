import { useContext } from 'react'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import type { VariableDefinitionExt } from '~/Stores/VariablesStore.js'

/**
 * The global variables a field can offer.
 * The caller must be an observer
 */
export function useGlobalVariableDefinitions(): readonly VariableDefinitionExt[] {
	const { variablesStore } = useContext(RootAppStoreContext)

	return variablesStore.allVariableDefinitions.get()
}
