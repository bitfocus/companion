import { describe, expect, test } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import type { ClientConnectionConfig } from '@companion-app/shared/Model/Connections.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import { CompositeElementDefinitionsStore } from '~/Stores/CompositeElementDefinitionsStore.js'
import { ConnectionsStore } from '~/Stores/ConnectionsStore.js'
import {
	getCompositeElementSource,
	getCompositeElementWarning,
	getMissingCompositeElementReason,
} from '../CompositeElementSource.js'

function makeStores() {
	const definitions = new CompositeElementDefinitionsStore()
	definitions.updateStore({
		type: 'init',
		definitions: { conn1: { meter: { name: 'Meter', sortKey: null, options: [], warning: null } } },
	})

	const connections = new ConnectionsStore()
	connections.connections.set('conn1', { label: 'mixer' } as ClientConnectionConfig)

	return { definitions, connections }
}

function composite(connectionId: string, elementId: string): SomeButtonGraphicsElement {
	return { id: 'el1', name: '', type: 'composite', connectionId, elementId } as SomeButtonGraphicsElement
}

describe('getMissingCompositeElementReason', () => {
	test('a composite with a definition is not missing', () => {
		const { definitions, connections } = makeStores()
		expect(getMissingCompositeElementReason(composite('conn1', 'meter'), definitions, connections)).toBeNull()
	})

	test('a non-composite element is never missing', () => {
		const { definitions, connections } = makeStores()
		const text = { id: 'el1', name: '', type: 'text' } as SomeButtonGraphicsElement
		expect(getMissingCompositeElementReason(text, definitions, connections)).toBeNull()
	})

	test('says when a custom element no longer exists', () => {
		const { definitions, connections } = makeStores()
		expect(getMissingCompositeElementReason(composite(CUSTOM_CONNECTION_ID, 'gone'), definitions, connections)).toBe(
			'Missing element: the custom element no longer exists'
		)
	})

	test('names the connection when it no longer provides the element', () => {
		const { definitions, connections } = makeStores()
		expect(getMissingCompositeElementReason(composite('conn1', 'fader'), definitions, connections)).toBe(
			'Missing element: connection "mixer" does not provide "fader"'
		)
	})

	test('reports a connection that no longer exists', () => {
		const { definitions, connections } = makeStores()
		expect(getMissingCompositeElementReason(composite('gone', 'meter'), definitions, connections)).toBe(
			'Missing element: the connection it came from no longer exists'
		)
	})
})

describe('getCompositeElementSource', () => {
	test('names the connection and definition', () => {
		const { definitions, connections } = makeStores()
		expect(getCompositeElementSource(composite('conn1', 'meter'), definitions, connections)).toBe('mixer: Meter')
	})

	test('a non-composite element has no source', () => {
		const { definitions, connections } = makeStores()
		const text = { id: 'el1', name: '', type: 'text' } as SomeButtonGraphicsElement
		expect(getCompositeElementSource(text, definitions, connections)).toBeNull()
	})

	test('falls back to the element id when the definition is missing', () => {
		const { definitions, connections } = makeStores()
		expect(getCompositeElementSource(composite('conn1', 'fader'), definitions, connections)).toBe('mixer: fader')
	})

	test('falls back to the connection id when the connection is gone', () => {
		const { definitions, connections } = makeStores()
		expect(getCompositeElementSource(composite('gone', 'meter'), definitions, connections)).toBe('gone: meter')
	})
})

describe('getCompositeElementWarning', () => {
	test("gives the warning of the composite's definition", () => {
		const definitions = new CompositeElementDefinitionsStore()
		definitions.updateStore({
			type: 'init',
			definitions: {
				[CUSTOM_CONNECTION_ID]: {
					loop: { name: 'Loop', sortKey: null, options: [], warning: 'It uses itself. That use is drawn as ∞.' },
					fine: { name: 'Fine', sortKey: null, options: [], warning: null },
				},
			},
		})

		expect(getCompositeElementWarning(composite(CUSTOM_CONNECTION_ID, 'loop'), definitions)).toBe(
			'It uses itself. That use is drawn as ∞.'
		)
		expect(getCompositeElementWarning(composite(CUSTOM_CONNECTION_ID, 'fine'), definitions)).toBeNull()
		// A missing one is reported by getMissingCompositeElementReason instead
		expect(getCompositeElementWarning(composite(CUSTOM_CONNECTION_ID, 'gone'), definitions)).toBeNull()
	})
})
