import { InstanceVersionUpdatePolicy } from '@companion-app/shared/Model/Instance.js'
import type { ConnectionConfigField } from '../OptionFieldRestApi.js'

const AtemConfigExample = {
	host: '10.50.0.20',
	modelID: 0,
	presets: 0,
	fadeFps: 10,
	enableCameraControl: true,
	pollTimecode: false,
	bonjourHost: null,
}

export const ConnectionResponseExample = {
	id: 'KJA1isEECHRDBTFjx-7tf',
	label: 'ATEM',
	moduleId: 'bmd-atem',
	moduleVersionId: '1.2.0',
	updatePolicy: InstanceVersionUpdatePolicy.Stable,
	enabled: true,
	status: { category: 'good', level: 'ok', message: 'Connected' },
	config: AtemConfigExample,
	secrets: {},
}

export const ConnectionCreateResponseExample = {
	id: 'KJA1isEECHRDBTFjx-7tf',
}

export const ConnectionCreateBodyExample = {
	moduleId: 'bmd-atem',
	label: 'ATEM',
	versionId: null,
	updatePolicy: InstanceVersionUpdatePolicy.Stable,
	disabled: false,
}

export const ConnectionPatchBodyExample = {
	label: 'ATEM Program',
	disabled: false,
	config: { host: '10.50.0.20', fadeFps: 10 },
	secrets: {},
	updatePolicy: InstanceVersionUpdatePolicy.Manual,
	versionId: '1.2.0',
}

export const ConnectionPatchResponseExample = {
	...ConnectionResponseExample,
	label: 'ATEM Program',
	updatePolicy: InstanceVersionUpdatePolicy.Manual,
}

export const ConnectionTreeResponseExample = {
	connections: [],
	collections: [
		{
			id: 'production',
			label: 'Production',
			enabled: true,
			connections: [ConnectionResponseExample],
			children: [],
		},
	],
}

export const ConnectionMoveBodyExample = {
	moves: [
		{ connectionId: 'KJA1isEECHRDBTFjx-7tf', collectionId: 'production', position: 0 },
		{ connectionId: 'XhA2fsEECHRDQPKjx-8ug', collectionId: null, position: 1 },
	],
}

export const ConfigFieldsResponseExample: ConnectionConfigField[] = [
	{
		id: 'bonjourHost',
		type: 'bonjourDevice',
		label: 'Device',
		description: null,
		tooltip: null,
		visibleWhen: null,
		default: null,
		valueFormat: 'address',
	},
	{
		id: 'host',
		type: 'text',
		label: 'Target IP',
		description: null,
		tooltip: null,
		visibleWhen: '!$(options:bonjourHost)',
		default: '',
		multiline: false,
		placeholder: null,
		minLength: null,
		pattern: '/^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/',
	},
	{
		id: 'password',
		type: 'secret',
		label: 'Password',
		description: null,
		tooltip: null,
		visibleWhen: null,
		default: '',
		minLength: null,
		pattern: null,
	},
	{
		id: 'modelID',
		type: 'select',
		label: 'Model',
		description: null,
		tooltip: null,
		visibleWhen: null,
		default: 0,
		choices: [
			{ value: 0, label: 'Auto Detect', disabled: false },
			{ value: 33, label: 'Mini Extreme ISO G2', disabled: false },
		],
		dynamicChoices: false,
		allowCustomValues: false,
		customValuePattern: null,
	},
	{
		id: 'fadeFps',
		type: 'number',
		label: 'Framerate for fades',
		description: null,
		tooltip: 'Higher is smoother, but has higher impact on system performance',
		visibleWhen: null,
		default: 10,
		min: 5,
		max: 60,
		step: 1,
		integer: false,
		clampToRange: false,
		allowAuto: false,
	},
	{
		id: 'enableCameraControl',
		type: 'boolean',
		label: 'Enable Camera Control',
		description: null,
		tooltip: null,
		visibleWhen: null,
		default: false,
	},
]

export const RestartConnectionResponseExample = {
	id: 'KJA1isEECHRDBTFjx-7tf',
	message: 'Restart triggered',
}
