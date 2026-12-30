import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi'
import Express from 'express'
import z from 'zod'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { ControlsController } from '../Controls/Controller.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { Logger } from '../Log/Controller.js'
import { RestApiError } from '../Service/RestApi/errors.js'
import {
	collectionResponse,
	createSuccessSchema,
	errorResponses,
	PaginationMetaSchema,
	successResponse,
} from '../Service/RestApi/schemas/common.js'
import {
	createRestEndpointSpecFactory,
	mountRestEndpoint,
	registerRestEndpoint,
	type RestEndpointSpec,
} from '../Service/RestApi/typedRoute.js'
import type { PageController } from './Controller.js'
import type { IPageStore } from './Store.js'

export const PAGES_API_BASE_PATH = '/pages/v1'
const PAGES_API_TAGS = ['Pages']

const PageExample = { id: 'ggmHXCUQ0RRXUwEr8HHtQ', number: 1, name: 'Main' }
const GridExample = { minRow: 0, maxRow: 3, minColumn: 0, maxColumn: 7 }

export const PageResponseSchema = z
	.object({
		id: z.string().describe('Unique page id. It does not change when pages are reordered.').meta({
			example: PageExample.id,
		}),
		number: z.number().describe('Position of the page in the page list.').meta({ example: PageExample.number }),
		name: z.string().describe('Display name of the page.').meta({ example: PageExample.name }),
	})
	.meta({ id: 'Page' })

type PageResponse = z.infer<typeof PageResponseSchema>

export const PageGridSchema = z
	.object({
		minRow: z.number().describe('First row of the grid.').meta({ example: GridExample.minRow }),
		maxRow: z.number().describe('Last row of the grid.').meta({ example: GridExample.maxRow }),
		minColumn: z.number().describe('First column of the grid.').meta({ example: GridExample.minColumn }),
		maxColumn: z.number().describe('Last column of the grid.').meta({ example: GridExample.maxColumn }),
	})
	.describe('Bounds of the button grid. It is the same for every page.')
	.meta({ id: 'PageGrid', example: GridExample })

const PageControlExample = { row: 0, column: 1, controlId: 'bank:4kZ3cS6pXyIb2xUuDqQvH', type: 'button-layered' }

export const PageControlResponseSchema = z
	.object({
		row: z.number().describe('Row of the button.').meta({ example: PageControlExample.row }),
		column: z.number().describe('Column of the button.').meta({ example: PageControlExample.column }),
		controlId: z
			.string()
			.describe('Unique control id of the button. It stays the same when the button is moved.')
			.meta({ example: PageControlExample.controlId }),
		type: z
			.string()
			.describe('Button type, such as "button-layered", "pageup", "pagedown" or "pagenum".')
			.meta({ example: PageControlExample.type }),
	})
	.meta({ id: 'PageControl' })

type PageControlResponse = z.infer<typeof PageControlResponseSchema>

export const PageDetailResponseSchema = PageResponseSchema.extend({
	grid: PageGridSchema,
	controls: z.array(PageControlResponseSchema).describe('Buttons on the page, by row then column.'),
}).meta({
	id: 'PageDetail',
	example: {
		...PageExample,
		grid: GridExample,
		controls: [PageControlExample],
	},
})

type PageDetailResponse = z.infer<typeof PageDetailResponseSchema>

const PageListResponseSchema = z
	.object({
		data: z.array(PageResponseSchema),
		meta: PaginationMetaSchema.extend({ grid: PageGridSchema }),
	})
	.meta({
		example: { data: [PageExample], meta: { total: 1, limit: 1, offset: 0, grid: GridExample } },
	})

const PagePatchBodySchema = z
	.object({
		name: z.string().optional().describe('New display name of the page.').meta({ example: 'Main' }),
	})
	.strict()

const pageIdParam = z.object({
	pageId: z.string().describe('Unique page id, as returned by the list pages endpoint.').meta({
		example: PageExample.id,
	}),
})

const locationParams = pageIdParam.extend({
	row: z.coerce.number().int().describe('Row of the button.').meta({ example: 0 }),
	column: z.coerce.number().int().describe('Column of the button.').meta({ example: 1 }),
})

export type PagesRestContext = {
	logger: Logger
	pageController: Pick<PageController, 'setPageName'>
	pageStore: IPageStore
	controlsController: Pick<ControlsController, 'getControl'>
	userconfig: Pick<DataUserConfig, 'getKey'>
}

const definePagesEndpointSpec = createRestEndpointSpecFactory<PagesRestContext>()

function getPageNumber(pageStore: IPageStore, pageId: string): number {
	const pageNumber = pageStore.getPageNumber(pageId)
	if (pageNumber === null) throw RestApiError.notFound('Page not found')
	return pageNumber
}

function getPageDetail(
	{ pageStore, controlsController, userconfig }: PagesRestContext,
	pageId: string
): PageDetailResponse {
	const pageNumber = getPageNumber(pageStore, pageId)
	const page = pageStore.getPageInfo(pageNumber)
	if (!page) throw RestApiError.notFound('Page not found')

	const pageControls: PageControlResponse[] = []
	for (const [row, rowControls] of Object.entries(page.controls)) {
		for (const [column, controlId] of Object.entries(rowControls)) {
			const control = controlId ? controlsController.getControl(controlId) : undefined
			if (!control) continue
			pageControls.push({ row: Number(row), column: Number(column), controlId, type: control.type })
		}
	}
	pageControls.sort((a, b) => a.row - b.row || a.column - b.column)

	return PageDetailResponseSchema.parse({
		id: pageId,
		number: pageNumber,
		name: page.name,
		grid: userconfig.getKey('gridSize'),
		controls: pageControls,
	} satisfies PageDetailResponse)
}

/** The button at a location, if there is one */
function getPageControl(
	{ pageStore, controlsController }: PagesRestContext,
	location: ControlLocation
): PageControlResponse | null {
	const controlId = pageStore.getControlIdAt(location)
	const control = controlId ? controlsController.getControl(controlId) : undefined
	if (!controlId || !control) return null

	return PageControlResponseSchema.parse({
		row: location.row,
		column: location.column,
		controlId,
		type: control.type,
	} satisfies PageControlResponse)
}

const pageEndpointSpecs: RestEndpointSpec<PagesRestContext>[] = [
	definePagesEndpointSpec(
		{
			method: 'get',
			path: '/',
			scopes: ['read'],
			tags: PAGES_API_TAGS,
			summary: 'List pages',
			description: 'Returns all pages in page order, and the bounds of the button grid.',
			response: {
				status: 200,
				description: 'List of pages',
				schema: PageListResponseSchema,
			},
			errorResponses,
		},
		({ pageStore, userconfig }) => {
			return () => {
				const pages = pageStore.getPageIds().map((id, index): PageResponse => ({
					id,
					number: index + 1,
					name: pageStore.getPageName(index + 1) ?? '',
				}))
				const list = collectionResponse(pages, { total: pages.length, limit: pages.length, offset: 0 })
				return { body: { ...list, meta: { ...list.meta, grid: userconfig.getKey('gridSize') } } }
			}
		}
	),

	definePagesEndpointSpec(
		{
			method: 'get',
			path: '/:pageId',
			scopes: ['read'],
			tags: PAGES_API_TAGS,
			summary: 'Get a page',
			description: 'Returns a page with the buttons placed on it.',
			request: { params: pageIdParam },
			response: {
				status: 200,
				description: 'Page details',
				schema: createSuccessSchema(PageDetailResponseSchema),
			},
			errorResponses,
		},
		(context) => {
			return ({ params }) => ({ body: successResponse(getPageDetail(context, params.pageId)) })
		}
	),

	definePagesEndpointSpec(
		{
			method: 'patch',
			path: '/:pageId',
			scopes: ['write'],
			tags: PAGES_API_TAGS,
			summary: 'Update a page',
			description: 'Update a page. Currently only the name can be changed.',
			request: { params: pageIdParam, body: PagePatchBodySchema },
			response: {
				status: 200,
				description: 'Updated page',
				schema: createSuccessSchema(PageDetailResponseSchema),
			},
			examples: { body: { name: 'Main' } },
			errorResponses,
		},
		(context) => {
			return ({ params, body }) => {
				const pageNumber = getPageNumber(context.pageStore, params.pageId)

				if (body.name !== undefined) {
					context.pageController.setPageName(pageNumber, body.name)
					context.logger.info(`Renamed page ${pageNumber} (${params.pageId}) to "${body.name}"`)
				}

				return { body: successResponse(getPageDetail(context, params.pageId)) }
			}
		}
	),

	definePagesEndpointSpec(
		{
			method: 'get',
			path: '/:pageId/controls/:row/:column',
			scopes: ['read'],
			tags: PAGES_API_TAGS,
			summary: 'Get the button at a location',
			description: 'Returns the button placed at a location of a page.',
			request: { params: locationParams },
			response: {
				status: 200,
				description: 'Button at the location',
				schema: createSuccessSchema(PageControlResponseSchema),
			},
			examples: { response: successResponse(PageControlExample) },
			errorResponses,
		},
		(context) => {
			return ({ params }) => {
				const location: ControlLocation = {
					pageNumber: getPageNumber(context.pageStore, params.pageId),
					row: params.row,
					column: params.column,
				}
				const control = getPageControl(context, location)
				if (!control) throw RestApiError.notFound('No button at location')

				return { body: successResponse(control) }
			}
		}
	),
]

/**
 * Create the router for /api/v2/pages/v1
 */
export function createPagesRestApiRouter(context: PagesRestContext): Express.Router {
	const router = Express.Router()
	const pagesRouter = Express.Router()
	const pagesContext = { ...context, logger: context.logger.child({ source: 'pages/v1' }) }

	for (const endpointSpec of pageEndpointSpecs) {
		mountRestEndpoint(pagesRouter, endpointSpec.createEndpoint(pagesContext))
	}

	router.use(PAGES_API_BASE_PATH, pagesRouter)
	return router
}

/**
 * Register all /pages paths in the OpenAPI registry.
 */
export function registerPagePaths(registry: OpenAPIRegistry): void {
	for (const endpointSpec of pageEndpointSpecs) {
		registerRestEndpoint(registry, PAGES_API_BASE_PATH, endpointSpec.contract)
	}
}
