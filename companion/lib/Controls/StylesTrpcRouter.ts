import z from 'zod'
import { ExpressionOrJsonValueSchema } from '@companion-app/shared/Model/Options.js'
import { ButtonGraphicsElementUsage } from '@companion-app/shared/Model/StyleModel.js'
import { publicProcedure, router } from '../UI/TRPC.js'
import type { ElementTreeEditor } from './ControlTypes/Button/ElementTreeEditor.js'
import type { SomeControl } from './IControlFragments.js'

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createStylesTrpcRouter(controlsMap: Map<string, SomeControl>) {
	/** The editor of the elements of a control, or null if there is no such control */
	const getElementTree = (controlId: string): ElementTreeEditor | null => {
		const control = controlsMap.get(controlId)
		if (!control) return null

		if (!control.supportsLayeredStyle) throw new Error(`Control "${controlId}" does not support layer styles`)
		if (!control.elementTree) throw new Error(`The elements of control "${controlId}" can't be edited`)

		return control.elementTree
	}

	return router({
		addElement: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					type: z.string(),
					// Insert the new element immediately above this one in the layer list; null appends to the top
					afterElementId: z.string().nullable(),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.addElement(input.type, input.afterElementId) ?? false
			}),

		duplicateElement: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.duplicateElement(input.elementId) ?? false
			}),

		removeElement: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.removeElement(input.elementId) ?? false
			}),

		moveElement: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					parentElementId: z.string().nullable(),
					newIndex: z.number(),
				})
			)
			.mutation(async ({ input }) => {
				return (
					getElementTree(input.controlId)?.moveElement(input.elementId, input.parentElementId, input.newIndex) ?? false
				)
			}),

		setElementName: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					name: z.string(),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.setElementName(input.elementId, input.name) ?? false
			}),

		setElementUsage: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					usage: z.enum(ButtonGraphicsElementUsage),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.setElementUsage(input.elementId, input.usage) ?? false
			}),

		setElementPropertyPinned: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					property: z.string(),
					pinned: z.boolean(),
				})
			)
			.mutation(async ({ input }) => {
				return (
					getElementTree(input.controlId)?.setElementPropertyPinned(input.elementId, input.property, input.pinned) ??
					false
				)
			}),

		updateOption: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					key: z.string(),
					value: ExpressionOrJsonValueSchema,
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.updateOption(input.elementId, input.key, input.value) ?? false
			}),

		updateOptions: publicProcedure
			.input(
				z.object({
					controlId: z.string(),
					elementId: z.string(),
					values: z.record(z.string(), ExpressionOrJsonValueSchema),
				})
			)
			.mutation(async ({ input }) => {
				return getElementTree(input.controlId)?.updateOptions(input.elementId, input.values) ?? false
			}),
	})
}
