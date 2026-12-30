import { createHash } from 'node:crypto'
import { captureException } from '@sentry/node'
import type * as SentryNode from '@sentry/node'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { exprVal } from '@companion-app/shared/Model/Options.js'
import type { ControlButtonLayered } from '../../lib/Controls/ControlTypes/Button/Layered.js'
import { createTestApp, type TestApp } from './TestApp.js'

// Booting the application takes a few seconds, so the default timeouts are too tight
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

vi.mock('@sentry/node', async (importOriginal) => ({
	...(await importOriginal<typeof SentryNode>()),
	captureException: vi.fn(),
}))

describe('editing over trpc, as the ui does', () => {
	let app: TestApp
	beforeEach(async () => {
		app = await createTestApp({ configDir: null, extraModulePath: null })
	})
	afterEach(async () => {
		// createTestApp() may have rejected before assigning, so guard so teardown can't mask that error
		await app?.close()
	})

	test('create a button and edit its text element, rendered by the real graphics pipeline', async () => {
		const location = { pageNumber: 1, row: 1, column: 1 }
		await app.trpc().controls.resetControls({ locations: [location], newType: 'button-layered' })

		const controlId = app.registry.page.store.getControlIdAt(location)
		expect(controlId).toBeTruthy()

		await app.trpc().controls.styles.updateOption({
			controlId: controlId!,
			elementId: 'text0',
			key: 'text',
			value: exprVal('Hello'),
		})

		// The model reflects the edit
		const control = app.registry.controls.getControl(controlId!) as ControlButtonLayered
		expect(control.drawing.tree.getElementById('text0')).toMatchObject({
			text: { isExpression: false, value: 'Hello' },
		})

		// And the real (in-process) renderer draws it
		await vi.waitFor(() => {
			const render = app.registry.graphics.getCachedRender(location)
			expect(render?.style).toMatchObject({ text: { text: 'Hello' } })
		})
	})

	test('add and configure an action entity, then press the button', async () => {
		app.createCustomVariable('result', 'initial')

		const location = { pageNumber: 1, row: 1, column: 1 }
		const controlId = app.createButton(location)
		const control = app.registry.controls.getControl(controlId) as ControlButtonLayered
		const stepId = control.entities.getStepIds()[0]

		const entityId = await app.trpc().controls.entities.add({
			controlId,
			entityLocation: { stepId, setId: 'down' },
			ownerId: null,
			connectionId: 'internal',
			entityType: EntityModelType.Action,
			entityDefinition: 'custom_variable_set_value',
		})
		expect(entityId).toBeTruthy()

		for (const [key, value] of [
			['name', exprVal('result')],
			['value', exprVal('set via trpc')],
		] as const) {
			await app.trpc().controls.entities.setOption({
				controlId,
				entityLocation: { stepId, setId: 'down' },
				entityId: entityId!,
				key,
				value,
			})
		}

		app.pressButton(location, true)
		await vi.waitFor(() => {
			expect(app.getCustomVariableValue('result')).toBe('set via trpc')
		})
	})

	test('page management', async () => {
		await app.trpc().pages.insert({ asPageNumber: 2, pageNames: ['Second'] })
		expect(app.registry.page.store.getPageInfo(2)?.name).toBe('Second')

		// The new page got its default navigation buttons
		expect(app.registry.page.store.getControlIdAt({ pageNumber: 2, row: 0, column: 0 })).toBeTruthy() // pageup
		expect(app.registry.page.store.getControlIdAt({ pageNumber: 2, row: 1, column: 0 })).toBeTruthy() // pagenum
		expect(app.registry.page.store.getControlIdAt({ pageNumber: 2, row: 2, column: 0 })).toBeTruthy() // pagedown

		await app.trpc().pages.setName({ pageNumber: 2, name: 'Renamed' })
		expect(app.registry.page.store.getPageInfo(2)?.name).toBe('Renamed')

		await app.trpc().pages.remove({ pageNumber: 2 })
		expect(app.registry.page.store.getPageInfo(2)).toBeUndefined()

		// The last remaining page cannot be removed
		expect(await app.trpc().pages.remove({ pageNumber: 1 })).toBe('fail')
	})

	test('custom variable lifecycle', async () => {
		await app.trpc().customVariables.create({ name: 'cv', defaultVal: 'default-value' })
		expect(app.getCustomVariableValue('cv')).toBe('default-value')

		await app.trpc().customVariables.setCurrent({ name: 'cv', value: 'current-value' })
		expect(app.getCustomVariableValue('cv')).toBe('current-value')

		await app.trpc().customVariables.delete({ name: 'cv' })
		expect(app.registry.variables.custom.hasCustomVariable('cv')).toBe(false)
	})
})

describe('expected failures over trpc', () => {
	let app: TestApp
	beforeEach(async () => {
		vi.mocked(captureException).mockClear()
		app = await createTestApp({ configDir: null, extraModulePath: null })
	})
	afterEach(async () => {
		await app?.close()
	})

	test('saving the config of an unknown connection is not found', async () => {
		await expect(
			app.trpc().instances.connections.setConfig({ connectionId: 'missing', label: 'test' })
		).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Connection not found' })
	})

	test('saving the config of an unknown surface integration is a bad request', async () => {
		await expect(
			app.trpc().instances.surfaces.setConfig({ instanceId: 'missing', label: 'test' })
		).rejects.toMatchObject({ code: 'BAD_REQUEST' })
	})

	async function prepareImport(file: unknown) {
		const data = Buffer.from(JSON.stringify(file))
		const trpc = app.trpc()

		const sessionId = await trpc.importExport.prepareImport.start({ name: 'test.companionconfig', size: data.length })
		if (!sessionId) throw new Error('Failed to start upload')
		await trpc.importExport.prepareImport.uploadChunk({ sessionId, offset: 0, data: data.toString('base64') })

		return trpc.importExport.prepareImport.complete({
			sessionId,
			expectedChecksum: createHash('sha1').update(data).digest('hex'),
			userData: null,
		})
	}

	test('importing a file from a newer version is a bad request, which is not reported', async () => {
		await expect(prepareImport({ type: 'full', version: 9999 })).rejects.toMatchObject({
			code: 'BAD_REQUEST',
			message: expect.stringContaining('This file is from a newer version of Companion'),
		})
		expect(captureException).not.toHaveBeenCalled()
	})

	test('importing a file which is not a config is a bad request, which is still reported', async () => {
		await expect(prepareImport({ hello: 'world' })).rejects.toMatchObject({
			code: 'BAD_REQUEST',
			message: expect.stringContaining('Unable to load this file'),
		})
		// It may be a bug in an upgrade or the schema, rather than a bad file
		expect(captureException).toHaveBeenCalledTimes(1)
	})
})
