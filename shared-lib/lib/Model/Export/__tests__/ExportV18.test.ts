import { describe, expect, test } from 'vitest'
import { EXPORT_V18 } from '../ExportV18.js'
import { SomeExportSchema } from '../Latest.js'

const action = { type: 'action', id: 'a1', definitionId: 'send', connectionId: 'conn1', options: {} }

/** A button of a v17 export, with the properties of its sets in the step options */
const buttonV17 = {
	type: 'button-layered',
	steps: {
		'0': {
			action_sets: { down: [action], up: [], rotate_left: [action], 500: [action], 1000: [] },
			options: { name: 'Intro', runWhileHeld: [500], controlEventsDisabledSets: ['down', 1000] },
		},
	},
}

const stepV18 = {
	action_sets: {
		down: { type: 'press', controlEvents: false, actions: [action] },
		up: { type: 'release', controlEvents: true, actions: [] },
		rotate_left: { type: 'rotate', actions: [action] },
		rotate_right: undefined,
		500: { type: 'duration', runWhileHeld: true, controlEvents: true, actions: [action] },
		1000: { type: 'duration', runWhileHeld: false, controlEvents: false, actions: [] },
	},
	options: { name: 'Intro' },
}

describe('export v17 to v18', () => {
	test('moves the properties of the sets of a page button into the sets', () => {
		const result = SomeExportSchema.parse({ type: 'page', version: 17, page: { controls: { 0: { 1: buttonV17 } } } })

		expect(result.version).toBe(EXPORT_V18)
		expect(result.type === 'page' && result.page.controls[0][1]).toMatchObject({ steps: { '0': stepV18 } })
	})

	test('converts the cached steps of a preset reference, and leaves the other controls alone', () => {
		const presetRef = { connectionId: 'conn1', moduleId: 'mod', presetId: 'p1' }
		const result = SomeExportSchema.parse({
			type: 'full',
			version: 17,
			pages: {
				1: {
					controls: {
						0: { 0: { ...buttonV17, type: 'preset-reference', presetRef }, 1: { type: 'pageup' } },
					},
				},
			},
		})

		expect(result.type === 'full' && result.pages?.[1].controls[0]).toMatchObject({
			0: { type: 'preset-reference', presetRef, steps: { '0': stepV18 } },
			1: { type: 'pageup' },
		})
	})

	test('gives a button without steps an empty step of the new shape', () => {
		const result = SomeExportSchema.parse({
			type: 'page',
			version: 17,
			page: { controls: { 0: { 0: { type: 'button-layered' } } } },
		})

		expect(result.type === 'page' && result.page.controls[0][0]).toMatchObject({
			steps: {
				'0': {
					action_sets: {
						down: { type: 'press', controlEvents: true, actions: [] },
						up: { type: 'release', controlEvents: true, actions: [] },
					},
					options: {},
				},
			},
		})
	})

	test('a full export without pages, or a trigger list, is only stamped', () => {
		expect(SomeExportSchema.parse({ type: 'full', version: 17 })).toEqual({ type: 'full', version: EXPORT_V18 })
		expect(SomeExportSchema.parse({ type: 'trigger_list', version: 17 })).toEqual({
			type: 'trigger_list',
			version: EXPORT_V18,
			triggers: {},
		})
	})

	test('a v18 export is parsed as it is', () => {
		const result = SomeExportSchema.parse({
			type: 'page',
			version: EXPORT_V18,
			page: { controls: { 0: { 1: { type: 'button-layered', steps: { '0': stepV18 } } } } },
		})

		expect(result.type === 'page' && result.page.controls[0][1]).toMatchObject({ steps: { '0': stepV18 } })
	})

	test.each([
		['a v18 export with the sets of v17', EXPORT_V18, buttonV17],
		[
			'a v17 export with the sets of v18',
			17,
			{ type: 'button-layered', steps: { '0': { action_sets: { down: { type: 'press', actions: [] } } } } },
		],
	])('refuses %s', (_name, version, button) => {
		expect(
			SomeExportSchema.safeParse({ type: 'page', version, page: { controls: { 0: { 0: button } } } }).success
		).toBe(false)
	})
})
