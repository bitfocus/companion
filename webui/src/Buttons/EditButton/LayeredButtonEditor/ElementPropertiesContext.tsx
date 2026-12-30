import type React from 'react'
import { createContext } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { LocalVariablesStore } from '~/Controls/LocalVariablesStore.js'

export type IsPropertyOverridden = (elementId: string, elementProperty: string) => boolean

export interface ElementPropertiesContextValue {
	controlId: SomeControlId
	localVariablesStore: LocalVariablesStore
	isPropertyOverridden: IsPropertyOverridden
	/**
	 * Whether these fields are the pinned view rather than an element's own panel. Everything in the pinned
	 * view is pinned by definition, so it doesn't mark up which properties are.
	 */
	isPinnedView: boolean
	/** Whether the elements are those of a button in the grid, so can use its `this:` variables */
	isLocatedInGrid: boolean
}

// eslint-disable-next-line react-refresh/only-export-components
export const ElementPropertiesContext = createContext<ElementPropertiesContextValue | null>(null)

export interface ElementPropertiesProviderProps {
	controlId: SomeControlId
	localVariablesStore: LocalVariablesStore
	isPropertyOverridden: IsPropertyOverridden
	isPinnedView: boolean
	isLocatedInGrid: boolean
	children: React.ReactNode
}

export const ElementPropertiesProvider = ({
	controlId,
	localVariablesStore,
	isPropertyOverridden,
	isPinnedView,
	isLocatedInGrid,
	children,
}: ElementPropertiesProviderProps): React.ReactElement => {
	const value: ElementPropertiesContextValue = {
		controlId,
		localVariablesStore,
		isPropertyOverridden,
		isPinnedView,
		isLocatedInGrid,
	}

	return <ElementPropertiesContext.Provider value={value}>{children}</ElementPropertiesContext.Provider>
}
