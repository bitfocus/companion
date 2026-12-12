import { describe, expect, test } from 'vitest'
import { LayeredButtonModelSchema } from '@companion-app/shared/Model/ButtonModel.js'
import { INVALID_ENTITY_DEFINITION_ID } from '@companion-app/shared/Model/EntityModel.js'
import { EXPORT_VERSION } from '@companion-app/shared/Model/Export/Latest.js'
import { UserConfigModelSchema } from '@companion-app/shared/Model/UserConfigModel.js'
import { LEGACY_VERSION } from '../../lib/Upgrades/LegacyUpgrades.js'
import { DATA_VERSION } from '../../lib/Upgrades/UpgradeData.js'
import { upgradeImport } from '../../lib/Upgrades/UpgradeExport.js'

const userConfig = UserConfigModelSchema.parse({})
const gridSize = { minColumn: 0, maxColumn: 7, minRow: 0, maxRow: 3 }

const layeredButton = LayeredButtonModelSchema.parse({
	type: 'button-layered',
	options: { stepProgression: 'auto', rotaryActions: false, canModifyStyleInApis: false },
	feedbacks: [],
	steps: { '0': { action_sets: { down: { type: 'press' }, up: { type: 'release' } }, options: {} } },
	localVariables: [],
	style: {
		layers: [
			{ id: 'canvas', type: 'canvas', name: 'Canvas', usage: 'automatic' },
			{
				id: 'text',
				type: 'text',
				name: 'Text',
				usage: 'automatic',
				fontsize: { isExpression: false, value: 14 },
				fontsizeAllowShrink: { isExpression: false, value: true },
				pinnedProperties: ['text'],
			},
		],
	},
})

/** The same button as a v17 export has it, with the actions of each set in a list */
const layeredButtonV17 = {
	...layeredButton,
	steps: { '0': { action_sets: { down: [], up: [] }, options: { runWhileHeld: [], controlEventsDisabledSets: [] } } },
}

describe('upgradeImport', () => {
	test('the db and export versions continue separately from the legacy steps', () => {
		expect(EXPORT_VERSION).toBeGreaterThanOrEqual(LEGACY_VERSION)
		expect(DATA_VERSION).toBeGreaterThanOrEqual(LEGACY_VERSION)
	})

	test('the export schemas start where the legacy steps end', () => {
		const page = { type: 'page', version: LEGACY_VERSION, page: { name: 'P', controls: {}, gridSize } }

		expect(upgradeImport(page, userConfig)).toMatchObject({ type: 'page', version: EXPORT_VERSION })
	})

	test('an export of the current version is only stamped', () => {
		const page = {
			type: 'page',
			version: EXPORT_VERSION,
			page: { name: 'P', controls: { 0: { 0: layeredButton } }, gridSize },
		}

		expect(upgradeImport(structuredClone(page), userConfig)).toEqual(page)
	})

	test('an old export is upgraded through the legacy steps, and stamped with the export version', () => {
		const result = upgradeImport({ type: 'full', version: 6, instances: {}, pages: {} }, userConfig)

		expect(result).toMatchObject({ type: 'full', version: EXPORT_VERSION })
	})

	// Exports were stamped with a fixed version of 12 while the format moved on, so their content is newer than their
	// version claims. The legacy steps leave content that is already upgraded alone
	test('an export stamped with the old fixed version keeps its newer content', () => {
		const page = { type: 'page', version: 12, page: { name: 'P', controls: { 0: { 0: layeredButtonV17 } }, gridSize } }

		const result = upgradeImport(structuredClone(page), userConfig)

		expect(result).toEqual({
			...page,
			version: EXPORT_VERSION,
			page: { ...page.page, controls: { 0: { 0: layeredButton } } },
		})
	})

	test('fills in what an envelope may leave out', () => {
		const result = upgradeImport({ type: 'page', version: EXPORT_VERSION, page: {} }, userConfig)

		expect(result).toEqual({ type: 'page', version: EXPORT_VERSION, page: { name: '', controls: {} } })
	})

	test('drops the unknown parts of an envelope, as an older Companion would', () => {
		const result = upgradeImport(
			{ type: 'full', version: EXPORT_VERSION, pages: {}, somethingNew: { added: 'later' } },
			userConfig
		)

		expect(result).toEqual({ type: 'full', version: EXPORT_VERSION, pages: {} })
	})

	test('keeps a minimal instance minimal, and a full one full', () => {
		const minimal = { exported: 'reference', moduleId: 'bmd-atem', label: 'atem', lastUpgradeIndex: 3, sortOrder: 1 }
		const full = {
			...minimal,
			exported: 'complete',
			config: { host: '1.2.3.4' },
			secrets: { password: 'x' },
			enabled: false,
		}

		const page: any = upgradeImport(
			{ type: 'page', version: EXPORT_VERSION, page: {}, connections: { items: { a: minimal } } },
			userConfig
		)
		expect(page.connections.items.a).toEqual({ ...minimal, updatePolicy: 'stable' })

		const fullExport: any = upgradeImport(
			{ type: 'full', version: EXPORT_VERSION, connections: { items: { a: full } } },
			userConfig
		)
		expect(fullExport.connections.items.a).toEqual({ ...full, updatePolicy: 'stable' })
	})

	test('gives an instance whose config is not a JSON object the module default', () => {
		const instance = {
			exported: 'complete',
			moduleId: 'bmd-atem',
			label: 'atem',
			config: 'host=1.2.3.4',
			secrets: { password: 'x' },
		}

		const result: any = upgradeImport(
			{ type: 'full', version: EXPORT_VERSION, connections: { items: { a: instance } } },
			userConfig
		)
		expect(result.connections.items.a).not.toHaveProperty('config')
		expect(result.connections.items.a).toMatchObject({ secrets: { password: 'x' } })
	})

	test('keeps nested collections, enabling those from before they could be disabled', () => {
		const result: any = upgradeImport(
			{
				type: 'full',
				version: EXPORT_VERSION,
				connections: {
					collections: [
						{ id: 'a', label: 'A', sortOrder: 0, metaData: {}, children: [{ id: 'b', label: 'B', sortOrder: 0 }] },
					],
				},
				customVariables: { collections: [{ id: 'c', label: 'C', sortOrder: 1, metaData: null, children: [] }] },
			},
			userConfig
		)

		expect(result.connections.collections).toEqual([
			{
				id: 'a',
				label: 'A',
				sortOrder: 0,
				metaData: { enabled: true },
				children: [{ id: 'b', label: 'B', sortOrder: 0, metaData: { enabled: true }, children: [] }],
			},
		])
		expect(result.customVariables.collections).toEqual([
			{ id: 'c', label: 'C', sortOrder: 1, metaData: null, children: [] },
		])
	})

	test('keeps custom and expression variables, filling in what they may leave out', () => {
		const entity = {
			type: 'feedback',
			id: 'f1',
			definitionId: 'expression',
			connectionId: 'internal',
			options: { expression: { isExpression: false, value: '1 + 1' } },
		}
		const result: any = upgradeImport(
			{
				type: 'full',
				version: EXPORT_VERSION,
				customVariables: { items: { counter: { description: 'Counts', defaultValue: 5 } } },
				expressionVariables: {
					items: { e1: { type: 'expression-variable', options: { variableName: 'sum' }, entity } },
				},
			},
			userConfig
		)

		expect(result.customVariables.items.counter).toEqual({
			description: 'Counts',
			notes: '',
			defaultValue: 5,
			persistCurrentValue: false,
			sortOrder: 0,
		})
		expect(result.expressionVariables.items.e1).toMatchObject({
			options: { variableName: 'sum' },
			entity,
			localVariables: [],
		})
	})

	test('leaves out what a surface or group config left out, as the import applies them field by field', () => {
		const result: any = upgradeImport(
			{
				type: 'full',
				version: EXPORT_VERSION,
				surfaces: { s1: { config: { brightness: 50, custom: 'x' }, groupConfig: { name: 'Auto', last_page: 3 } } },
				surfaceGroups: { g1: { name: 'Group', startup_page: 2, allowed_pages: [1, 2] } },
			},
			userConfig
		)

		expect(result.surfaces).toEqual({
			s1: { config: { brightness: 50, custom: 'x' }, groupConfig: { name: 'Auto', last_page: 3 } },
		})
		expect(result.surfaceGroups).toEqual({ g1: { name: 'Group', startup_page: 2, allowed_pages: [1, 2] } })
	})

	test('skips a remote surface that is invalid, keeping the others', () => {
		const remote = { id: 'r1', type: 'plugin', moduleId: 'satellite', instanceId: 'i1' }
		const result: any = upgradeImport(
			{ type: 'full', version: EXPORT_VERSION, remoteSurfaces: { r1: remote, r2: { id: 'r2', type: 'other' } } },
			userConfig
		)

		expect(result.remoteSurfaces.r1).toMatchObject(remote)
		expect(result.remoteSurfaces.r2).toBeUndefined()
	})

	test('skips an image that is invalid, keeping the others', () => {
		const image = { info: { name: 'logo' }, originalImage: 'data:image/png;base64,AA', previewImage: 'data:,' }
		const result: any = upgradeImport(
			{ type: 'full', version: EXPORT_VERSION, imageLibrary: { items: [image, { info: {} }] } },
			userConfig
		)

		expect(result.imageLibrary.items).toEqual([
			{ ...image, info: expect.objectContaining({ name: 'logo', sortOrder: 0 }) },
		])
	})

	describe('repairs', () => {
		const feedback = { type: 'feedback', id: 'f1', definitionId: 'state', connectionId: 'conn1', options: {} }
		const action = { type: 'action', id: 'a1', definitionId: 'send', connectionId: 'conn1', options: {} }
		const placeholder = { connectionId: 'internal', definitionId: INVALID_ENTITY_DEFINITION_ID, disabled: true }

		test('replaces an invalid entity of a page control, keeping the rest of the page', () => {
			const button = { ...layeredButton, feedbacks: [feedback, { ...feedback, id: 'f2', connectionId: 5 }] }
			const result: any = upgradeImport(
				{
					type: 'page',
					version: EXPORT_VERSION,
					page: { name: 'P', controls: { 0: { 0: button, 1: { type: 'pageup' } } }, gridSize },
				},
				userConfig
			)

			const feedbacks = result.page.controls[0][0].feedbacks
			expect(feedbacks[0]).toMatchObject({ id: 'f1', definitionId: 'state' })
			expect(feedbacks[1]).toMatchObject({ id: 'f2', ...placeholder })
			expect(result.page.controls[0][1]).toEqual({ type: 'pageup' })
		})

		test.each([
			[
				'a v17 export, where a set is its list of actions',
				17,
				{ down: [action, { ...action, id: 'a2', options: 'none' }] },
			],
			[
				'the current version',
				EXPORT_VERSION,
				{ down: { type: 'press', actions: [action, { ...action, id: 'a2', options: 'none' }] } },
			],
		])('replaces an invalid action in a step of %s', (_name, version, actionSets) => {
			const button = { ...layeredButton, steps: { '0': { action_sets: actionSets } } }
			const result: any = upgradeImport(
				{ type: 'page', version, page: { name: 'P', controls: { 0: { 0: button } }, gridSize } },
				userConfig
			)

			const down = result.page.controls[0][0].steps['0'].action_sets.down
			expect(down.type).toBe('press')
			expect(down.actions[0]).toMatchObject({ id: 'a1', definitionId: 'send' })
			expect(down.actions[1]).toMatchObject({ id: 'a2', ...placeholder })
		})

		test('skips a control that cannot be repaired, keeping the others', () => {
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					pages: { 1: { name: 'P', controls: { 0: { 0: { type: 'sparkle' }, 1: { type: 'pagenum' } } } } },
				},
				userConfig
			)

			expect(result.pages[1].controls[0]).toEqual({ 1: { type: 'pagenum' } })
		})

		test('repairs or skips a trigger', () => {
			const trigger = { type: 'trigger', options: { name: 'T' }, actions: [action] }
			const result: any = upgradeImport(
				{
					type: 'trigger_list',
					version: EXPORT_VERSION,
					triggers: {
						items: {
							t1: { ...trigger, actions: [{ ...action, options: 'none' }] },
							t2: { ...trigger, options: { enabled: 'sometimes' } },
							t3: trigger,
						},
					},
				},
				userConfig
			)

			expect(result.triggers.items.t1.actions[0]).toMatchObject({ id: 'a1', ...placeholder })
			expect(result.triggers.items.t2).toBeUndefined()
			expect(result.triggers.items.t3.actions[0]).toMatchObject({ id: 'a1', definitionId: 'send' })
		})

		test('replaces an invalid entity of an expression variable, or a page variable', () => {
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					expressionVariables: {
						items: { e1: { type: 'expression-variable', entity: { ...feedback, options: [] } } },
					},
					pages: { 1: { name: 'P', pageVariables: [feedback, { ...feedback, id: 'f2', definitionId: 3 }] } },
				},
				userConfig
			)

			expect(result.expressionVariables.items.e1.entity).toMatchObject({ id: 'f1', ...placeholder })
			expect(result.pages[1].pageVariables[0]).toMatchObject({ id: 'f1', definitionId: 'state' })
			expect(result.pages[1].pageVariables[1]).toMatchObject({ id: 'f2', ...placeholder })
		})

		test('repairs or skips a custom action', () => {
			const input = { type: 'number', id: 'n', label: 'N', default: 1, min: 0, max: 10 }
			const customAction = { type: 'custom-action', options: { name: 'C' }, inputs: [input], actions: [action] }
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					customActions: {
						items: {
							c1: { ...customAction, actions: [{ ...action, options: 'none' }] },
							c2: { ...customAction, inputs: [{ ...input, type: 'secret-text' }] },
							c3: { ...customAction, options: { sortOrder: 'first' } },
							c4: customAction,
						},
					},
				},
				userConfig
			)

			const customActions = result.customActions.items
			expect(customActions.c1.actions[0]).toMatchObject({ id: 'a1', ...placeholder })
			expect(customActions.c2.inputs[0]).toMatchObject({ type: 'static-text', id: 'n' })
			expect(customActions.c3).toBeUndefined()
			expect(customActions.c4).toMatchObject({ inputs: [input], actions: [action] })
		})

		test('resets an invalid property of an entry to its default, or drops an entry that is still invalid', () => {
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					customVariables: { items: { counter: { description: 'Counts', sortOrder: 'first' } } },
					connections: {
						items: {
							good: { exported: 'reference', moduleId: 'bmd-atem', label: 'atem' },
							bad: { exported: 'reference', label: 'no module' },
						},
					},
					surfaceInstances: 'not a record',
					imageLibrary: { items: 'not a list', collections: [] },
				},
				userConfig
			)

			expect(result.customVariables.items.counter).toMatchObject({ description: 'Counts', sortOrder: 0 })
			expect(Object.keys(result.connections.items)).toEqual(['good'])
			expect(result).not.toHaveProperty('surfaceInstances')
			// A section whose items are invalid as a whole is left empty
			expect(result.imageLibrary).toEqual({ items: [], collections: [] })
		})

		test('leaves out an invalid field of a surface or group, as the import applies them field by field', () => {
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					surfaces: { s1: { name: 'Deck', config: { brightness: 'bright', custom: 1 } } },
					surfaceGroups: { g1: { name: 'Group', allowed_pages: [1, 'two'], never_lock: true } },
				},
				userConfig
			)

			expect(result.surfaces.s1).toEqual({ name: 'Deck', config: { custom: 1 } })
			expect(result.surfaceGroups.g1).toEqual({ name: 'Group', never_lock: true })
		})

		test('keeps the children of a collection that is dropped', () => {
			const child = { id: 'child', label: 'Child', sortOrder: 0, metaData: { enabled: true }, children: [] }
			const result: any = upgradeImport(
				{
					type: 'full',
					version: EXPORT_VERSION,
					connections: {
						collections: [
							{ label: 'No id', children: [child] },
							{ id: 'other', label: 5, children: [] },
						],
					},
				},
				userConfig
			)

			expect(result.connections.collections).toEqual([
				child,
				{ id: 'other', label: '', sortOrder: 0, metaData: { enabled: true }, children: [] },
			])
		})

		test('repairs the sections of a v17 export, which kept the collections of each separately', () => {
			const trigger = { type: 'trigger', options: { name: 'T' }, actions: [action] }
			const child = { id: 'child', label: 'Child', sortOrder: 0, metaData: { enabled: true }, children: [] }
			const result: any = upgradeImport(
				{
					type: 'full',
					version: 17,
					triggers: { t1: { ...trigger, actions: [{ ...action, options: 'none' }] }, t2: trigger },
					triggerCollections: [{ label: 'No id', children: [child] }],
					instances: { good: { moduleId: 'bmd-atem', label: 'atem' }, bad: { label: 'no module' } },
				},
				userConfig
			)

			expect(result.triggers.items.t1.actions[0]).toMatchObject({ id: 'a1', ...placeholder })
			expect(result.triggers.items.t2.actions[0]).toMatchObject({ id: 'a1', definitionId: 'send' })
			expect(result.triggers.collections).toEqual([child])
			expect(Object.keys(result.connections.items)).toEqual(['good'])
		})

		test('repairs the fields of a page, rather than failing a page export', () => {
			const result: any = upgradeImport(
				{ type: 'page', version: EXPORT_VERSION, page: { name: 7, gridSize: 'big', controls: {} } },
				userConfig
			)

			expect(result.page).toEqual({ name: '', controls: {} })
		})
	})

	test('refuses an export that is not a valid envelope', () => {
		expect(() => upgradeImport({ type: 'sparkle', version: EXPORT_VERSION }, userConfig)).toThrow(/Invalid export/)
		expect(() => upgradeImport({ type: 'page', version: EXPORT_VERSION }, userConfig)).toThrow(/Invalid export/)
		expect(() => upgradeImport({ type: 'full', version: 'new' }, userConfig)).toThrow(/Invalid export version/)
	})

	test('refuses an export from a newer version of Companion', () => {
		expect(() => upgradeImport({ type: 'full', version: EXPORT_VERSION + 1 }, userConfig)).toThrow(
			/newer version of Companion/
		)
	})
})
