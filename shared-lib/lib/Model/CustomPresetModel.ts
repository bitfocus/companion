import z from 'zod'
import { isCustomConnectionId } from '../ConnectionId.js'
import { CreateCustomPresetControlId, type CustomPresetControlId, type SomeControlId } from '../ControlId.js'
import type { ObjectPatch } from '../Diff.js'
import { LayeredButtonModelSchema, LayeredButtonOptionsSchema, type LayeredButtonOptions } from './ButtonModel.js'
import type { CollectionBase } from './Collections.js'
import { AuthorableInputFieldSchema } from './Options.js'

export type CustomPresetCollection = CollectionBase<null>

/**
 * The options of a custom preset: those of the button it places, and how the preset itself is listed. The listing
 * options are not part of the button, so are left out of what is placed
 */
export const CustomPresetOptionsSchema = LayeredButtonOptionsSchema.extend({
	name: z.string().default('New custom preset'),
	description: z.string().default(''),
	sortOrder: z.number().default(0),
	collectionId: z.string().optional(),
})

export type CustomPresetOptions = z.output<typeof CustomPresetOptionsSchema>

/**
 * A user defined preset: a button, built like any other, which is offered in the presets list to be placed as a copy or
 * as a linked preset which follows changes to it
 */
export const CustomPresetModelSchema = LayeredButtonModelSchema.extend({
	type: z.literal('custom-preset'),
	options: CustomPresetOptionsSchema.default(() => CustomPresetOptionsSchema.parse({})),

	/**
	 * The inputs of the preset, available to it as `$(options:<id>)`. Each button placed from it has a local variable
	 * for each, which a linked button can set
	 */
	inputs: z.array(AuthorableInputFieldSchema).default(() => []),
})

export type CustomPresetModel = z.output<typeof CustomPresetModelSchema>

/**
 * The options of the button a custom preset places, without those which only describe how the preset is listed
 */
export function getCustomPresetButtonOptions(options: CustomPresetOptions): LayeredButtonOptions {
	const {
		name: _name,
		description: _description,
		sortOrder: _sortOrder,
		collectionId: _collectionId,
		...rest
	} = options
	return rest
}

/**
 * The custom preset a linked button was placed from, if it was placed from one rather than from the presets of a
 * connection
 */
export function getCustomPresetOfReference(presetRef: {
	readonly connectionId: string
	readonly presetId: string
}): CustomPresetControlId | null {
	if (!isCustomConnectionId(presetRef.connectionId)) return null

	return CreateCustomPresetControlId(presetRef.presetId)
}

export interface ClientCustomPresetData {
	type: 'custom-preset'
	name: string
	description: string
	sortOrder: number
	collectionId?: string
}

/** A button which is linked to a custom preset */
export interface CustomPresetUse {
	readonly controlId: SomeControlId
}

export type CustomPresetsUpdate =
	CustomPresetsUpdateInitOp | CustomPresetsUpdateAddOp | CustomPresetsUpdateRemoveOp | CustomPresetsUpdateUpdateOp

export interface CustomPresetsUpdateInitOp {
	type: 'init'
	customPresets: Record<CustomPresetControlId, ClientCustomPresetData>
}
export interface CustomPresetsUpdateRemoveOp {
	type: 'remove'
	controlId: CustomPresetControlId
}
export interface CustomPresetsUpdateUpdateOp {
	type: 'update'
	controlId: CustomPresetControlId

	patch: ObjectPatch<ClientCustomPresetData>
}
export interface CustomPresetsUpdateAddOp {
	type: 'add'
	controlId: CustomPresetControlId

	info: ClientCustomPresetData
}
