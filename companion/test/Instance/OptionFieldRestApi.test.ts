import { describe, expect, test } from 'vitest'
import { CompanionFieldVariablesSupport, type SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import {
	ConnectionConfigFieldFromInternalSchema,
	ConnectionConfigFieldSchema,
	OptionFieldFromInternalSchema,
	OptionFieldSchema,
} from '../../lib/Instance/OptionFieldRestApi.js'

const BASE = { id: 'f', label: 'Field' }
const PUBLIC_BASE = { id: 'f', label: 'Field', description: null, tooltip: null, visibleWhen: null }
const PUBLIC_VALUE = { ...PUBLIC_BASE, supportsExpressions: true }

const MULTI_SELECT_DEFAULTS = {
	minSelected: null,
	maxSelected: null,
	allowCustomValues: false,
	customValuePattern: null,
}

function convert(field: SomeCompanionInputField): unknown {
	return OptionFieldFromInternalSchema.parse(field)
}

describe('REST API option fields', () => {
	test('keeps the common properties, and only says expressions are supported where they are', () => {
		expect(
			convert({
				...BASE,
				type: 'checkbox',
				default: true,
				description: 'More',
				tooltip: 'Hint',
				disableAutoExpression: true,
				isVisibleUi: { type: 'expression', fn: '$(options:x)' },
				width: 6,
				deferParsing: true,
				disabledForControlTypes: ['trigger'],
				defaultForControlType: { trigger: false },
				displayToggle: true,
			})
		).toEqual({
			...PUBLIC_BASE,
			type: 'boolean',
			default: true,
			description: 'More',
			tooltip: 'Hint',
			visibleWhen: '$(options:x)',
			supportsExpressions: false,
		})

		expect(convert({ ...BASE, type: 'expression', default: '1 + 1' })).toEqual({
			...PUBLIC_VALUE,
			type: 'expression',
			default: '1 + 1',
			supportsExpressions: false,
		})
		expect(convert({ ...BASE, type: 'static-text', value: 'Read me' })).toEqual({
			...PUBLIC_BASE,
			type: 'staticText',
			text: 'Read me',
		})
	})

	test('describes text, numbers and colours', () => {
		expect(convert({ ...BASE, type: 'textinput', default: undefined })).toEqual({
			...PUBLIC_VALUE,
			type: 'text',
			default: '',
			multiline: false,
			placeholder: null,
			minLength: null,
			pattern: null,
			supportsVariables: false,
		})
		expect(
			convert({
				...BASE,
				type: 'textinput',
				default: 'abc',
				multiline: true,
				placeholder: 'Type',
				minLength: 1,
				regex: '/^a/',
				useVariables: CompanionFieldVariablesSupport.LocalVariables,
				disableSanitisation: true,
				unwrapPastedVariableNamespace: 'local',
			})
		).toEqual({
			...PUBLIC_VALUE,
			type: 'text',
			default: 'abc',
			multiline: true,
			placeholder: 'Type',
			minLength: 1,
			pattern: '/^a/',
			supportsVariables: true,
		})
		expect(convert({ ...BASE, type: 'internal:keyboard-key', default: null })).toEqual({
			...PUBLIC_VALUE,
			type: 'text',
			default: '',
			multiline: false,
			placeholder: null,
			minLength: null,
			pattern: null,
			supportsVariables: false,
		})

		expect(
			convert({
				...BASE,
				type: 'number',
				default: null,
				min: 0,
				max: 10,
				step: 0.5,
				range: true,
				asInteger: true,
				clampValues: true,
				allowNull: true,
				showMaxAsPositiveInfinity: true,
			})
		).toEqual({
			...PUBLIC_VALUE,
			type: 'number',
			default: null,
			min: 0,
			max: 10,
			step: 0.5,
			integer: true,
			clampToRange: true,
			allowAuto: true,
		})

		expect(
			convert({
				...BASE,
				type: 'colorpicker',
				default: 0xff0000,
				enableAlpha: true,
				returnType: 'number',
				presetColors: ['#000000', { color: '#ffffff', title: 'White' }],
			})
		).toEqual({
			...PUBLIC_VALUE,
			type: 'color',
			default: 0xff0000,
			valueFormat: 'number',
			allowTransparency: true,
			presets: [
				{ color: '#000000', label: null },
				{ color: '#ffffff', label: 'White' },
			],
		})
		expect(
			convert({ ...BASE, type: 'colorpicker', default: '#ff0000', enableAlpha: false, returnType: 'string' })
		).toMatchObject({ valueFormat: 'css', allowTransparency: false, presets: [] })
	})

	test('describes choices, including the fixed ones of alignment and text styles', () => {
		const choices = [
			{ id: 1, label: 'One' },
			{ id: 'two', label: 'Two', disabled: true },
		]
		const publicChoices = [
			{ value: 1, label: 'One', disabled: false },
			{ value: 'two', label: 'Two', disabled: true },
		]

		expect(convert({ ...BASE, type: 'dropdown', default: 1, choices, allowCustom: true, regex: '/^\\d+$/' })).toEqual({
			...PUBLIC_VALUE,
			type: 'select',
			default: 1,
			choices: publicChoices,
			allowCustomValues: true,
			customValuePattern: '/^\\d+$/',
		})
		expect(
			convert({
				...BASE,
				type: 'multidropdown',
				default: [1],
				choices,
				minSelection: 1,
				maxSelection: 2,
				sortSelection: true,
			})
		).toEqual({
			...PUBLIC_VALUE,
			...MULTI_SELECT_DEFAULTS,
			type: 'multiSelect',
			default: [1],
			choices: publicChoices,
			minSelected: 1,
			maxSelected: 2,
		})

		expect(convert({ ...BASE, type: 'internal:horizontal-alignment', default: 'center' })).toEqual({
			...PUBLIC_VALUE,
			type: 'select',
			default: 'center',
			choices: [
				{ value: 'left', label: 'Left', disabled: false },
				{ value: 'center', label: 'Center', disabled: false },
				{ value: 'right', label: 'Right', disabled: false },
			],
			allowCustomValues: false,
			customValuePattern: null,
		})
		expect(convert({ ...BASE, type: 'internal:vertical-alignment', default: 'top' })).toMatchObject({
			type: 'select',
			choices: [{ value: 'top' }, { value: 'center' }, { value: 'bottom' }],
		})
		expect(convert({ ...BASE, type: 'internal:execution_mode', default: 'inherit' })).toEqual({
			...PUBLIC_VALUE,
			type: 'select',
			default: 'inherit',
			choices: [
				{ value: 'inherit', label: 'Inherit', disabled: false },
				{ value: 'concurrent', label: 'Concurrent', disabled: false },
				{ value: 'sequential', label: 'Sequential', disabled: false },
			],
			allowCustomValues: false,
			customValuePattern: null,
		})
		expect(convert({ ...BASE, type: 'internal:text-styles', default: ['italic'] })).toEqual({
			...PUBLIC_VALUE,
			...MULTI_SELECT_DEFAULTS,
			type: 'multiSelect',
			default: ['italic'],
			choices: [
				{ value: 'italic', label: 'Italic', disabled: false },
				{ value: 'underline', label: 'Underline', disabled: false },
				{ value: 'strikethrough', label: 'Strikethrough', disabled: false },
			],
		})
	})

	test('describes the fields which pick something in Companion', () => {
		expect(convert({ ...BASE, type: 'internal:variable', supportsLocal: true })).toEqual({
			...PUBLIC_VALUE,
			type: 'variable',
			default: null,
			includeLocalVariables: true,
		})
		expect(convert({ ...BASE, type: 'custom-variable' })).toEqual({
			...PUBLIC_VALUE,
			type: 'customVariable',
			default: null,
			allowNone: false,
		})
		expect(convert({ ...BASE, type: 'internal:custom_variable', includeNone: true })).toMatchObject({
			type: 'customVariable',
			allowNone: true,
		})
		expect(convert({ ...BASE, type: 'internal:variable_value', default: { a: 1 } })).toEqual({
			...PUBLIC_VALUE,
			type: 'variableValue',
			default: { a: 1 },
		})
		expect(convert({ ...BASE, type: 'internal:time' })).toEqual({ ...PUBLIC_VALUE, type: 'time', default: null })
		expect(convert({ ...BASE, type: 'internal:date' })).toEqual({ ...PUBLIC_VALUE, type: 'date', default: null })

		expect(
			convert({ ...BASE, type: 'internal:page', default: 0, includeStartup: true, includeDirection: false })
		).toEqual({
			...PUBLIC_VALUE,
			type: 'page',
			default: 0,
			allowStartupPage: true,
			allowBackForward: false,
		})

		expect(convert({ ...BASE, type: 'internal:trigger', includeSelf: 'abort' })).toEqual({
			...PUBLIC_VALUE,
			type: 'trigger',
			default: null,
			allowCurrentTrigger: true,
			allowCurrentTriggerRuns: true,
		})
		expect(convert({ ...BASE, type: 'internal:trigger', default: 'abc', includeSelf: true })).toMatchObject({
			default: 'abc',
			allowCurrentTrigger: true,
			allowCurrentTriggerRuns: false,
		})
		expect(convert({ ...BASE, type: 'internal:trigger_collection' })).toEqual({
			...PUBLIC_VALUE,
			type: 'triggerCollection',
			default: null,
		})

		expect(
			convert({
				...BASE,
				type: 'internal:connection_id',
				multiple: true,
				includeAll: true,
				filterActionsRecorder: true,
			})
		).toEqual({
			...PUBLIC_VALUE,
			type: 'connection',
			default: null,
			multiple: true,
			allowAll: true,
			onlyWithActionRecording: true,
		})
		expect(convert({ ...BASE, type: 'internal:connection_collection' })).toEqual({
			...PUBLIC_VALUE,
			type: 'connectionCollection',
			default: null,
		})

		expect(
			convert({
				...BASE,
				type: 'internal:surface_serial',
				default: 'self',
				includeSelf: true,
				listMode: 'groups-and-surfaces',
			})
		).toEqual({
			...PUBLIC_VALUE,
			type: 'surface',
			default: 'self',
			targets: 'groupsAndSurfaces',
			allowCurrentSurface: true,
		})
		expect(convert({ ...BASE, type: 'internal:outbound_surface_id' })).toEqual({
			...PUBLIC_VALUE,
			type: 'remoteSurface',
			default: null,
		})
		expect(convert({ ...BASE, type: 'internal:surface_integration_id' })).toEqual({
			...PUBLIC_VALUE,
			type: 'surfaceIntegration',
			default: null,
		})

		expect(convert({ ...BASE, type: 'internal:image-file', default: null, min: { width: 72, height: 72 } })).toEqual({
			...PUBLIC_VALUE,
			type: 'image',
			default: null,
			minSize: { width: 72, height: 72 },
		})
	})

	test('describes the fields of tables and lists in the same way', () => {
		const column: SomeCompanionInputField = { id: 'name', label: 'Name', type: 'textinput', default: 'x' }
		const publicColumn = {
			id: 'name',
			label: 'Name',
			description: null,
			tooltip: null,
			visibleWhen: null,
			type: 'text',
			default: 'x',
			supportsExpressions: true,
			multiline: false,
			placeholder: null,
			minLength: null,
			pattern: null,
			supportsVariables: false,
		}

		expect(convert({ ...BASE, type: 'internal:table', default: [{ name: 'a' }], columns: [column] })).toEqual({
			...PUBLIC_VALUE,
			type: 'table',
			default: [{ name: 'a' }],
			columns: [publicColumn],
		})
		expect(
			convert({ ...BASE, type: 'internal:list', default: [], fields: [column], minItems: 1, addLabel: 'Add' })
		).toEqual({
			...PUBLIC_VALUE,
			type: 'list',
			default: [],
			minItems: 1,
			fields: [publicColumn],
		})
	})

	test('rejects the fields which are only for connection config', () => {
		expect(() => convert({ ...BASE, type: 'secret-text' })).toThrow()
		expect(() => convert({ ...BASE, type: 'bonjour-device', valueFormat: 'address' })).toThrow()
	})

	test('describes only the expression form of visibility, as the function form is JS for the web UI', () => {
		const field = { ...BASE, type: 'checkbox', default: false } as const
		expect(convert({ ...field, isVisibleUi: { type: 'expression', fn: '!$(options:a)' } })).toMatchObject({
			visibleWhen: '!$(options:a)',
		})
		expect(
			convert({ ...field, isVisibleUi: { type: 'function', fn: '(options) => !options.a', data: {} } })
		).toMatchObject({ visibleWhen: null })
		expect(convert(field)).toMatchObject({ visibleWhen: null })
	})

	test('leaves out a default which an older module did not give', () => {
		expect(convert({ ...BASE, type: 'checkbox' } as any)).toMatchObject({ type: 'boolean', default: undefined })
	})

	test('gives a number without limits null limits', () => {
		expect(convert({ ...BASE, type: 'number', default: 1 })).toMatchObject({ min: null, max: null })
	})

	test('rejects a field whose converted form does not fit the schema', () => {
		expect(() => convert({ ...BASE, type: 'number', default: 1, min: '0' } as any)).toThrow()
	})

	test('the public schema accepts what the conversion produces, so a response can be checked again', () => {
		const converted = convert({ ...BASE, type: 'dropdown', default: 1, choices: [{ id: 1, label: 'One' }] })
		expect(OptionFieldSchema.parse(converted)).toEqual(converted)
	})
})

describe('REST API connection config fields', () => {
	function convertConfig(field: SomeCompanionInputField): unknown {
		return ConnectionConfigFieldFromInternalSchema.parse(field)
	}

	test('describes the shared types without saying whether they support expressions or variables', () => {
		expect(
			convertConfig({
				...BASE,
				type: 'textinput',
				default: 'abc',
				regex: '/^a/',
				useVariables: CompanionFieldVariablesSupport.InternalParser,
				isVisibleUi: { type: 'expression', fn: '$(options:x)' },
				width: 6,
			})
		).toEqual({
			...PUBLIC_BASE,
			type: 'text',
			default: 'abc',
			visibleWhen: '$(options:x)',
			multiline: false,
			placeholder: null,
			minLength: null,
			pattern: '/^a/',
		})
		expect(convertConfig({ ...BASE, type: 'checkbox', default: false })).toEqual({
			...PUBLIC_BASE,
			type: 'boolean',
			default: false,
		})
		expect(
			convertConfig({ ...BASE, type: 'colorpicker', default: '#fff', enableAlpha: true, returnType: 'string' })
		).toEqual({
			...PUBLIC_BASE,
			type: 'color',
			default: '#fff',
			valueFormat: 'css',
			allowTransparency: true,
			presets: [],
		})
		expect(convertConfig({ ...BASE, type: 'static-text', value: 'Read me' })).toEqual({
			...PUBLIC_BASE,
			type: 'staticText',
			text: 'Read me',
		})
	})

	test('describes secrets and bonjour devices', () => {
		expect(convertConfig({ ...BASE, type: 'secret-text', minLength: 4 })).toEqual({
			...PUBLIC_BASE,
			type: 'secret',
			default: '',
			minLength: 4,
			pattern: null,
		})
		expect(
			convertConfig({ ...BASE, type: 'bonjour-device', valueFormat: 'service', identityExpression: '$(this:name)' })
		).toEqual({ ...PUBLIC_BASE, type: 'bonjourDevice', default: null, valueFormat: 'service' })
	})

	test('describes buttons and tls trust, without the state of the config panel', () => {
		expect(
			convertConfig({
				...BASE,
				type: 'button',
				disabledWhileDirty: true,
				pressState: 'running',
			})
		).toEqual({ ...PUBLIC_BASE, type: 'button', disabledWhileDirty: true })
		expect(
			convertConfig({
				...BASE,
				type: 'tls-trust',
				untrustedCertificate: {
					host: '10.0.0.1',
					port: 443,
					publicKey: 'a'.repeat(64),
					fingerprint: 'b'.repeat(64),
					reason: 'self-signed',
				},
			})
		).toEqual({ ...PUBLIC_BASE, type: 'tlsTrust', default: { mode: 'verify' } })
	})

	test('says choices are dynamic, and that any value is accepted for them', () => {
		const choices = [{ id: true, label: 'Yes' } as any]
		expect(convertConfig({ ...BASE, type: 'dropdown', default: true as any, choices })).toEqual({
			...PUBLIC_BASE,
			type: 'select',
			default: true,
			choices: [{ value: true, label: 'Yes', disabled: false }],
			dynamicChoices: false,
			allowCustomValues: false,
			customValuePattern: null,
		})
		expect(
			convertConfig({ ...BASE, type: 'multidropdown', default: [], choices: [], dynamicChoices: 'waiting' })
		).toEqual({
			...PUBLIC_BASE,
			type: 'multiSelect',
			default: [],
			choices: [],
			dynamicChoices: true,
			...MULTI_SELECT_DEFAULTS,
			allowCustomValues: true,
		})
	})

	test('rejects the fields which are only for actions, feedbacks and style elements', () => {
		expect(() => convertConfig({ ...BASE, type: 'expression', default: '1' })).toThrow()
		expect(() => convertConfig({ ...BASE, type: 'internal:time' })).toThrow()
	})

	test('the public schema accepts what the conversion produces, so a response can be checked again', () => {
		const converted = convertConfig({ ...BASE, type: 'number', default: null, allowNull: true })
		expect(ConnectionConfigFieldSchema.parse(converted)).toEqual(converted)
	})
})
