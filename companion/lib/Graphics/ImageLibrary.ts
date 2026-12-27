import crypto from 'node:crypto'
import EventEmitter from 'node:events'
import type Express from 'express'
import z from 'zod'
import { makeLabelSafe } from '@companion-app/shared/Label.js'
import {
	ImageLibraryInfoSchema,
	type ImageLibraryCollection,
	type ImageLibraryExportData,
	type ImageLibraryInfo,
	type ImageLibraryUpdate,
} from '@companion-app/shared/Model/ImageLibraryModel.js'
import type { VariableDefinition } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataDatabase } from '../Data/Database.js'
import type { DataStoreSchemaTableView } from '../Data/Tables/SchemaTableView.js'
import LogController, { type Logger } from '../Log/Controller.js'
import { MultipartUploader } from '../Resources/MultipartUploader.js'
import { UserError } from '../Resources/UserError.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import type { VariablesController } from '../Variables/Controller.js'
import type { VariableValueEntry } from '../Variables/Values.js'
import type { GraphicsController } from './Controller.js'
import { ImageLibraryCollections } from './ImageLibraryCollections.js'
import { MAX_IMPORT_FILE_SIZE } from './ImageLibraryLimits.js'
import { createImageLibraryRestApiRouter } from './ImageLibraryRestApi.js'

/** Returns the decoded byte length of a base64 string (strips padding). */
function base64ByteLength(base64: string): number {
	const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
	return Math.floor((base64.length * 3) / 4) - padding
}

const ImageLibraryDataSchema = z.object({
	originalImage: z.string().default(''), // base64 data URL (empty string if not uploaded yet)
	previewImage: z.string().default(''), // base64 data URL (empty string if not uploaded yet)
	info: ImageLibraryInfoSchema,
})

export type ImageLibraryData = z.output<typeof ImageLibraryDataSchema>

export class ImageLibrary {
	readonly #logger = LogController.createLogger('Graphics/ImageLibrary')
	readonly #dbTable: DataStoreSchemaTableView<typeof ImageLibraryDataSchema, string>
	readonly #multipartUploader: MultipartUploader<string, { imageName: string }>
	readonly #graphicsController: GraphicsController
	readonly #variablesController: VariablesController
	readonly #collections: ImageLibraryCollections

	readonly #events = new EventEmitter<{ update: [ImageLibraryUpdate[]] }>()

	constructor(db: DataDatabase, graphicsController: GraphicsController, variablesController: VariablesController) {
		this.#dbTable = db.getSchemaTableView('image_library', ImageLibraryDataSchema)
		this.#graphicsController = graphicsController
		this.#variablesController = variablesController
		this.#collections = new ImageLibraryCollections(db, (validCollectionIds) =>
			this.#cleanUnknownCollectionIds(validCollectionIds)
		)
		this.#multipartUploader = new MultipartUploader(
			'Graphics/ImageLibrary',
			MAX_IMPORT_FILE_SIZE,
			async (_name, data, userData) => {
				// Process the uploaded image data and update the existing image
				await this.#updateImageWithData(userData.imageName, data.toString('utf-8'))

				return userData.imageName
			},
			z.object({
				imageName: z.string(),
			})
		)

		this.#events.setMaxListeners(0)

		this.#cleanUnknownCollectionIds(this.#collections.collectAllCollectionIds())

		// Initialize variables for existing images
		this.#updateAllImageVariables()
	}

	#cleanUnknownCollectionIds(validCollectionIds: ReadonlySet<string>): void {
		const changes: ImageLibraryUpdate[] = []

		for (const [name, data] of Object.entries(this.#dbTable.all())) {
			if (!data.info.collectionId) continue

			if (validCollectionIds.has(data.info.collectionId)) continue

			data.info.collectionId = undefined
			this.#dbTable.set(name, data)

			changes.push({ type: 'update', itemName: name, info: data.info })
		}

		if (this.#events.listenerCount('update') > 0 && changes.length > 0) {
			this.#events.emit('update', changes)
		}
	}

	createRestApiRouter(logger: Logger): Express.Router {
		return createImageLibraryRestApiRouter(logger, this)
	}

	createTrpcRouter() {
		const self = this
		return router({
			collections: this.#collections.createTrpcRouter(),
			upload: this.#multipartUploader.createTrpcRouter(),

			watch: publicProcedure.subscription(async function* ({ signal }) {
				const changes = toIterable(self.#events, 'update', signal)

				yield [{ type: 'init', images: self.listImages() }] satisfies ImageLibraryUpdate[]

				for await (const [change] of changes) {
					yield change
				}
			}),

			create: publicProcedure
				.input(
					z.object({
						name: z.string(),
						description: z.string(),
					})
				)
				.mutation(({ input }) => {
					return this.createEmptyImage(input.name, input.description)
				}),
			delete: publicProcedure
				.input(
					z.object({
						imageName: z.string(),
					})
				)
				.mutation(({ input }) => {
					return this.deleteImage(input.imageName)
				}),

			reorder: publicProcedure
				.input(
					z.object({
						collectionId: z.string().nullable(),
						imageName: z.string(),
						dropIndex: z.number(),
					})
				)
				.mutation(({ input }) => {
					return this.setImageOrder(input.collectionId, input.imageName, input.dropIndex)
				}),

			getData: publicProcedure
				.input(
					z.object({
						imageName: z.string(),
						type: z.enum(['original', 'preview']),
					})
				)
				.query(({ input }) => {
					return this.getImageDataUrl(input.imageName, input.type)
				}),

			setDescription: publicProcedure
				.input(
					z.object({
						imageName: z.string(),
						description: z.string(),
					})
				)
				.mutation(({ input }) => {
					return this.setImageDescription(input.imageName, input.description)
				}),

			setName: publicProcedure
				.input(
					z.object({
						imageName: z.string(),
						newName: z.string(),
					})
				)
				.mutation(({ input }) => {
					return this.setImageName(input.imageName, input.newName)
				}),

			setBackgroundColor: publicProcedure
				.input(
					z.object({
						imageName: z.string(),
						backgroundColor: z.string(),
					})
				)
				.mutation(({ input }) => {
					return this.setImageBackgroundColor(input.imageName, input.backgroundColor)
				}),
		})
	}

	/**
	 * List all images in the library
	 */
	listImages(): ImageLibraryInfo[] {
		const allData = this.#dbTable.all()
		return Object.values(allData)
			.map((data) => data.info)
			.sort((a, b) => b.modifiedAt - a.modifiedAt)
	}

	/**
	 * Get image info by ID
	 */
	getImageInfo(imageName: string): ImageLibraryInfo | null {
		const data = this.#dbTable.get(imageName)
		return data?.info || null
	}

	/**
	 * Get image data as base64 data URL
	 */
	getImageDataUrl(imageName: string, type: 'original' | 'preview'): { image: string; checksum: string } | null {
		const data = this.#dbTable.get(imageName)
		if (!data) return null

		return {
			image: type === 'original' ? data.originalImage : data.previewImage,
			checksum: data.info.checksum,
		}
	}

	/**
	 * Get image data as raw bytes, decoded from the stored data URL
	 * @returns null if the image does not exist or has no data uploaded
	 */
	getImageBinary(
		imageName: string,
		type: 'original' | 'preview'
	): { mimeType: string; data: Buffer; checksum: string } | null {
		const dataUrl = this.getImageDataUrl(imageName, type)
		if (!dataUrl) return null

		const match = dataUrl.image.match(/^data:([^;,]+);base64,(.*)$/)
		if (!match) return null

		return {
			mimeType: match[1],
			data: Buffer.from(match[2], 'base64'),
			checksum: dataUrl.checksum,
		}
	}

	/**
	 * Replace the data of an existing image with raw image bytes
	 */
	async setImageData(imageName: string, mimeType: string, data: Buffer): Promise<ImageLibraryInfo> {
		const imageData = await this.#updateImageWithData(imageName, `data:${mimeType};base64,${data.toString('base64')}`)
		return imageData.info
	}

	/**
	 * Delete an image from the library
	 */
	deleteImage(imageName: string): boolean {
		const data = this.#dbTable.get(imageName)
		if (!data) return false

		this.#dbTable.delete(imageName)

		this.#logger.info(`Deleted image ${imageName} (${data.info.name})`)

		this.#events.emit('update', [{ type: 'remove', itemName: imageName }])

		// Remove variable for the deleted image
		this.#removeImageVariable(imageName)

		return true
	}

	/**
	 * Create a new empty image entry
	 */
	createEmptyImage(name: string, description: string): string {
		// Validate and sanitize the name
		const safeName = makeLabelSafe(name)
		if (!safeName) {
			throw new UserError('bad_request', 'Invalid image name')
		}

		// Check if name already exists
		if (this.#dbTable.get(safeName)) {
			throw new UserError('conflict', `Image with name "${safeName}" already exists`)
		}

		const now = Date.now()

		const info: ImageLibraryInfo = {
			name: safeName,
			description: description,
			originalSize: 0,
			previewSize: 0,
			createdAt: now,
			modifiedAt: now,
			checksum: '',
			mimeType: '',
			sortOrder: 0, // Will be updated when moved to collections
			backgroundColor: 'rgba(0, 0, 0, 0)', // transparent
		}

		const imageData: ImageLibraryData = {
			originalImage: '', // Empty until uploaded
			previewImage: '', // Empty until uploaded
			info,
		}

		this.#dbTable.set(safeName, imageData)

		// Create variable for the new image
		this.#updateImageVariable(safeName, imageData.originalImage)

		// Update variable definitions
		this.#updateImageVariableDefinitions()

		this.#logger.info(`Created empty image ${safeName} (${description})`)

		// Notify clients
		this.#events.emit('update', [{ type: 'update', itemName: safeName, info }])

		return safeName
	}

	/**
	 * Make an image name unique by appending a number if it already exists
	 */
	makeImageNameUnique(baseName: string): string {
		const safeBaseName = makeLabelSafe(baseName)
		if (!safeBaseName) {
			throw new UserError('bad_request', 'Invalid base image name')
		}

		if (!this.#dbTable.get(safeBaseName)) {
			return safeBaseName
		}

		let index = 2
		while (this.#dbTable.get(`${safeBaseName}_${index}`)) {
			index++
		}

		return `${safeBaseName}_${index}`
	}

	/**
	 * Set the name of an existing image
	 */
	setImageDescription(name: string, description: string): boolean {
		const data = this.#dbTable.get(name)
		if (!data) return false

		data.info.description = description

		this.#dbTable.set(name, data)

		// Update variable definitions since the name is used as the label
		this.#updateImageVariableDefinitions()

		this.#logger.info(`Updated image ${name} description to "${description}"`)

		// Notify clients
		this.#events.emit('update', [{ type: 'update', itemName: name, info: data.info }])

		return true
	}

	/**
	 * Set the preview background color of an existing image
	 */
	setImageBackgroundColor(name: string, backgroundColor: string): boolean {
		const data = this.#dbTable.get(name)
		if (!data) return false

		data.info.backgroundColor = backgroundColor

		this.#dbTable.set(name, data)

		this.#logger.info(`Updated image ${name} background color to "${backgroundColor}"`)

		// Notify clients
		this.#events.emit('update', [{ type: 'update', itemName: name, info: data.info }])

		return true
	}

	/**
	 * Set the name of an existing image
	 */
	setImageName(currentName: string, newName: string): string {
		const data = this.#dbTable.get(currentName)
		if (!data) {
			throw new UserError('not_found', `Image with name "${currentName}" not found`)
		}

		// Validate and sanitize the new name
		const safeNewName = makeLabelSafe(newName)
		if (!safeNewName) {
			throw new UserError('bad_request', 'Invalid image name')
		}

		// Check if new ID already exists and is different from current
		if (safeNewName !== currentName && this.#dbTable.get(safeNewName)) {
			throw new UserError('conflict', `Image with name "${safeNewName}" already exists`)
		}

		// If the name is the same, no change needed
		if (safeNewName === currentName) return safeNewName

		// Update the name in the info
		data.info.name = safeNewName

		// Move the data to the new key and delete the old one
		this.#dbTable.set(safeNewName, data)
		this.#dbTable.delete(currentName)

		// Update variables: remove old and add new
		this.#removeImageVariable(currentName)
		this.#updateImageVariable(safeNewName, data.originalImage)

		// Update variable definitions
		this.#updateImageVariableDefinitions()

		this.#logger.info(`Updated image name from "${currentName}" to "${safeNewName}"`)

		// Notify clients of the removal of the old name and addition of the new one
		this.#events.emit('update', [
			{ type: 'remove', itemName: currentName },
			{ type: 'update', itemName: safeNewName, info: data.info },
		])

		return safeNewName
	}

	/**
	 * Set the order of an image within a collection
	 */
	setImageOrder(collectionId: string | null, imageName: string, dropIndex: number): void {
		const imageData = this.#dbTable.get(imageName)
		if (!imageData) return

		if (!this.#collections.doesCollectionIdExist(collectionId)) return

		// update the collectionId of the image being moved if needed
		if (imageData.info.collectionId !== (collectionId ?? undefined)) {
			imageData.info.collectionId = collectionId ?? undefined
		}

		// find all the other images with the matching collectionId
		const sortedImages = Array.from(Object.entries(this.#dbTable.all()))
			.filter(
				([imgId, data]) =>
					imgId !== imageName && ((!data.info.collectionId && !collectionId) || data.info.collectionId === collectionId)
			)
			.sort(([, a], [, b]) => (a.info.sortOrder || 0) - (b.info.sortOrder || 0))

		if (dropIndex < 0) {
			// Push the image to the end of the array
			sortedImages.push([imageName, imageData])
		} else {
			// Insert the image at the drop index
			sortedImages.splice(dropIndex, 0, [imageName, imageData])
		}

		const changes: ImageLibraryUpdate[] = []

		// update the sort order of the images in the store, tracking which ones changed
		sortedImages.forEach(([name, data], index) => {
			if (data.info.sortOrder === index && name !== imageName) return // No change

			data.info.sortOrder = index // Update the sort order
			this.#dbTable.set(name, data)

			changes.push({ type: 'update', itemName: name, info: data.info })
		})

		if (this.#events.listenerCount('update') > 0 && changes.length > 0) {
			this.#events.emit('update', changes)
		}
	}

	/**
	 * Export collections data
	 */
	exportCollections(): ImageLibraryCollection[] {
		return this.#collections.collectionData
	}

	/**
	 * Export full image library data including base64 image content
	 */
	exportImageLibraryData(): ImageLibraryExportData[] {
		const allData = this.#dbTable.all()
		return Object.values(allData)
	}

	/**
	 * Update an existing image with uploaded data
	 */
	async #updateImageWithData(imageName: string, dataUrlString: string): Promise<ImageLibraryData> {
		const existingData = this.#dbTable.get(imageName)
		if (!existingData) {
			throw new UserError('not_found', 'Image not found')
		}

		const dataUrlMatch = dataUrlString.match(/^data:(image\/[\w+]+);base64,(.+)$/)
		if (!dataUrlMatch) {
			throw new UserError('bad_request', 'Invalid data URL format or unsupported image format')
		}

		// Get image dimensions and create preview
		const { width, height, previewDataUrl } = await this.#graphicsController.executeCreatePreview(dataUrlString)

		// Compute actual decoded byte sizes from the base64 payloads (data-URL string length
		// is ~33 % larger than the real binary size due to base64 encoding plus the MIME prefix).
		const originalByteSize = base64ByteLength(dataUrlMatch[2])
		const previewByteSize = base64ByteLength(previewDataUrl.match(/^data:[^,]+,(.*)$/)?.[1] ?? '')

		// Update the existing image info
		existingData.info.originalSize = originalByteSize
		existingData.info.previewSize = previewByteSize
		existingData.info.modifiedAt = Date.now()
		existingData.info.checksum = crypto.createHash('sha1').update(dataUrlString).digest('hex')
		existingData.info.mimeType = dataUrlMatch[1]

		// Update the image data
		existingData.originalImage = dataUrlString
		existingData.previewImage = previewDataUrl

		// Store in database
		this.#dbTable.set(imageName, existingData)

		this.#logger.info(`Updated image ${imageName} - ${width}x${height}, ${originalByteSize} bytes`)

		// Update the variable for the image
		this.#updateImageVariable(imageName, dataUrlString)

		// Notify clients
		this.#events.emit('update', [{ type: 'update', itemName: imageName, info: existingData.info }])

		return existingData
	}

	/**
	 * Update variables for all images in the library
	 */
	#updateAllImageVariables(): void {
		const variables: VariableValueEntry[] = []

		for (const [imageName, data] of Object.entries(this.#dbTable.all())) {
			variables.push({
				id: imageName,
				value: data.originalImage || '',
			})
		}

		this.#variablesController.values.setVariableValues('image', variables)
		this.#updateImageVariableDefinitions()
	}

	/**
	 * Update variable for a specific image
	 */
	#updateImageVariable(imageName: string, originalImage: string): void {
		this.#variablesController.values.setVariableValues('image', [
			{
				id: imageName,
				value: originalImage || '',
			},
		])
	}

	/**
	 * Update variable definitions for all images
	 */
	#updateImageVariableDefinitions(): void {
		const definitions: VariableDefinition[] = []

		for (const [imageName, data] of Object.entries(this.#dbTable.all())) {
			definitions.push({
				name: imageName,
				description: data.info.description || imageName,
			})
		}

		this.#variablesController.definitions.setVariableDefinitions('image', definitions)
	}

	/**
	 * Get variable definitions for all images
	 */
	getVariableDefinitions(): VariableDefinition[] {
		const definitions: VariableDefinition[] = []

		for (const [imageName, data] of Object.entries(this.#dbTable.all())) {
			definitions.push({
				name: imageName,
				description: data.info.description || imageName,
			})
		}

		return definitions
	}

	/**
	 * Remove variable for a specific image
	 */
	#removeImageVariable(imageName: string): void {
		this.#variablesController.values.setVariableValues('image', [
			{
				id: imageName,
				value: undefined,
			},
		])
		// Update definitions to remove the deleted image
		this.#updateImageVariableDefinitions()
	}

	/**
	 * Import image library data
	 */
	importImageLibrary(collections: ImageLibraryCollection[], images: ImageLibraryExportData[]): void {
		this.resetImageLibrary()

		this.#collections.replaceCollections(collections)

		const importedImages: Array<{ name: string; info: ImageLibraryInfo }> = []

		// Import new images with full image data
		for (const imageData of images) {
			// Sanitize the name and resolve any duplicates that arise within the batch
			let safeName: string
			try {
				safeName = this.makeImageNameUnique(imageData.info.name)
			} catch {
				this.#logger.warn(`Skipping image with invalid name: "${imageData.info.name}"`)
				continue
			}

			let stored: ImageLibraryData
			try {
				stored = this.#dbTable.set(safeName, {
					originalImage: imageData.originalImage,
					previewImage: imageData.previewImage,
					info: { ...imageData.info, name: safeName },
				})
			} catch (e) {
				// Skip it, rather than abandon the rest
				this.#logger.warn(`Skipping invalid image "${safeName}": ${stringifyError(e)}`)
				continue
			}

			this.#logger.info(`Imported image ${safeName} with image data`)
			importedImages.push({ name: safeName, info: stored.info })
		}

		// Update variables for imported images
		this.#updateAllImageVariables()

		// Notify clients
		if (this.#events.listenerCount('update') > 0 && importedImages.length > 0) {
			const changes: ImageLibraryUpdate[] = importedImages.map(({ name, info }) => ({
				type: 'update',
				itemName: name,
				info,
			}))
			this.#events.emit('update', changes)
		}

		this.#cleanUnknownCollectionIds(this.#collections.collectAllCollectionIds())
	}

	/**
	 * Reset the entire image library (clear all images and collections)
	 */
	resetImageLibrary(): void {
		// Get all images before clearing
		const allImages = Object.keys(this.#dbTable.all())

		if (allImages.length > 0) {
			// Clear all images from database
			const changes: ImageLibraryUpdate[] = []
			const variables: VariableValueEntry[] = []

			for (const imageName of allImages) {
				this.#dbTable.delete(imageName)
				changes.push({ type: 'remove', itemName: imageName })
				variables.push({ id: imageName, value: undefined })

				this.#logger.info(`Deleted image ${imageName}`)
			}

			this.#variablesController.values.setVariableValues('image', variables)

			// Update variable definitions once
			this.#updateImageVariableDefinitions()

			// Notify clients with batched changes
			this.#events.emit('update', changes)
		}

		// Clear all collections
		this.#collections.discardAllCollections()
	}
}
