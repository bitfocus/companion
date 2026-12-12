import { createContext, useContext } from 'react'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import type { VariableDefinitionExt } from '~/Stores/VariablesStore.js'

/**
 * Whether the fields inside see only the local variables they are given: not the global variables (of connections,
 * custom, internal...), nor those of a button (`this:`, `page:`). As for elements drawn in isolation, such as those of
 * a custom element
 */
export const VariablesIsolatedContext = createContext<boolean>(false)

/** Whether the fields here see only the local variables they are given */
export function useVariablesIsolated(): boolean {
	return useContext(VariablesIsolatedContext)
}

const NO_DEFINITIONS: readonly VariableDefinitionExt[] = []

/**
 * The global variables a field can offer, or none if its variables are isolated.
 * The caller must be an observer
 */
export function useGlobalVariableDefinitions(): readonly VariableDefinitionExt[] {
	const { variablesStore } = useContext(RootAppStoreContext)
	const isolated = useVariablesIsolated()

	return isolated ? NO_DEFINITIONS : variablesStore.allVariableDefinitions.get()
}
