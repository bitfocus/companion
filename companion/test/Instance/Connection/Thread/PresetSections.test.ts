import { describe, expect, test } from 'vitest'
import type { CompanionPresetDefinitions, CompanionPresetSection, ModuleLogger } from '@companion-module/host'
import { ConvertPresetDefinitions } from '../../../../lib/Instance/Connection/Thread/Presets.js'

const logger = { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} } as unknown as ModuleLogger

const presets = {
	p1: { type: 'simple', name: 'One', style: { text: '1' }, steps: [], feedbacks: [] },
	p2: { type: 'simple', name: 'Two', style: { text: '2' }, steps: [], feedbacks: [] },
} as unknown as CompanionPresetDefinitions

function convertSections(sections: CompanionPresetSection[]) {
	return ConvertPresetDefinitions(logger, 'conn1', 0, sections, presets, new Map()).uiPresets
}

describe('preset sections and groups', () => {
	test('a section of presets is wrapped in a group', () => {
		const ui = convertSections([{ id: 'sec', name: 'Section', definitions: ['p1', 'missing', 'p2'] }])

		expect(Object.keys(ui)).toEqual(['sec'])
		expect(ui.sec.definitions.default).toMatchObject({ type: 'simple' })
		expect(Object.keys((ui.sec.definitions.default as any).presets)).toEqual(['p1', 'p2'])
	})

	test('a section of groups keeps its simple and template groups', () => {
		const ui = convertSections([
			{
				id: 'sec',
				name: 'Section',
				definitions: [
					{ id: 'simple', name: 'Simple', type: 'simple', presets: ['p1', 'missing'] },
					{
						id: 'template',
						name: 'Template',
						type: 'template',
						presetId: 'p2',
						templateVariableName: 'input',
						templateValues: [{ name: 'In 1', value: 1 }],
						commonVariableValues: { output: 2 },
					},
				],
			},
		])

		expect(Object.keys((ui.sec.definitions.simple as any).presets)).toEqual(['p1'])
		expect(ui.sec.definitions.template).toMatchObject({
			type: 'template',
			definition: { id: 'p2' },
			templateVariableName: 'input',
			templateValues: [{ label: 'In 1', value: 1 }],
			commonVariableValues: { output: 2 },
		})
	})

	test('a group with nothing to show is left out', () => {
		const ui = convertSections([
			{
				id: 'sec',
				name: 'Section',
				definitions: [
					{ id: 'kept', name: 'Kept', type: 'simple', presets: ['p1'] },
					{ id: 'no_presets', name: 'No presets', type: 'simple', presets: ['missing'] },
					{
						id: 'no_values',
						name: 'No values',
						type: 'template',
						presetId: 'p2',
						templateVariableName: 'input',
						templateValues: [],
					},
					{
						id: 'no_preset',
						name: 'No preset',
						type: 'template',
						presetId: 'missing',
						templateVariableName: 'input',
						templateValues: [{ value: 1 }],
					},
				],
			},
		])

		expect(Object.keys(ui.sec.definitions)).toEqual(['kept'])
	})

	test('a section with nothing to show is left out', () => {
		const ui = convertSections([
			{ id: 'empty', name: 'Empty', definitions: [] },
			{ id: 'missing_presets', name: 'Missing presets', definitions: ['missing'] },
			{
				id: 'empty_groups',
				name: 'Empty groups',
				definitions: [
					{
						id: 'no_values',
						name: 'No values',
						type: 'template',
						presetId: 'p1',
						templateVariableName: 'input',
						templateValues: [],
					},
				],
			},
			{ id: 'kept', name: 'Kept', definitions: ['p2'] },
		])

		expect(Object.keys(ui)).toEqual(['kept'])
	})
})
