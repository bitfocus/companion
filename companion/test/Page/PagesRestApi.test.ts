import express from 'express'
import supertest from 'supertest'
import { describe, expect, test, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import { CreateBankControlId } from '../../../shared-lib/lib/ControlId.js'
import type { SomeControl } from '../../lib/Controls/IControlFragments.js'
import { getRestApiButtonType } from '../../lib/Controls/RestApi/ButtonType.js'
import { createPagesRestApiRouter, PAGES_API_BASE_PATH } from '../../lib/Page/PagesRestApi.js'
import type { IPageStore } from '../../lib/Page/Store.js'
import { REST_API_BASE_PATH } from '../../lib/Service/RestApi/constants.js'
import { generateOpenApiDocument } from '../../lib/Service/RestApi/openapi.js'
import { createRestApiRouter } from '../../lib/Service/RestApi/RestApiRouter.js'
import {
	createTestEnabledUserConfig,
	createTestRestApiResources,
	createTestTokenStore,
} from '../Service/RestApi/RestApiTestHelpers.js'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

const { store: tokenStore, mint } = createTestTokenStore()
const tokens = {
	read: mint(['read']),
	write: mint(['read', 'write']),
}

const PAGES_PATH = `${REST_API_BASE_PATH}${PAGES_API_BASE_PATH}`

const CONTROL_ID = CreateBankControlId('button1')
const PAGE_ID = 'page-id-1'
const GRID = { minRow: 0, maxRow: 3, minColumn: -1, maxColumn: 7 }

function fakeControl(controlId: string, type: string): SomeControl {
	return { controlId, type } as unknown as SomeControl
}

/** One page, named Main, with a button at row 0, column 1 */
function createService() {
	const controls = new Map<string, SomeControl>([[CONTROL_ID, fakeControl(CONTROL_ID, 'button-layered')]])
	let pageName = 'Main'

	const pageStore = mockDeep<IPageStore>(mockOptions)
	pageStore.getPageNumber.mockImplementation((id) => (id === PAGE_ID ? 1 : null))
	pageStore.getPageIds.mockReturnValue([PAGE_ID])
	pageStore.getPageName.mockImplementation(() => pageName)
	pageStore.getPageInfo.mockImplementation(() => ({
		id: PAGE_ID,
		name: pageName,
		controls: { 0: { 1: CONTROL_ID } },
	}))
	pageStore.getControlIdAt.mockImplementation((location) =>
		location.row === 0 && location.column === 1 ? CONTROL_ID : null
	)

	const setPageName = vi.fn((_pageNumber: number, name: string) => {
		pageName = name
	})
	const userconfig = { getKey: () => GRID }

	const restApiRouter = createRestApiRouter(
		createTestRestApiResources({
			page: {
				createRestApiRouter: (logger) =>
					createPagesRestApiRouter({
						logger,
						pageController: { setPageName },
						pageStore,
						controlsController: { getControl: (id) => controls.get(id) },
						userconfig: userconfig as any,
					}),
			},
		}),
		createTestEnabledUserConfig(),
		tokenStore,
		{ appVersion: '5.0.0-test' }
	)

	const app = express()
	// As the app parses it
	app.use(express.json({ strict: false }))
	app.use(REST_API_BASE_PATH, restApiRouter)

	return { app, setPageName }
}

const expectedPage = {
	id: PAGE_ID,
	number: 1,
	name: 'Main',
	grid: GRID,
	controls: [{ row: 0, column: 1, controlId: CONTROL_ID, type: 'button' }],
}

describe('REST API pages', () => {
	test('lists pages with the grid bounds', async () => {
		const { app } = createService()
		const res = await supertest(app).get(PAGES_PATH).set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		expect(res.body).toEqual({
			data: [{ id: PAGE_ID, number: 1, name: 'Main' }],
			meta: { total: 1, limit: 1, offset: 0, grid: GRID },
		})
	})

	test('gets a page with its buttons', async () => {
		const { app } = createService()
		const res = await supertest(app).get(`${PAGES_PATH}/${PAGE_ID}`).set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		expect(res.body.data).toEqual(expectedPage)
	})

	test('unknown page is 404', async () => {
		const { app } = createService()
		const res = await supertest(app).get(`${PAGES_PATH}/nope`).set('Authorization', `Bearer ${tokens.read}`)
		expect(res.status).toBe(404)
	})

	test('needs a token', async () => {
		const { app } = createService()
		const res = await supertest(app).get(PAGES_PATH)
		expect(res.status).toBe(401)
	})

	test('gets the button at a location', async () => {
		const { app } = createService()
		const res = await supertest(app)
			.get(`${PAGES_PATH}/${PAGE_ID}/controls/0/1`)
			.set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(200)
		expect(res.body.data).toEqual({ row: 0, column: 1, controlId: CONTROL_ID, type: 'button' })
	})

	test('an empty location is 404', async () => {
		const { app } = createService()
		const res = await supertest(app)
			.get(`${PAGES_PATH}/${PAGE_ID}/controls/1/1`)
			.set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(404)
	})

	test('a location on an unknown page is 404', async () => {
		const { app } = createService()
		const res = await supertest(app)
			.get(`${PAGES_PATH}/nope/controls/0/1`)
			.set('Authorization', `Bearer ${tokens.read}`)

		expect(res.status).toBe(404)
	})

	test('renames a page', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ name: 'Stage' })

		expect(res.status).toBe(200)
		expect(setPageName).toHaveBeenCalledWith(1, 'Stage')
		expect(res.body.data).toEqual({ ...expectedPage, name: 'Stage' })
	})

	test('an empty patch changes nothing', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({})

		expect(res.status).toBe(200)
		expect(setPageName).not.toHaveBeenCalled()
		expect(res.body.data).toEqual(expectedPage)
	})

	test('a patch with no body changes nothing', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app).patch(`${PAGES_PATH}/${PAGE_ID}`).set('Authorization', `Bearer ${tokens.write}`)

		expect(res.status).toBe(200)
		expect(setPageName).not.toHaveBeenCalled()
	})

	test('a patch with a null body is refused', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.set('Content-Type', 'application/json')
			.send('null')

		expect(res.status).toBe(400)
		expect(setPageName).not.toHaveBeenCalled()
	})

	test('a patch with a body that is not JSON is refused', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.set('Content-Type', 'application/xml')
			.send('<page><name>Stage</name></page>')

		expect(res.status).toBe(400)
		expect(setPageName).not.toHaveBeenCalled()
	})

	test('the patch body is optional in the OpenAPI document', () => {
		const paths = generateOpenApiDocument({ appVersion: '0.0.0' }).paths ?? {}

		expect(paths[`${PAGES_API_BASE_PATH}/{pageId}`]?.patch?.requestBody).toMatchObject({ required: false })
		// A body with required fields is still required
		expect(paths[`/buttons/v1`]?.post?.requestBody).toMatchObject({ required: true })
	})

	test('patching refuses unknown fields', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ name: 'Stage', number: 2 })

		expect(res.status).toBe(400)
		expect(setPageName).not.toHaveBeenCalled()
	})

	test('patching an unknown page is 404', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/nope`)
			.set('Authorization', `Bearer ${tokens.write}`)
			.send({ name: 'Stage' })

		expect(res.status).toBe(404)
		expect(setPageName).not.toHaveBeenCalled()
	})

	test('patching needs the write scope', async () => {
		const { app, setPageName } = createService()
		const res = await supertest(app)
			.patch(`${PAGES_PATH}/${PAGE_ID}`)
			.set('Authorization', `Bearer ${tokens.read}`)
			.send({ name: 'Stage' })

		expect(res.status).toBe(403)
		expect(setPageName).not.toHaveBeenCalled()
	})
})

describe('REST API button types', () => {
	test.each([
		['button-layered', 'button'],
		['preset-reference', 'preset'],
		['button-reference', 'reference'],
		['link-button', 'link'],
		['pageup', 'page-up'],
		['pagedown', 'page-down'],
		['pagenum', 'page-number'],
		['trigger', 'unknown'],
	] as const)('%s is %s', (type, expected) => {
		expect(getRestApiButtonType({ type })).toBe(expected)
	})

	test('a type it does not know is unknown', () => {
		expect(getRestApiButtonType({ type: 'something-new' } as any)).toBe('unknown')
	})
})
