import z from 'zod'
import { assertNever } from '../Util.js'
import { actionListExecutionModeSchema } from './ActionExecutionMode.js'
import { SomeEntityModelSchema } from './EntityModel.js'

/**
 * The action sets that can send control events: press, release, and the hold durations
 */
export const ControlEventsActionSetIdSchema = z.union([z.literal('down'), z.literal('up'), z.number().finite()])
export type ControlEventsActionSetId = z.infer<typeof ControlEventsActionSetIdSchema>

export function isControlEventsActionSetId(setId: ActionSetId): setId is ControlEventsActionSetId {
	return ControlEventsActionSetIdSchema.safeParse(setId).success
}

export const ActionStepOptionsSchema = z.object({
	name: z.string().optional(),
})

export type ActionStepOptions = z.output<typeof ActionStepOptionsSchema>

export type ActionSetId = 'down' | 'up' | 'rotate_left' | 'rotate_right' | number

const actionSetEntitiesSchema = z.array(SomeEntityModelSchema).default(() => [])
/** Whether a press on a surface which runs the set sends it a control event */
const actionSetControlEventsSchema = z.boolean().default(true)

/** The actions run when the button is pressed */
export const PressActionSetModelSchema = z.object({
	type: z.literal('press'),
	executionMode: actionListExecutionModeSchema,
	controlEvents: actionSetControlEventsSchema,
	actions: actionSetEntitiesSchema,
})
export type PressActionSetModel = z.output<typeof PressActionSetModelSchema>

/** The actions run when the button is released, before any hold duration was reached */
export const ReleaseActionSetModelSchema = z.object({
	type: z.literal('release'),
	executionMode: actionListExecutionModeSchema,
	controlEvents: actionSetControlEventsSchema,
	actions: actionSetEntitiesSchema,
})
export type ReleaseActionSetModel = z.output<typeof ReleaseActionSetModelSchema>

/** The actions run when the button has been held for a duration, keyed by its milliseconds */
export const DurationActionSetModelSchema = z.object({
	type: z.literal('duration'),
	executionMode: actionListExecutionModeSchema,
	/** Run once the duration is reached while still held, rather than on release */
	runWhileHeld: z.boolean().default(false),
	controlEvents: actionSetControlEventsSchema,
	actions: actionSetEntitiesSchema,
})
export type DurationActionSetModel = z.output<typeof DurationActionSetModelSchema>

/** The actions run when the encoder is rotated in one direction */
export const RotateActionSetModelSchema = z
	.object({
		type: z.literal('rotate'),
		executionMode: actionListExecutionModeSchema,
		actions: actionSetEntitiesSchema,
	})
	.meta({ id: 'RotateActionSet' })
export type RotateActionSetModel = z.output<typeof RotateActionSetModelSchema>

export type SomeActionSetModel =
	PressActionSetModel | ReleaseActionSetModel | DurationActionSetModel | RotateActionSetModel

/** The properties of an action set, without its actions */
export type SomeActionSetProperties = SomeActionSetModel extends infer T
	? T extends SomeActionSetModel
		? Omit<T, 'actions'>
		: never
	: never

// A type, not an interface, so that it can be read as a record of its sets
export type ActionSetsModel = {
	down: PressActionSetModel
	up: ReleaseActionSetModel
	rotate_left: RotateActionSetModel | undefined
	rotate_right: RotateActionSetModel | undefined
	[durationMs: number]: DurationActionSetModel | undefined
}

/**
 * The press and release sets, those of rotation if it is enabled, and one for each hold duration, keyed by its
 * milliseconds. The keys mix names and numbers, so the type is written by hand
 */
export const ActionSetsModelSchema: z.ZodType<ActionSetsModel> = z
	.object({
		down: PressActionSetModelSchema.default(() => PressActionSetModelSchema.parse({ type: 'press' })),
		up: ReleaseActionSetModelSchema.default(() => ReleaseActionSetModelSchema.parse({ type: 'release' })),
		// Stored without them when rotation is disabled; the transform makes the keys present, as the type requires
		rotate_left: RotateActionSetModelSchema.optional().transform((set) => set),
		rotate_right: RotateActionSetModelSchema.optional().transform((set) => set),
	})
	.catchall(DurationActionSetModelSchema.optional())

/** The type of action set which belongs at an id */
export function getActionSetTypeForId(setId: ActionSetId): SomeActionSetModel['type'] {
	if (typeof setId === 'number') return 'duration'

	switch (setId) {
		case 'down':
			return 'press'
		case 'up':
			return 'release'
		case 'rotate_left':
		case 'rotate_right':
			return 'rotate'
		default:
			assertNever(setId)
			throw new Error(`Unknown action set: ${String(setId)}`)
	}
}

/** A new empty action set, of the type which belongs at an id */
export function createEmptyActionSet(setId: ActionSetId): SomeActionSetModel {
	const type = getActionSetTypeForId(setId)
	switch (type) {
		case 'press':
			return PressActionSetModelSchema.parse({ type })
		case 'release':
			return ReleaseActionSetModelSchema.parse({ type })
		case 'duration':
			return DurationActionSetModelSchema.parse({ type })
		case 'rotate':
			return RotateActionSetModelSchema.parse({ type })
		default:
			assertNever(type)
			throw new Error(`Unknown action set type: ${String(type)}`)
	}
}

/** The empty sets of a new step */
export function createEmptyActionSets(): ActionSetsModel {
	return {
		down: PressActionSetModelSchema.parse({ type: 'press' }),
		up: ReleaseActionSetModelSchema.parse({ type: 'release' }),
		rotate_left: undefined,
		rotate_right: undefined,
	}
}

/**
 * Put a set at an id, if it is the type which belongs there
 * @returns Whether the set was put
 */
export function setActionSet(sets: ActionSetsModel, setId: ActionSetId, set: SomeActionSetModel): boolean {
	if (typeof setId === 'number') {
		if (set.type !== 'duration') return false
		sets[setId] = set
		return true
	}

	switch (setId) {
		case 'down':
			if (set.type !== 'press') return false
			sets.down = set
			return true
		case 'up':
			if (set.type !== 'release') return false
			sets.up = set
			return true
		case 'rotate_left':
		case 'rotate_right':
			if (set.type !== 'rotate') return false
			sets[setId] = set
			return true
		default:
			assertNever(setId)
			return false
	}
}

/**
 * The sets of a step which are there, with their ids, in the order the web UI shows them: press, release, the
 * rotation sets when rotation is enabled, then the held sets from the shortest duration
 */
export function getActionSetsInOrder(sets: ActionSetsModel): [ActionSetId, SomeActionSetModel][] {
	const result: [ActionSetId, SomeActionSetModel][] = [
		['down', sets.down],
		['up', sets.up],
	]
	if (sets.rotate_left) result.push(['rotate_left', sets.rotate_left])
	if (sets.rotate_right) result.push(['rotate_right', sets.rotate_right])

	const durations = Object.keys(sets)
		.map(Number)
		.filter((duration) => Number.isFinite(duration))
		.sort((a, b) => a - b)
	for (const duration of durations) {
		const set = sets[duration]
		if (set) result.push([duration, set])
	}

	return result
}
