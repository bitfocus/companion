import z from 'zod'

/**
 * How a list of actions is run:
 * - `concurrent`: every action is started at once, except that a wait delays those after it
 * - `sequential`: each action is started once the one before it has finished
 */
export const ActionExecutionModeSchema = z.enum(['concurrent', 'sequential']).meta({ id: 'ActionExecutionMode' })
export type ActionExecutionMode = z.infer<typeof ActionExecutionModeSchema>

/** The mode of a list of actions, where it has none stored */
export const actionListExecutionModeSchema = ActionExecutionModeSchema.default('concurrent')

/** How the actions in an entity's child groups are run: in a mode of their own, or the one they are run in */
export const ChildExecutionModeSchema = z.enum(['inherit', ...ActionExecutionModeSchema.options])
export type ChildExecutionMode = z.infer<typeof ChildExecutionModeSchema>

/** The name of each mode, as it is shown */
export const EXECUTION_MODE_LABELS: Record<ChildExecutionMode, string> = {
	inherit: 'Inherit',
	concurrent: 'Concurrent',
	sequential: 'Sequential',
}
