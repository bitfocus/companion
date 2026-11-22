import z from 'zod'
import { assertNever } from '../../Util.js'
import type { ActionSetsModel, ControlEventsActionSetId } from '../ActionModel.js'
import { SomeButtonModelSchema, type NormalButtonSteps } from '../ButtonModel.js'
import {
	ExportV17FullSchema,
	ExportV17PageContentSchema,
	ExportV17PageModelSchema,
	ExportV17TriggersListSchema,
	type ExportV17ButtonStep,
	type SomeExportV17Schema,
} from './ExportV17.js'

// Version 18 of the export format. Each action set of a button step is an object of its properties and its actions,
// where v17 kept the properties of the sets in lists on the step options

export const EXPORT_V18 = 18

/** A control on a page */
const ExportV18ControlSchema = SomeButtonModelSchema

export const ExportV18PageContentSchema = ExportV17PageContentSchema.extend({
	/** The controls of the page, by row then column */
	controls: z.record(z.number(), z.record(z.number(), ExportV18ControlSchema)).default(() => ({})),
})

export const ExportV18FullSchema = ExportV17FullSchema.extend({
	version: z.literal(EXPORT_V18),
	pages: z.record(z.number(), ExportV18PageContentSchema).optional(),
})

export const ExportV18PageModelSchema = ExportV17PageModelSchema.extend({
	version: z.literal(EXPORT_V18),
	page: ExportV18PageContentSchema,
})

export const ExportV18TriggersListSchema = ExportV17TriggersListSchema.extend({
	version: z.literal(EXPORT_V18),
})

export const SomeExportV18Schema = z.discriminatedUnion('type', [
	ExportV18FullSchema,
	ExportV18PageModelSchema,
	ExportV18TriggersListSchema,
])

type SomeExportV17 = z.output<typeof SomeExportV17Schema>
type SomeExportV18 = z.output<typeof SomeExportV18Schema>
type ExportV17PageContent = z.output<typeof ExportV17PageContentSchema>
type ExportV18PageContent = z.output<typeof ExportV18PageContentSchema>
type ExportV18Control = z.output<typeof ExportV18ControlSchema>

/**
 * Move the properties of each action set from the lists on the step options into the set.
 * Also used by the db upgrade, so it tolerates a step missing any of its fields
 */
export function convertV17ButtonStep(step: ExportV17ButtonStep): NormalButtonSteps[string] {
	const { runWhileHeld = [], controlEventsDisabledSets = [], ...options } = step.options ?? {}
	const sets = step.action_sets ?? {}

	const controlEvents = (setId: ControlEventsActionSetId) => !controlEventsDisabledSets.includes(setId)

	const actionSets: ActionSetsModel = {
		down: { type: 'press', controlEvents: controlEvents('down'), actions: sets.down ?? [] },
		up: { type: 'release', controlEvents: controlEvents('up'), actions: sets.up ?? [] },
		rotate_left: sets.rotate_left ? { type: 'rotate', actions: sets.rotate_left } : undefined,
		rotate_right: sets.rotate_right ? { type: 'rotate', actions: sets.rotate_right } : undefined,
	}

	for (const [setId, actions] of Object.entries(sets)) {
		const durationMs = Number(setId)
		if (!actions || setId === '' || isNaN(durationMs)) continue

		actionSets[durationMs] = {
			type: 'duration',
			runWhileHeld: runWhileHeld.includes(durationMs),
			controlEvents: controlEvents(durationMs),
			actions,
		}
	}

	return { action_sets: actionSets, options }
}

function convertV17Page(page: ExportV17PageContent): ExportV18PageContent {
	const controls: ExportV18PageContent['controls'] = {}
	for (const [row, rowControls] of Object.entries(page.controls)) {
		const newRow: Record<number, ExportV18Control> = {}
		for (const [column, control] of Object.entries(rowControls)) {
			switch (control.type) {
				case 'button-layered':
				case 'preset-reference': {
					const steps: NormalButtonSteps = {}
					for (const [stepId, step] of Object.entries(control.steps)) steps[stepId] = convertV17ButtonStep(step)
					newRow[Number(column)] = { ...control, steps }
					break
				}
				case 'pagenum':
				case 'pageup':
				case 'pagedown':
				case 'button-reference':
				case 'link-button':
					newRow[Number(column)] = control
					break
				default:
					assertNever(control)
					break
			}
		}
		controls[Number(row)] = newRow
	}

	return { ...page, controls }
}

/** Migrate a v17 export to v18 */
export function convertExportV17ToV18(obj: SomeExportV17): SomeExportV18 {
	switch (obj.type) {
		case 'full': {
			const pages: NonNullable<z.output<typeof ExportV18FullSchema>['pages']> = {}
			for (const [pageNumber, page] of Object.entries(obj.pages ?? {})) pages[Number(pageNumber)] = convertV17Page(page)

			return { ...obj, version: EXPORT_V18, pages: obj.pages ? pages : undefined }
		}
		case 'page':
			return { ...obj, version: EXPORT_V18, page: convertV17Page(obj.page) }
		case 'trigger_list':
			return { ...obj, version: EXPORT_V18 }
		default:
			assertNever(obj)
			throw new Error('Unknown export type')
	}
}
