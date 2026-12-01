import type { ExportInstance } from '@companion-app/shared/Model/Export/Latest.js'
import type { InstanceConfig } from '@companion-app/shared/Model/Instance.js'

/** An instance for an export, holding only what is needed to create it again, for a part of the export which uses it */
export function exportInstanceReference(config: InstanceConfig): ExportInstance {
	return {
		exported: 'reference',
		moduleId: config.moduleId,
		label: config.label,
		lastUpgradeIndex: config.lastUpgradeIndex,
		moduleVersionId: config.moduleVersionId ?? undefined,
		updatePolicy: config.updatePolicy,
		sortOrder: config.sortOrder,
		collectionId: config.collectionId,
	}
}

/**
 * An instance for an export, with its config, and its secrets if they are included. It is only exported without its
 * secrets if it has any, so that an import can tell which need entering again. It shares the objects of the config
 */
export function exportInstanceConfig(config: InstanceConfig, includeSecrets: boolean): ExportInstance {
	const { secrets, ...withoutSecrets } = config
	const moduleVersionId = config.moduleVersionId ?? undefined

	if (includeSecrets || Object.keys(secrets).length === 0) {
		return { ...withoutSecrets, moduleVersionId, secrets, exported: 'complete' }
	}
	return { ...withoutSecrets, moduleVersionId, exported: 'withoutSecrets' }
}
