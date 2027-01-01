import { describe, expect, test } from 'vitest'
import { EXPORT_V18 } from '../../ExportV18.js'
import { SomeExportSchema } from '../../Latest.js'

const action = { type: 'action', id: 'a1', definitionId: 'send', connectionId: 'conn1', options: {} }

/** A button of a v17 export, with the properties of its sets in the step options */
const buttonV17 = {
	type: 'button-layered',
	steps: {
		'0': {
			action_sets: { down: [action], up: [], rotate_left: [action], 500: [action], 1000: [] },
			options: { name: 'Intro', runWhileHeld: [500], controlEventsDisabledSets: ['down', 1000] },
		},
	},
}

const stepV18 = {
	action_sets: {
		down: { type: 'press', controlEvents: false, actions: [action] },
		up: { type: 'release', controlEvents: true, actions: [] },
		rotate_left: { type: 'rotate', actions: [action] },
		rotate_right: undefined,
		500: { type: 'duration', runWhileHeld: true, controlEvents: true, actions: [action] },
		1000: { type: 'duration', runWhileHeld: false, controlEvents: false, actions: [] },
	},
	options: { name: 'Intro' },
}

describe('export v17 to v18', () => {
	test('moves the properties of the sets of a page button into the sets', () => {
		const result = SomeExportSchema.parse({ type: 'page', version: 17, page: { controls: { 0: { 1: buttonV17 } } } })

		expect(result.version).toBe(EXPORT_V18)
		expect(result.type === 'page' && result.page.controls[0][1]).toMatchObject({ steps: { '0': stepV18 } })
	})

	test('converts the cached steps of a preset reference, and leaves the other controls alone', () => {
		const presetRef = { connectionId: 'conn1', moduleId: 'mod', presetId: 'p1' }
		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			pages: {
				1: {
					controls: {
						0: { 0: { ...buttonV17, type: 'preset-reference', presetRef }, 1: { type: 'pageup' } },
					},
				},
			},
		})

		expect(result.type === 'full' && result.pages?.[1].controls[0]).toMatchObject({
			0: { type: 'preset-reference', presetRef, steps: { '0': stepV18 } },
			1: { type: 'pageup' },
		})
	})

	test('gives a button without steps an empty step of the new shape', () => {
		const result = SomeExportSchema.parse({
			type: 'page',
			version: 17,
			page: { controls: { 0: { 0: { type: 'button-layered' } } } },
		})

		expect(result.type === 'page' && result.page.controls[0][0]).toMatchObject({
			steps: {
				'0': {
					action_sets: {
						down: { type: 'press', controlEvents: true, actions: [] },
						up: { type: 'release', controlEvents: true, actions: [] },
					},
					options: {},
				},
			},
		})
	})

	test('a full export without pages, or a trigger list, is only stamped', () => {
		expect(SomeExportSchema.parse({ type: 'full', version: 17 })).toEqual({ type: 'full', version: EXPORT_V18 })
		expect(SomeExportSchema.parse({ type: 'trigger_list', version: 17 })).toEqual({
			type: 'trigger_list',
			version: EXPORT_V18,
			triggers: { items: {}, collections: [] },
		})
	})

	test('puts the items and the collections of each section together, under its new name', () => {
		const collection = { id: 'c', label: 'C', sortOrder: 0, metaData: null, children: [] }
		const enabledCollection = { ...collection, metaData: { enabled: true } }
		const connection = { moduleId: 'bmd-atem', label: 'atem' }
		const remote = { id: 'r1', type: 'plugin', moduleId: 'satellite', instanceId: 'i1' }
		const reference = { ...connection, exported: 'reference' }

		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			companionBuild: 'build',
			notes: 'Notes',
			triggers: {},
			triggerCollections: [enabledCollection],
			custom_variables: { v: { defaultValue: 1 } },
			customVariablesCollections: [collection],
			expressionVariables: {},
			customActions: {},
			customActionCollections: [collection],
			customFeedbacks: {},
			instances: { a: connection },
			connectionCollections: [enabledCollection],
			surfaces: { s1: { name: 'Deck' } },
			surfaceGroups: { g1: { name: 'Group' } },
			surfacesRemote: { r1: remote },
			surfaceInstances: {},
			imageLibrary: [],
			imageLibraryCollections: [collection],
		})

		expect(result).toMatchObject({
			type: 'full',
			version: EXPORT_V18,
			companionBuild: 'build',
			notes: 'Notes',
			triggers: { items: {}, collections: [enabledCollection] },
			customVariables: { items: { v: { defaultValue: 1 } }, collections: [collection] },
			// An older export without the collections of a section had none to keep
			expressionVariables: { items: {}, collections: [] },
			customActions: { items: {}, collections: [collection] },
			customFeedbacks: { items: {}, collections: [] },
			connections: { items: { a: reference }, collections: [enabledCollection] },
			surfaces: { s1: { name: 'Deck' } },
			surfaceGroups: { g1: { name: 'Group' } },
			remoteSurfaces: { r1: remote },
			surfaceInstances: { items: {}, collections: [] },
			imageLibrary: { items: [], collections: [collection] },
		})
		expect(result).not.toHaveProperty('custom_variables')
	})

	test('keeps a section which has only its collections, with no items', () => {
		const collection = { id: 'c1', label: 'Group', sortOrder: 0, children: [], metaData: null }
		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			customActionCollections: [collection],
			imageLibraryCollections: [collection],
		})

		expect(result.type === 'full' && result.customActions).toEqual({ items: {}, collections: [collection] })
		expect(result.type === 'full' && result.imageLibrary).toEqual({ items: [], collections: [collection] })
	})

	test('leaves out a section with neither its items nor its collections', () => {
		const result = SomeExportSchema.parse({ type: 'full', version: 17 })

		expect(result.type === 'full' && result.customActions).toBeUndefined()
	})

	test.each([
		['its secrets, as complete', { config: { host: '1.2.3.4' }, secrets: {} }, 'complete'],
		['its config without secrets, as without its secrets', { config: { host: '1.2.3.4' } }, 'withoutSecrets'],
		['only that it is enabled, as without its secrets', { enabled: false }, 'withoutSecrets'],
		['neither config nor secrets, as a reference', {}, 'reference'],
	])('says a connection or surface instance with %s', (_name, fields, exported) => {
		const instance = { moduleId: 'bmd-atem', label: 'atem', ...fields }
		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			instances: { a: instance },
			surfaceInstances: { s: instance },
		})

		expect(result.type === 'full' && result.connections?.items.a).toMatchObject({ ...fields, exported })
		expect(result.type === 'full' && result.surfaceInstances?.items.s).toMatchObject({ exported })
	})

	test('a reference keeps only what is needed to create the connection again', () => {
		const result = SomeExportSchema.parse({
			type: 'page',
			version: 17,
			page: {},
			instances: { a: { moduleId: 'bmd-atem', label: 'atem', moduleInstanceType: 'connection', isFirstInit: true } },
		})

		expect(result.type === 'page' && result.connections?.items.a).toEqual({
			exported: 'reference',
			moduleId: 'bmd-atem',
			label: 'atem',
			lastUpgradeIndex: -1,
			moduleVersionId: undefined,
			updatePolicy: 'stable',
			sortOrder: undefined,
			collectionId: undefined,
		})
	})

	test('puts the connections and images of a page export in their sections', () => {
		const connection = { moduleId: 'bmd-atem', label: 'atem' }
		const result = SomeExportSchema.parse({
			type: 'page',
			version: 17,
			page: {},
			instances: { a: connection },
			oldPageNumber: 3,
			imageLibrary: [],
		})

		expect(result).toMatchObject({
			type: 'page',
			connections: { items: { a: { ...connection, exported: 'reference' } }, collections: [] },
			oldPageNumber: 3,
			imageLibrary: { items: [], collections: [] },
		})
	})

	test('runs the actions of the sets, triggers and custom actions concurrently, as v17 did', () => {
		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			pages: { 1: { controls: { 0: { 0: buttonV17 } } } },
			triggers: { t1: { type: 'trigger', options: { name: 'T' }, actions: [action] } },
			customActions: { c1: { type: 'custom-action', options: { name: 'C' }, actions: [action] } },
		})
		if (result.type !== 'full') throw new Error('Expected a full export')

		const sets = result.pages?.[1].controls[0][0]
		expect(sets).toMatchObject({
			steps: {
				'0': {
					action_sets: {
						down: { executionMode: 'concurrent' },
						up: { executionMode: 'concurrent' },
						rotate_left: { executionMode: 'concurrent' },
						500: { executionMode: 'concurrent' },
					},
				},
			},
		})
		expect(result.triggers?.items.t1.options).toMatchObject({ name: 'T', executionMode: 'concurrent' })
		expect(result.customActions?.items.c1.options).toMatchObject({ name: 'C', executionMode: 'concurrent' })
	})

	test('drops the execution mode of a trigger in a v17 export', () => {
		const trigger = { type: 'trigger', options: { executionMode: 'sequential' } }
		const result = SomeExportSchema.parse({ type: 'trigger_list', version: 17, triggers: { t1: trigger } })

		// It is not part of v17, so it is dropped rather than kept
		expect(result.type === 'trigger_list' && result.triggers.items.t1.options.executionMode).toBe('concurrent')
	})

	test('keeps the execution mode of the sets, triggers and custom actions of a v18 export', () => {
		const result = SomeExportSchema.parse({
			type: 'full',
			version: EXPORT_V18,
			pages: {
				1: {
					controls: {
						0: {
							0: {
								type: 'button-layered',
								steps: { '0': { action_sets: { down: { type: 'press', executionMode: 'sequential' } } } },
							},
						},
					},
				},
			},
			triggers: { items: { t1: { type: 'trigger', options: { executionMode: 'sequential' } } }, collections: [] },
			customActions: {
				items: { c1: { type: 'custom-action', options: { executionMode: 'sequential' } } },
				collections: [],
			},
		})
		if (result.type !== 'full') throw new Error('Expected a full export')

		expect(result.pages?.[1].controls[0][0]).toMatchObject({
			steps: { '0': { action_sets: { down: { executionMode: 'sequential' } } } },
		})
		expect(result.triggers?.items.t1.options.executionMode).toBe('sequential')
		expect(result.customActions?.items.c1.options.executionMode).toBe('sequential')
	})

	test('a v18 export is parsed as it is', () => {
		const result = SomeExportSchema.parse({
			type: 'page',
			version: EXPORT_V18,
			page: { controls: { 0: { 1: { type: 'button-layered', steps: { '0': stepV18 } } } } },
		})

		expect(result.type === 'page' && result.page.controls[0][1]).toMatchObject({ steps: { '0': stepV18 } })
	})

	test.each([
		['a v18 export with the sets of v17', EXPORT_V18, buttonV17],
		[
			'a v17 export with the sets of v18',
			17,
			{ type: 'button-layered', steps: { '0': { action_sets: { down: { type: 'press', actions: [] } } } } },
		],
	])('refuses %s', (_name, version, button) => {
		expect(
			SomeExportSchema.safeParse({ type: 'page', version, page: { controls: { 0: { 0: button } } } }).success
		).toBe(false)
	})
})
