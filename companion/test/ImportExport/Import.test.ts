import { describe, expect, test } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import {
	CreateBankControlId,
	CreateCustomActionControlId,
	CreateCustomElementControlId,
	CreateCustomFeedbackControlId,
	CreateCustomPresetControlId,
	CreateTriggerControlId,
	type SomeControlId,
} from '@companion-app/shared/ControlId.js'
import type { ExportInstances, ExportPageContent } from '@companion-app/shared/Model/Export/Latest.js'
import type { ClientImportOrResetSelection, ImportOrResetType } from '@companion-app/shared/Model/ImportExport.js'
import type { ControlsController } from '../../lib/Controls/Controller.js'
import type { DataUserConfig } from '../../lib/Data/UserConfig.js'
import type { GraphicsController } from '../../lib/Graphics/Controller.js'
import { ImportController } from '../../lib/ImportExport/Import.js'
import type { InstanceController } from '../../lib/Instance/Controller.js'
import type { InternalController } from '../../lib/Internal/Controller.js'
import type { PageController } from '../../lib/Page/Controller.js'
import type { SurfaceController } from '../../lib/Surface/Controller.js'
import type { VariablesController } from '../../lib/Variables/Controller.js'
import { mockGetKey } from '../utils/MockUserConfig.js'

// These tests drive the real ImportController against mocked leaf controllers, but keep the genuine
// fixup logic (ImportFixup + VisitorReferencesUpdater) in the loop. The focus is orchestration:
// connection remapping (create / reuse / ignore), page & trigger import, and the reset-and-import
// config gating in importFull.

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

const DEFAULT_GRID_SIZE = { minColumn: 0, maxColumn: 7, minRow: 0, maxRow: 3 }

function pageControls(controls: ExportPageContent['controls']): ExportPageContent {
	return { name: 'Imported Page', controls, gridSize: DEFAULT_GRID_SIZE }
}

function createImportController() {
	const controls = mockDeep<ControlsController>(mockOptions)
	const graphics = mockDeep<GraphicsController>(mockOptions)
	const instance = mockDeep<InstanceController>(mockOptions)
	const internalModule = mockDeep<InternalController>(mockOptions)
	const page = mockDeep<PageController>(mockOptions)
	const surfaces = mockDeep<SurfaceController>(mockOptions)
	const userconfig = mockDeep<DataUserConfig>(mockOptions)
	const variables = mockDeep<VariablesController>(mockOptions)

	// ── Baseline stubs shared by most paths ──
	internalModule.visitEntityReferences.mockReturnValue(undefined)

	userconfig.getKey.mockImplementation(mockGetKey({ gridSize: { ...DEFAULT_GRID_SIZE } }, 'default'))
	userconfig.setKey.mockReturnValue(undefined)

	controls.deleteControl.mockReturnValue(undefined)
	controls.importControl.mockReturnValue(undefined as any)
	controls.getControl.mockReturnValue(undefined)
	controls.importTrigger.mockReturnValue(undefined as any)
	controls.importExpressionVariable.mockReturnValue(undefined)
	controls.getAllControls.mockReturnValue(new Map())
	controls.replaceExpressionVariableCollections.mockReturnValue(undefined)
	controls.importCustomAction.mockReturnValue(true)
	controls.replaceCustomActionCollections.mockReturnValue(undefined)
	controls.importCustomFeedback.mockReturnValue(true)
	controls.replaceCustomFeedbackCollections.mockReturnValue(undefined)
	controls.importCustomElement.mockReturnValue(true)
	controls.replaceCustomElementCollections.mockReturnValue(undefined)
	controls.importCustomPreset.mockReturnValue(true)
	controls.replaceCustomPresetCollections.mockReturnValue(undefined)
	controls.replaceTriggerCollections.mockReturnValue(undefined)

	graphics.clearAllForPage.mockReturnValue(undefined)
	graphics.imageLibrary.importImageLibrary.mockReturnValue(undefined)

	page.resetPage.mockReturnValue([])
	page.setPageName.mockReturnValue(undefined)
	page.store.getPageId.mockReturnValue('page-id-1')
	page.store.getPageCount.mockReturnValue(1)
	page.insertPages.mockReturnValue([])

	// Connection creation: hand back a deterministic new id derived from the requested label.
	let created = 0
	instance.addConnectionWithLabel.mockImplementation((_module: any, label: string) => {
		created++
		return [`new-conn-${created}`, { label }] as any
	})
	instance.setConnectionLabelAndConfig.mockReturnValue(undefined as any)
	instance.getLabelForConnection.mockReturnValue(undefined)
	instance.getIdForLabel.mockReturnValue(undefined)
	instance.getInstanceConfigOfType.mockReturnValue(undefined)
	instance.getSurfaceInstanceClientJson.mockReturnValue({})
	;(instance.connectionCollections as any).removeUnknownCollectionReferences = () => {}
	instance.connectionCollections.replaceCollections.mockReturnValue(undefined)
	instance.surfaceInstanceCollections.replaceCollections.mockReturnValue(undefined)

	variables.custom.replaceCollections.mockReturnValue(undefined)
	variables.custom.replaceDefinitions.mockReturnValue(undefined)

	surfaces.importSurfaces.mockReturnValue(undefined)

	const controller = new ImportController(
		controls,
		graphics,
		instance,
		internalModule,
		page,
		surfaces,
		userconfig,
		variables
	)

	return { controller, controls, graphics, instance, internalModule, page, surfaces, userconfig, variables }
}

const oneConnection: ExportInstances = {
	'old-conn': { exported: 'reference', label: 'my-connection', moduleId: 'demo-module', sortOrder: 0 },
} as any

// ── importSinglePage ────────────────────────────────────────────────────────

describe('importSinglePage', () => {
	test('creates new connections, resets the target page and imports its controls', async () => {
		const { controller, controls, graphics, instance, page } = createImportController()
		page.resetPage.mockReturnValue([CreateBankControlId('discarded-control')])

		const pageInfo = pageControls({ 0: { 0: { type: 'pagenum' } }, 1: { 2: { type: 'pageup' } } })

		const remap = await controller.importSinglePage(oneConnection, {}, pageInfo, 3)

		// A new connection was created and reported back for reuse by future imports
		expect(instance.addConnectionWithLabel).toHaveBeenCalledWith(
			{ type: 'demo-module' },
			'my-connection',
			expect.objectContaining({ disabled: true })
		)
		expect(remap['old-conn']).toBe('new-conn-1')

		// The old page was reset and its discarded controls deleted
		expect(page.resetPage).toHaveBeenCalledWith(3)
		expect(controls.deleteControl).toHaveBeenCalledWith(CreateBankControlId('discarded-control'))
		expect(graphics.clearAllForPage).toHaveBeenCalledWith(3)
		expect(page.setPageName).toHaveBeenCalledWith(3, 'Imported Page')

		// Both controls were imported at their locations
		expect(controls.importControl).toHaveBeenCalledWith({ pageNumber: 3, row: 0, column: 0 }, { type: 'pagenum' })
		expect(controls.importControl).toHaveBeenCalledWith({ pageNumber: 3, row: 1, column: 2 }, { type: 'pageup' })
	})

	test.each([
		[
			'a reference, the defaults of its module',
			{ exported: 'reference' },
			{ enabled: true, config: null, secrets: null },
		],
		[
			'one without its secrets, its config',
			{ exported: 'withoutSecrets', config: { host: '1.2.3.4' }, enabled: false },
			{ enabled: false, config: { host: '1.2.3.4' }, secrets: null },
		],
		[
			'a complete one, its config and secrets',
			{ exported: 'complete', config: { host: '1.2.3.4' }, secrets: { password: 'x' } },
			{ enabled: true, config: { host: '1.2.3.4' }, secrets: { password: 'x' } },
		],
	])('gives a new connection from %s', async (_name, exported, expected) => {
		const { controller, instance } = createImportController()

		const connections: any = { 'old-conn': { label: 'my-connection', moduleId: 'demo-module', ...exported } }
		await controller.importSinglePage(connections, {}, pageControls({}), 3)

		expect(instance.setConnectionLabelAndConfig).toHaveBeenCalledWith('new-conn-1', expect.objectContaining(expected))
	})

	test('reuses an existing connection when the remapping points at a live connection', async () => {
		const { controller, instance } = createImportController()
		instance.getLabelForConnection.mockReturnValue('existing-label')

		const remap = await controller.importSinglePage(oneConnection, { 'old-conn': 'existing-conn' }, pageControls({}), 2)

		// No new connection created - the existing one is reused
		expect(instance.addConnectionWithLabel).not.toHaveBeenCalled()
		expect(remap['old-conn']).toBe('existing-conn')
	})

	test('honours the _ignore remapping (connection is skipped, not created)', async () => {
		const { controller, instance } = createImportController()

		const remap = await controller.importSinglePage(oneConnection, { 'old-conn': '_ignore' }, pageControls({}), 2)

		expect(instance.addConnectionWithLabel).not.toHaveBeenCalled()
		expect(remap['old-conn']).toBe('_ignore')
	})

	test('expands the configured grid when the imported page needs a larger grid', async () => {
		const { controller, userconfig } = createImportController()
		// Page references column 10 / row 5, beyond the default 8x4 grid
		const pageInfo = pageControls({ 5: { 10: { type: 'pagenum' } } })
		pageInfo.gridSize = { minColumn: 0, maxColumn: 10, minRow: 0, maxRow: 5 }

		await controller.importSinglePage(undefined, {}, pageInfo, 2)

		expect(userconfig.setKey).toHaveBeenCalledWith('gridSize', expect.objectContaining({ maxColumn: 10, maxRow: 5 }))
	})

	test('a control-less page still imports (no controls, grid unchanged)', async () => {
		const { controller, controls, userconfig } = createImportController()

		await controller.importSinglePage(undefined, {}, pageControls({}), 2)

		expect(controls.importControl).not.toHaveBeenCalled()
		// Grid already fits -> no resize
		expect(userconfig.setKey).not.toHaveBeenCalled()
	})
})

// ── importTriggers ──────────────────────────────────────────────────────────

const oneTrigger: Record<string, any> = {
	t1: { type: 'trigger', options: { name: 'Trigger One' } },
}

describe('importTriggers', () => {
	test('imports selected triggers under their original id when free', () => {
		const { controller, controls } = createImportController()

		const remap = controller.importTriggers(oneConnection, {}, oneTrigger, ['t1'], false)

		expect(controls.importTrigger).toHaveBeenCalledTimes(1)
		expect(controls.importTrigger).toHaveBeenCalledWith(CreateTriggerControlId('t1'), expect.any(Object))
		expect(remap['old-conn']).toBe('new-conn-1')
	})

	test('only the selected triggers are imported', () => {
		const { controller, controls } = createImportController()
		const triggers = {
			t1: { type: 'trigger', options: { name: 'One' } } as any,
			t2: { type: 'trigger', options: { name: 'Two' } } as any,
		}

		controller.importTriggers(undefined, {}, triggers, ['t2'], false)

		expect(controls.importTrigger).toHaveBeenCalledTimes(1)
		expect(controls.importTrigger).toHaveBeenCalledWith(CreateTriggerControlId('t2'), expect.any(Object))
	})

	test('a colliding trigger id is imported under a freshly generated id', () => {
		const { controller, controls } = createImportController()
		// The original id is already taken
		controls.getControl.mockImplementation((id: string) =>
			id === CreateTriggerControlId('t1') ? ({} as any) : undefined
		)

		controller.importTriggers(undefined, {}, oneTrigger, ['t1'], false)

		const importedId = controls.importTrigger.mock.calls[0][0]
		expect(importedId).not.toBe(CreateTriggerControlId('t1'))
		expect(importedId.startsWith(CreateTriggerControlId(''))).toBe(true)
	})

	test('replaceExisting deletes existing trigger controls first', () => {
		const { controller, controls } = createImportController()
		controls.getAllControls.mockReturnValue(
			new Map<SomeControlId, any>([
				[CreateTriggerControlId('existing'), { type: 'trigger' }],
				[CreateBankControlId('keep'), { type: 'button' }],
			])
		)

		controller.importTriggers(undefined, {}, oneTrigger, ['t1'], true)

		// Only the existing trigger is deleted, not the button
		expect(controls.deleteControl).toHaveBeenCalledWith(CreateTriggerControlId('existing'))
		expect(controls.deleteControl).not.toHaveBeenCalledWith(CreateBankControlId('keep'))
	})

	test('replaceExisting=false leaves existing controls untouched', () => {
		const { controller, controls } = createImportController()
		controls.getAllControls.mockReturnValue(
			new Map<SomeControlId, any>([[CreateTriggerControlId('existing'), { type: 'trigger' }]])
		)

		controller.importTriggers(undefined, {}, oneTrigger, ['t1'], false)

		expect(controls.deleteControl).not.toHaveBeenCalled()
	})
})

// ── importFull: config gating ───────────────────────────────────────────────

function fullConfig(overrides: Partial<ClientImportOrResetSelection> = {}): ClientImportOrResetSelection {
	const all: ImportOrResetType = 'reset-and-import'
	return {
		buttons: all,
		connections: 'reset',
		surfaces: { known: all, instances: all, remote: all },
		triggers: all,
		customVariables: all,
		expressionVariables: all,
		customActions: all,
		customFeedbacks: all,
		customElements: all,
		customPresets: all,
		userconfig: 'reset',
		imageLibrary: all,
		...overrides,
	}
}

describe('importFull config gating', () => {
	function baseData(): any {
		return {
			type: 'full',
			version: 12,
			connections: { items: oneConnection, collections: [] },
			pages: { 1: pageControls({ 0: { 0: { type: 'pagenum' } } }) },
			triggers: { items: { t1: { type: 'trigger', options: { name: 'T' } } }, collections: [] },
			customVariables: { items: { v: { defaultValue: '1' } }, collections: [] },
			expressionVariables: { items: {}, collections: [] },
			customActions: {
				items: {
					ca1: {
						type: 'custom-action',
						options: { name: 'CA', description: '', sortOrder: 0 },
						inputs: [{ type: 'checkbox', id: 'flag', label: 'Flag', default: false }],
						actions: [
							{
								type: 'action',
								id: 'a1',
								connectionId: 'internal',
								definitionId: 'wait',
								options: {},
								upgradeIndex: undefined,
							},
						],
						localVariables: [],
					},
				},
				collections: [{ id: 'col', label: 'Col', sortOrder: 0, children: [], metaData: null }],
			},
			customFeedbacks: {
				items: {
					cf1: {
						type: 'custom-feedback',
						options: { name: 'CF', description: '', sortOrder: 0 },
						inputs: [{ type: 'checkbox', id: 'flag', label: 'Flag', default: false }],
						feedbacks: [
							{
								type: 'feedback',
								id: 'f1',
								connectionId: 'internal',
								definitionId: 'check_expression',
								options: {},
								upgradeIndex: undefined,
							},
						],
						localVariables: [],
					},
				},
				collections: [{ id: 'fcol', label: 'FCol', sortOrder: 0, children: [], metaData: null }],
			},
			customElements: {
				items: {
					ce1: {
						type: 'custom-element',
						options: { name: 'CE', description: '', sortOrder: 0, notes: '' },
						inputs: [{ type: 'textinput', id: 'label', label: 'Label', default: '' }],
						elements: [
							{ type: 'canvas', id: 'canvas', name: 'Canvas' },
							{
								type: 'group',
								id: 'g1',
								name: 'Group',
								children: [{ type: 'canvas', id: 'nestedCanvas', name: 'Canvas' }],
							},
						],
					},
				},
				collections: [{ id: 'ecol', label: 'ECol', sortOrder: 0, children: [], metaData: null }],
			},
			customPresets: {
				items: {
					cp1: {
						type: 'custom-preset',
						options: { name: 'CP', description: '', sortOrder: 0 },
						style: { layers: [] },
						feedbacks: [],
						steps: {
							0: {
								action_sets: {
									down: {
										type: 'press',
										actions: [
											{
												type: 'action',
												id: 'pa1',
												connectionId: 'internal',
												definitionId: 'wait',
												options: {},
												upgradeIndex: undefined,
											},
										],
									},
									up: { type: 'release', actions: [] },
								},
								options: {},
							},
						},
						localVariables: [],
					},
				},
				collections: [{ id: 'pcol', label: 'PCol', sortOrder: 0, children: [], metaData: null }],
			},
			imageLibrary: { items: [{ info: { name: 'i' } }], collections: [] },
		}
	}

	test('imports each enabled section', async () => {
		const { controller, controls, variables, graphics, instance } = createImportController()

		await controller.importFull(baseData(), fullConfig())

		expect(instance.addConnectionWithLabel).toHaveBeenCalled()
		expect(variables.custom.replaceDefinitions).toHaveBeenCalledWith({ v: { defaultValue: '1' } })
		expect(controls.importTrigger).toHaveBeenCalledWith(CreateTriggerControlId('t1'), expect.any(Object))
		expect(controls.importControl).toHaveBeenCalledWith({ pageNumber: 1, row: 0, column: 0 }, { type: 'pagenum' })
		expect(graphics.imageLibrary.importImageLibrary).toHaveBeenCalledWith([], [{ info: { name: 'i' } }])
		expect(controls.replaceCustomActionCollections).toHaveBeenCalledWith([
			{ id: 'col', label: 'Col', sortOrder: 0, children: [], metaData: null },
		])
		expect(controls.importCustomAction).toHaveBeenCalledWith(
			CreateCustomActionControlId('ca1'),
			expect.objectContaining({
				type: 'custom-action',
				inputs: [{ type: 'checkbox', id: 'flag', label: 'Flag', default: false }],
				actions: [expect.objectContaining({ id: 'a1', connectionId: 'internal', definitionId: 'wait' })],
			})
		)
		expect(controls.replaceCustomFeedbackCollections).toHaveBeenCalledWith([
			{ id: 'fcol', label: 'FCol', sortOrder: 0, children: [], metaData: null },
		])
		expect(controls.importCustomFeedback).toHaveBeenCalledWith(
			CreateCustomFeedbackControlId('cf1'),
			expect.objectContaining({
				type: 'custom-feedback',
				inputs: [{ type: 'checkbox', id: 'flag', label: 'Flag', default: false }],
				feedbacks: [expect.objectContaining({ id: 'f1', connectionId: 'internal', definitionId: 'check_expression' })],
			})
		)
		expect(controls.replaceCustomElementCollections).toHaveBeenCalledWith([
			{ id: 'ecol', label: 'ECol', sortOrder: 0, children: [], metaData: null },
		])
		// It never has a canvas, at any depth, as it is drawn inside the bounds of its use
		expect(controls.importCustomElement).toHaveBeenCalledWith(
			CreateCustomElementControlId('ce1'),
			expect.objectContaining({
				type: 'custom-element',
				inputs: [{ type: 'textinput', id: 'label', label: 'Label', default: '' }],
				elements: [expect.objectContaining({ id: 'g1', type: 'group', children: [] })],
			})
		)
		expect(controls.replaceCustomPresetCollections).toHaveBeenCalledWith([
			{ id: 'pcol', label: 'PCol', sortOrder: 0, children: [], metaData: null },
		])
		expect(controls.importCustomPreset).toHaveBeenCalledWith(
			CreateCustomPresetControlId('cp1'),
			expect.objectContaining({
				type: 'custom-preset',
				options: expect.objectContaining({ name: 'CP' }),
				steps: {
					0: expect.objectContaining({
						action_sets: expect.objectContaining({
							down: expect.objectContaining({
								actions: [expect.objectContaining({ id: 'pa1', connectionId: 'internal', definitionId: 'wait' })],
							}),
						}),
					}),
				},
			})
		)
	})

	test('keeps the actions which call a custom action', async () => {
		const { controller, controls } = createImportController()

		const data = baseData()
		data.triggers.items.t1.actions = [
			{
				type: 'action',
				id: 'call',
				connectionId: CUSTOM_CONNECTION_ID,
				definitionId: 'ca1',
				options: { flag: { isExpression: false, value: true } },
			},
		]

		await controller.importFull(data, fullConfig())

		expect(controls.importTrigger).toHaveBeenCalledWith(
			CreateTriggerControlId('t1'),
			expect.objectContaining({
				actions: [expect.objectContaining({ id: 'call', connectionId: CUSTOM_CONNECTION_ID })],
			})
		)
	})

	test('keeps the feedbacks which use a custom feedback', async () => {
		const { controller, controls } = createImportController()

		const data = baseData()
		data.triggers.items.t1.condition = [
			{
				type: 'feedback',
				id: 'use',
				connectionId: CUSTOM_CONNECTION_ID,
				definitionId: 'cf1',
				options: { flag: { isExpression: false, value: true } },
			},
		]

		await controller.importFull(data, fullConfig())

		expect(controls.importTrigger).toHaveBeenCalledWith(
			CreateTriggerControlId('t1'),
			expect.objectContaining({
				condition: [expect.objectContaining({ id: 'use', connectionId: CUSTOM_CONNECTION_ID, definitionId: 'cf1' })],
			})
		)
	})

	test('keeps the calls between custom actions and between custom feedbacks', async () => {
		const { controller, controls } = createImportController()

		const data = baseData()
		data.customActions.items.ca2 = {
			...data.customActions.items.ca1,
			actions: [{ type: 'action', id: 'call', connectionId: CUSTOM_CONNECTION_ID, definitionId: 'ca1', options: {} }],
		}
		data.customFeedbacks.items.cf2 = {
			...data.customFeedbacks.items.cf1,
			feedbacks: [
				{ type: 'feedback', id: 'use', connectionId: CUSTOM_CONNECTION_ID, definitionId: 'cf1', options: {} },
			],
		}

		await controller.importFull(data, fullConfig())

		// The ids are kept, so the calls still point at the imported definitions
		expect(controls.importCustomAction).toHaveBeenCalledWith(CreateCustomActionControlId('ca1'), expect.any(Object))
		expect(controls.importCustomAction).toHaveBeenCalledWith(
			CreateCustomActionControlId('ca2'),
			expect.objectContaining({
				actions: [expect.objectContaining({ id: 'call', connectionId: CUSTOM_CONNECTION_ID, definitionId: 'ca1' })],
			})
		)
		expect(controls.importCustomFeedback).toHaveBeenCalledWith(CreateCustomFeedbackControlId('cf1'), expect.any(Object))
		expect(controls.importCustomFeedback).toHaveBeenCalledWith(
			CreateCustomFeedbackControlId('cf2'),
			expect.objectContaining({
				feedbacks: [expect.objectContaining({ id: 'use', connectionId: CUSTOM_CONNECTION_ID, definitionId: 'cf1' })],
			})
		)
	})

	test('sections set to "unchanged" are not imported', async () => {
		const { controller, controls, variables, graphics, instance } = createImportController()

		const config = fullConfig({
			buttons: 'unchanged',
			triggers: 'unchanged',
			customVariables: 'unchanged',
			expressionVariables: 'unchanged',
			customActions: 'unchanged',
			customFeedbacks: 'unchanged',
			customElements: 'unchanged',
			customPresets: 'unchanged',
			imageLibrary: 'unchanged',
			surfaces: { known: 'unchanged', instances: 'unchanged', remote: 'unchanged' },
		})

		await controller.importFull(baseData(), config)

		expect(controls.importCustomAction).not.toHaveBeenCalled()
		expect(controls.importCustomFeedback).not.toHaveBeenCalled()
		expect(controls.importCustomPreset).not.toHaveBeenCalled()

		expect(controls.importControl).not.toHaveBeenCalled()
		expect(controls.importTrigger).not.toHaveBeenCalled()
		expect(variables.custom.replaceDefinitions).not.toHaveBeenCalled()
		expect(graphics.imageLibrary.importImageLibrary).not.toHaveBeenCalled()
		// Connections are always imported (they are referenced by everything else)
		expect(instance.addConnectionWithLabel).toHaveBeenCalled()
	})

	test('connections "unchanged" merges collections and reuses connections matching by label+module', async () => {
		const { controller, instance } = createImportController()
		// An existing connection with the same label and module exists -> reuse it, don't create
		instance.getIdForLabel.mockReturnValue('existing-conn')
		instance.getInstanceConfigOfType.mockReturnValue({ moduleId: 'demo-module' } as any)
		instance.getLabelForConnection.mockReturnValue('my-connection')

		const config = fullConfig({
			connections: 'unchanged',
			buttons: 'unchanged',
			triggers: 'unchanged',
			customVariables: 'unchanged',
			expressionVariables: 'unchanged',
			imageLibrary: 'unchanged',
			surfaces: { known: 'unchanged', instances: 'unchanged', remote: 'unchanged' },
		})

		await controller.importFull(baseData(), config)

		// merge mode -> replaceCollections called with merge=true
		expect(instance.connectionCollections.replaceCollections).toHaveBeenCalledWith([], true)
		// existing connection reused, so nothing new created
		expect(instance.addConnectionWithLabel).not.toHaveBeenCalled()
	})

	test('an invalid remote surface does not stop the rest being imported', async () => {
		const { controller, surfaces } = createImportController()
		surfaces.outbound.reset.mockReturnValue(undefined)
		surfaces.outbound.addOutboundConnection.mockImplementation((info) => {
			if (info.displayName === 'Bad') throw new Error('Invalid value')
		})

		const remote = (id: string, displayName: string) => ({
			id,
			type: 'plugin',
			enabled: true,
			displayName,
			moduleId: 'mod',
			instanceId: 'inst',
			config: {},
			collectionId: null,
			sortOrder: 0,
		})
		const data = baseData()
		data.remoteSurfaces = { bad: remote('bad', 'Bad'), good: remote('good', 'Good') }

		await controller.importFull(
			data,
			fullConfig({
				buttons: 'unchanged',
				triggers: 'unchanged',
				customVariables: 'unchanged',
				expressionVariables: 'unchanged',
				imageLibrary: 'unchanged',
				surfaces: { known: 'unchanged', instances: 'unchanged', remote: 'reset-and-import' },
			})
		)

		expect(surfaces.outbound.addOutboundConnection).toHaveBeenCalledTimes(2)
		expect(surfaces.outbound.addOutboundConnection).toHaveBeenLastCalledWith(
			expect.objectContaining({ displayName: 'Good' })
		)
	})

	test('inserts pages when the import references a page beyond the current count', async () => {
		const { controller, page } = createImportController()

		const data = baseData()
		data.pages = { 3: pageControls({}) } // page 3 with only 1 page existing

		await controller.importFull(
			data,
			fullConfig({
				connections: 'reset',
				triggers: 'unchanged',
				customVariables: 'unchanged',
				expressionVariables: 'unchanged',
				imageLibrary: 'unchanged',
				surfaces: { known: 'unchanged', instances: 'unchanged', remote: 'unchanged' },
			})
		)

		// Needs to grow from 1 page to 3 -> insert 2 pages
		expect(page.insertPages).toHaveBeenCalledWith(2, ['Page', 'Page'])
	})
})
