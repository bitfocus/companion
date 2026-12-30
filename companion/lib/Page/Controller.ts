import { EventEmitter } from 'node:events'
import type express from 'express'
import z from 'zod'
import { CreatePageControlId, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type {
	PageModel,
	PageModelChangesInit,
	PageModelChangesItem,
	PageModelChangesUpdate,
} from '@companion-app/shared/Model/PageModel.js'
import type { ControlCommonEvents } from '../Controls/ControlDependencies.js'
import type { ControlsController } from '../Controls/Controller.js'
import type { DataUserConfig } from '../Data/UserConfig.js'
import type { GraphicsController } from '../Graphics/Controller.js'
import LogController, { type Logger } from '../Log/Controller.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import { default_nav_buttons_definitions } from './Defaults.js'
import { createPagesRestApiRouter } from './PagesRestApi.js'
import type { IPageStore, PageStore } from './Store.js'

interface PageControllerEvents {
	controlIdsMoved: [controlIds: BankControlId[]]

	clientUpdate: [update: PageModelChangesUpdate]
}

/**
 * The class that manages the user pages
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 1.1.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
export class PageController extends EventEmitter<PageControllerEvents> {
	readonly #logger = LogController.createLogger('Page/Controller')

	readonly #graphicsController: GraphicsController
	readonly #controlsController: ControlsController
	readonly #userconfigController: DataUserConfig

	readonly #store: PageStore

	get store(): IPageStore {
		return this.#store
	}

	constructor(
		graphicsController: GraphicsController,
		controlsController: ControlsController,
		userconfigController: DataUserConfig,
		controlEvents: EventEmitter<ControlCommonEvents>,
		store: PageStore
	) {
		super()
		this.setMaxListeners(0)

		this.#graphicsController = graphicsController
		this.#controlsController = controlsController
		this.#userconfigController = userconfigController
		this.#store = store

		// Listen to store events to emit controller events
		this.#store.on('controlLocationChanged', (controlId) => {
			this.emit('controlIdsMoved', [controlId])
		})

		// Respond to controls being placed/removed at grid locations
		controlEvents.on('controlPlacedAt', (location, controlId) => {
			this.setControlIdAt(location, controlId)
		})
		controlEvents.on('controlRemovedFrom', (location) => {
			this.setControlIdAt(location, null)
		})

		// Check if we need to populate a default page
		if (this.#store.createdDefaultPage) {
			setImmediate(() => {
				this.createPageDefaultNavButtons(1)
			})
		}
	}

	createRestApiRouter(logger: Logger): express.Router {
		return createPagesRestApiRouter({
			logger,
			pageController: this,
			pageStore: this.#store,
			controlsController: this.#controlsController,
			userconfig: this.#userconfigController,
		})
	}

	createTrpcRouter() {
		const self = this
		const selfEmitter: EventEmitter<PageControllerEvents> = this

		return router({
			watch: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(selfEmitter, 'clientUpdate', signal)

				yield {
					type: 'init',
					order: [...self.#store.getPageIds()],
					pages: { ...self.#store.getPagesById() },
				} satisfies PageModelChangesInit

				for await (const [change] of changes) {
					yield change
				}
			}),

			setName: publicProcedure
				.input(
					z.object({
						pageNumber: z.number(),
						name: z.string(),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:setName ${input.pageNumber}: ${input.name}`)

					this.setPageName(input.pageNumber, input.name)
				}),

			remove: publicProcedure
				.input(
					z.object({
						pageNumber: z.number(),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:remove ${input.pageNumber}`)

					if (this.#store.getPageCount() === 1) return 'fail'

					// Delete the controls, and allow them to redraw
					const controlIds = this.#store.getAllControlIdsOnPage(input.pageNumber)
					for (const controlId of controlIds) {
						this.#controlsController.deleteControl(controlId)
					}

					// Delete the page
					this.deletePage(input.pageNumber)

					return 'ok'
				}),

			insert: publicProcedure
				.input(
					z.object({
						asPageNumber: z.number(),
						pageNames: z.array(z.string()),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:insert ${input.asPageNumber}`)

					const pageIds = this.insertPages(input.asPageNumber, input.pageNames)
					if (pageIds.length === 0) throw new Error(`Failed to insert pages`)

					// Add nav buttons
					for (let i = 0; i < pageIds.length; i++) {
						this.createPageDefaultNavButtons(input.asPageNumber + i)
					}

					return 'ok'
				}),

			clearPage: publicProcedure
				.input(
					z.object({
						pageNumber: z.number(),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:clearPage ${input.pageNumber}`)

					// Delete the controls, and allow them to redraw
					const controlIds = this.#store.getAllControlIdsOnPage(input.pageNumber)
					for (const controlId of controlIds) {
						this.#controlsController.deleteControl(controlId)
					}

					// Clear the references on the page
					this.resetPage(input.pageNumber)

					// Re-add the nav buttons
					this.createPageDefaultNavButtons(input.pageNumber)

					return 'ok'
				}),

			move: publicProcedure
				.input(
					z.object({
						pageId: z.string(),
						pageNumber: z.number(),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:move ${input.pageId} to ${input.pageNumber}`)

					// Bounds checks
					if (this.#store.getPageCount() === 1) return 'fail'
					if (input.pageNumber < 1 || input.pageNumber > this.#store.getPageCount()) return 'fail'

					// Find current index of the page
					const pageIds = [...this.#store.getPageIds()]
					const currentPageIndex = pageIds.indexOf(input.pageId)
					if (currentPageIndex === -1) return 'fail'

					// move the page
					this.#store._movePageInOrder(currentPageIndex, input.pageNumber - 1)

					// Update cache for controls on later pages
					const { changedPageIds } = this.#updateAndRedrawAllPagesInRange(
						Math.min(currentPageIndex + 1, input.pageNumber),
						Math.max(currentPageIndex + 1, input.pageNumber)
					)

					// save and report changes
					this.emit('clientUpdate', {
						type: 'update',
						updatedOrder: [...this.#store.getPageIds()],
						added: [],
						changes: [],
					})

					// inform other interested controllers
					this.#store.emit('pageindexchange', changedPageIds)

					return 'ok'
				}),

			recreateNav: publicProcedure
				.input(
					z.object({
						pageNumber: z.number(),
					})
				)
				.mutation(({ input }) => {
					this.#logger.silly(`trpc: pages:recreateNav ${input.pageNumber}`)

					// make magical page buttons!
					this.createPageDefaultNavButtons(input.pageNumber)

					return 'ok'
				}),
		})
	}

	/**
	 * Deletes a page
	 * Note: Controls will be orphaned if not explicitly deleted by the caller
	 * @param pageNumber - the page id
	 * @returns ControlIds referenced on the page
	 */
	deletePage(pageNumber: number): string[] {
		this.#logger.silly('Delete page ' + pageNumber)

		if (pageNumber === 1 && this.#store.getPageCount() == 1) throw new Error(`Can't delete last page`)

		// Fetch the page and ensure it exists
		const pageInfo = this.#store.getPageInfo(pageNumber)
		if (!pageInfo) return []

		const removedControls = this.#store.getAllControlIdsOnPage(pageNumber)

		// Delete the control that owns this page's local variables. It is not on the grid, so it is not
		// part of `removedControls` and must be deleted explicitly.
		this.#controlsController.deleteControl(CreatePageControlId(pageInfo.id))

		// Delete the info for the page
		this.#store._removePage(pageInfo.id)

		// Update cache for controls on later pages
		const { changedPageNumbers, changedPageIds } = this.#updateAndRedrawAllPagesInRange(pageNumber, null)

		// the list is a page shorter, ensure the 'old last' page is reported as undefined
		const missingPageNumber = this.#store.getPageIds().length + 1
		changedPageNumbers.push(missingPageNumber)
		this.#graphicsController.clearAllForPage(missingPageNumber)
		changedPageIds.add(pageInfo.id)

		this.emit('clientUpdate', {
			type: 'update',
			updatedOrder: [...this.#store.getPageIds()],
			added: [],
			changes: [],
		})

		// inform other interested controllers
		this.#store.emit('pagecount', this.#store.getPageCount())
		this.#store.emit('pageindexchange', changedPageIds)
		this.emit('controlIdsMoved', removedControls)

		return removedControls
	}

	/**
	 * Insert a new page, with the given page number
	 */
	insertPages(asPageNumber: number, pageNames: string[]): string[] {
		if (asPageNumber > this.#store.getPageCount() + 1 || asPageNumber <= 0)
			throw new Error('New page number is out of range')

		const insertedPages = this.#store._addPages(pageNames, asPageNumber)

		// Early exit if not inserting anything
		if (insertedPages.length === 0) {
			return []
		}

		// Create the control that owns each new page's local variables
		for (const page of insertedPages) {
			this.#controlsController.createPageControl(page.id, null, false)
		}

		// Update cache for controls on later pages
		const { changedPageIds } = this.#updateAndRedrawAllPagesInRange(asPageNumber, null)

		// inform clients
		this.emit('clientUpdate', {
			type: 'update',
			updatedOrder: [...this.#store.getPageIds()],
			added: insertedPages,
			changes: [],
		})

		// inform other interested controllers
		this.#store.emit('pagecount', this.#store.getPageCount())
		this.#store.emit('pageindexchange', changedPageIds)

		return insertedPages.map((p) => p.id)
	}

	/**
	 * Update page info and all renders for pages between two pages (inclusive)
	 * @param firstPageNumber
	 * @param lastPageNumber If null, run to the end
	 */
	#updateAndRedrawAllPagesInRange(
		firstPageNumber: number,
		lastPageNumber: number | null
	): { changedPageNumbers: number[]; changedPageIds: Set<string> } {
		// Rebuild location cache
		this.#store._rebuildLocationCache()

		const changedPageNumbers: number[] = []
		const changedPageIds = new Set<string>()

		const pageCount = this.#store.getPageCount()
		if (lastPageNumber) {
			lastPageNumber = Math.min(lastPageNumber, pageCount)
		} else {
			lastPageNumber = pageCount
		}

		for (let pageNumber = firstPageNumber; pageNumber <= lastPageNumber; pageNumber++) {
			const pageInfo = this.#store.getPageInfo(pageNumber)
			if (!pageInfo) continue

			this.#invalidateAllControlsOnPageNumber(pageNumber, pageInfo)

			changedPageNumbers.push(pageNumber)
			changedPageIds.add(pageInfo.id)
		}

		return { changedPageNumbers, changedPageIds }
	}

	/**
	 * Set the controlId at a specific location
	 */
	setControlIdAt(location: ControlLocation, controlId: BankControlId | null): boolean {
		const page = this.#store.getPageInfo(location.pageNumber)
		if (!page) return false

		const oldControlId = this.#store.getControlIdAt(location)
		const success = this.#store.setControlIdAt(location, controlId)

		if (success) {
			this.emit('clientUpdate', {
				type: 'update',
				updatedOrder: null,
				added: [],
				changes: [
					{
						id: page.id,
						name: null,
						controls: [
							{
								row: location.row,
								column: location.column,
								controlId,
							},
						],
					},
				],
			})

			const changedControlIds = [oldControlId, controlId].filter((id): id is BankControlId => !!id)
			this.emit('controlIdsMoved', changedControlIds)
		}

		return success
	}

	/**
	 * Reset a page to defaults and empty
	 * Note: Controls will be orphaned if not explicitly deleted by the caller
	 * @param pageNumber - the page id
	 * @returns ControlIds referenced on the page
	 */
	resetPage(pageNumber: number): BankControlId[] {
		this.#logger.silly('Reset page ' + pageNumber)

		// Fetch the page and ensure it exists
		const pageInfo = this.#store.getPageInfo(pageNumber)
		if (!pageInfo) return []

		const removedControls = this.#store.getAllControlIdsOnPage(pageNumber)

		// Wiping the page also clears its local variables (the page control is kept, just emptied)
		this.#controlsController.clearPageVariables(pageInfo.id)

		const controlChanges: PageModelChangesItem['controls'] = []

		// Report each populated location as cleared
		for (const [row, rowObj] of Object.entries(pageInfo.controls)) {
			if (!rowObj) continue
			for (const col of Object.keys(rowObj)) {
				controlChanges.push({
					row: Number(row),
					column: Number(col),
					controlId: null,
				})
			}
		}

		// Reset the page controls using the store
		this.#store._resetPageControls(pageNumber)

		// Reset page name using the store
		this.#store._setPageName(pageNumber, 'PAGE')

		this.emit('clientUpdate', {
			type: 'update',
			updatedOrder: null,
			added: [],
			changes: [
				{
					id: pageInfo.id,
					name: 'PAGE',
					controls: controlChanges,
				},
			],
		})

		this.emit('controlIdsMoved', removedControls)

		return removedControls
	}

	/**
	 * Ensure every page has its `page:<pageId>` control (the control that owns the page's local
	 * variables). Called once at startup so that configs created before page variables existed get
	 * their controls created and persisted on first boot. Idempotent - existing controls are left as-is.
	 */
	ensurePageControlsExist(): void {
		for (const pageId of this.#store.getPageIds()) {
			this.#controlsController.createPageControl(pageId, null, false)
		}
	}

	/**
	 * Recreate the default nav buttons on a page
	 */
	createPageDefaultNavButtons(pageNumber: number): void {
		for (const { type, location } of default_nav_buttons_definitions) {
			const fullLocation = {
				...location,
				pageNumber,
			}
			const oldControlId = this.#store.getControlIdAt(fullLocation)
			if (oldControlId) this.#controlsController.deleteControl(oldControlId)

			this.#controlsController.createButtonControl(fullLocation, type)
		}
	}

	/**
	 * Finds all controls that are outside of the valid grid bounds
	 */
	findAllOutOfBoundsControls(): BankControlId[] {
		const foundControlIds: BankControlId[] = []

		const { minColumn, maxColumn, minRow, maxRow } = this.#userconfigController.getKey('gridSize')
		const pagesById = this.#store.getPagesById()

		for (const page of Object.values(pagesById)) {
			for (const row of Object.keys(page.controls)) {
				const rowObj = page.controls[Number(row)]
				if (!rowObj) continue

				if (Number(row) < minRow || Number(row) > maxRow) {
					// Row is out of bounds, delete it all
					foundControlIds.push(...Object.values(rowObj))
				} else {
					for (const column of Object.keys(rowObj)) {
						if (Number(column) < minColumn || Number(column) > maxColumn) {
							// Column is out of bounds
							foundControlIds.push(rowObj[Number(column)])
						}
					}
				}
			}
		}

		return foundControlIds
	}

	/**
	 * Set/update a page
	 * @param pageNumber - the page id
	 * @param name - the page object containing the name
	 */
	setPageName(pageNumber: number, name: string): void {
		const pageInfo = this.#store.getPageInfo(pageNumber)
		if (!pageInfo) {
			throw new Error('Page must be created before it can be imported to')
		}

		this.#store._setPageName(pageNumber, name)

		this.#logger.silly('Set page ' + pageNumber + ' to ', name)

		this.emit('clientUpdate', {
			type: 'update',
			updatedOrder: null,
			added: [],
			changes: [
				{
					id: pageInfo.id,
					name: name,
					controls: [],
				},
			],
		})
	}

	/**
	 * Redraw allcontrols on the specified page
	 */
	#invalidateAllControlsOnPageNumber(pageNumber: number, pageInfo: PageModel): void {
		if (!pageInfo?.controls) return
		this.#graphicsController.clearAllForPage(pageNumber)

		for (const [row, rowObj] of Object.entries(pageInfo.controls)) {
			for (const [column, controlId] of Object.entries(rowObj)) {
				const control = this.#controlsController.getControl(controlId)
				if (control) {
					// The page number changed, so the control's location-dependent state (this:page and
					// related variables/feedbacks) must be recomputed, not just redrawn from cache.
					control.triggerLocationHasChanged()

					this.#graphicsController.invalidateButton({
						pageNumber: pageNumber,
						column: Number(column),
						row: Number(row),
					})
				}
			}
		}
	}
}
