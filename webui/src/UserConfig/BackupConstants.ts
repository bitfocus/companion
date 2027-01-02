import { BackupStorageTypeSchema, type BackupStorageType } from '@companion-app/shared/Model/UserConfigModel.js'

export const backupTypes = [
	{ label: 'Raw Database', id: 'db' },
	{ label: 'Compressed (Default)', id: 'export-gz' },
	{ label: 'JSON (Standard)', id: 'export-json' },
	{ label: 'YAML (More human readable)', id: 'export-yaml' },
] as const

export const backupStorage = {
	local: {
		label: 'Local',
		field: 'backupPath',
		fieldLabel: 'Backup Path',
		placeholder: '',
		help: 'Directory path where backups will be saved. Leave empty for default location.',
	},
	http: {
		label: 'HTTP/HTTPS',
		field: 'httpUrl',
		fieldLabel: 'Backup URL',
		placeholder: 'https://example.com/backups',
		help: 'Companion sends the export in the POST body. Use HTTPS to protect sensitive configuration data.',
	},
} as const satisfies Record<
	BackupStorageType,
	{ label: string; field: string; fieldLabel: string; placeholder: string; help: string }
>

export const backupStorageTypes = BackupStorageTypeSchema.options.map((id) => ({ id, label: backupStorage[id].label }))
