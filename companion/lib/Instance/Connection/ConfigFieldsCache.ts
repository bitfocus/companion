import isEqual from 'fast-deep-equal'
import z from 'zod'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import type { DataCache } from '../../Data/Cache.js'
import type { DataStoreSchemaTableView } from '../../Data/Tables/SchemaTableView.js'
import type { ConnectionModuleVersionInfo } from '../Types.js'

/** Bump when the shape of the stored fields changes, so that a reader can treat older rows as missing */
const CONFIG_FIELDS_FORMAT_VERSION = 1

const CachedConfigFieldsSchema = z.object({
	formatVersion: z.number(),
	// Loose, as a reader must validate the fields against the format of its own version anyway
	fields: z.array(z.unknown()),
	savedAt: z.number(),
})

/**
 * The static config fields of each installed module version, so that they are known without the module running.
 * Nothing reads these yet; they are stored so that a later version of Companion can.
 */
export class ConnectionConfigFieldsCache {
	readonly #table: DataStoreSchemaTableView<typeof CachedConfigFieldsSchema, string>

	constructor(cache: DataCache) {
		this.#table = cache.getSchemaTableView('module_config_fields', CachedConfigFieldsSchema)
	}

	/**
	 * The key to store the fields of a module version under, or null when they must not be stored: the contents of a
	 * dev or builtin module can change without its version changing
	 */
	static keyFor(moduleInfo: ConnectionModuleVersionInfo): string | null {
		if (!moduleInfo.isPackaged || moduleInfo.versionId === 'dev' || moduleInfo.versionId === 'builtin') return null
		return ConnectionConfigFieldsCache.#key(moduleInfo.manifest.id, moduleInfo.versionId)
	}

	static #key(moduleId: string, versionId: string): string {
		return `${moduleId}@${versionId}`
	}

	/** Store the static fields reported by a module version, or forget them when it reported none */
	update(key: string, fields: SomeCompanionInputField[] | null): void {
		if (!fields) {
			this.#table.delete(key)
			return
		}

		const existing = this.#table.get(key)
		if (existing?.formatVersion === CONFIG_FIELDS_FORMAT_VERSION && isEqual(existing.fields, fields)) return

		this.#table.set(key, { formatVersion: CONFIG_FIELDS_FORMAT_VERSION, fields, savedAt: Date.now() })
	}

	/** Forget the fields of a module version, as it has been uninstalled */
	forgetVersion(moduleId: string, versionId: string): void {
		this.#table.delete(ConnectionConfigFieldsCache.#key(moduleId, versionId))
	}
}
