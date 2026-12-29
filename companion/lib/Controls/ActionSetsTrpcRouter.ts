import z from 'zod'
import { zodSomeControlId, type SomeControlId } from '@companion-app/shared/ControlId.js'
import { ActionExecutionModeSchema } from '@companion-app/shared/Model/ActionExecutionMode.js'
import { ControlEventsActionSetIdSchema } from '@companion-app/shared/Model/ActionModel.js'
import { zodActionSetId } from '@companion-app/shared/Model/EntityModel.js'
import { publicProcedure, router } from '../UI/TRPC.js'
import type { ControlActionSetAndStepsEditor } from './Entities/ControlActionSetAndStepsManager.js'
import type { SomeControl } from './IControlFragments.js'

/**
 * Resolve a control to its editable step/action-set surface, or throw. Narrows the step union on its
 * `isEditable` discriminant - read-only controls (e.g. a preset reference) keep the runtime-only surface and
 * lack the mutators, so this is where the structural step/action-set edits are gated.
 */
function getEditableActionSets(control: SomeControl): ControlActionSetAndStepsEditor {
	if (control.supportsActionSets && control.actionSets.isEditable) return control.actionSets
	throw new Error(`Control "${control.controlId}" does not support this operation`)
}

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function createActionSetsTrpcRouter(controlsMap: Map<SomeControlId, SomeControl>) {
	return router({
		add: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetAdd(input.stepId)
			}),

		remove: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
					setId: z.number(),
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetRemove(input.stepId, input.setId)
			}),

		rename: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
					oldSetId: z.number(),
					newSetId: z.number(),
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetRename(input.stepId, input.oldSetId, input.newSetId)
			}),

		setRunWhileHeld: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
					setId: z.number(),
					runWhileHeld: z.boolean(),
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetRunWhileHeld(input.stepId, input.setId, input.runWhileHeld)
			}),

		setExecutionMode: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
					setId: zodActionSetId,
					executionMode: ActionExecutionModeSchema,
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetExecutionMode(input.stepId, input.setId, input.executionMode)
			}),

		setControlEvents: publicProcedure
			.input(
				z.object({
					controlId: zodSomeControlId,
					stepId: z.string(),
					setId: ControlEventsActionSetIdSchema,
					enabled: z.boolean(),
				})
			)
			.mutation(async ({ input }) => {
				const control = controlsMap.get(input.controlId)
				if (!control) return false

				return getEditableActionSets(control).actionSetControlEvents(input.stepId, input.setId, input.enabled)
			}),
	})
}
