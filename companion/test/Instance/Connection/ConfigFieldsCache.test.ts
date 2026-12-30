import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ModuleInstanceType } from '@companion-app/shared/Model/Instance.js'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import type { DataCache } from '../../../lib/Data/Cache.js'
import { ConnectionConfigFieldsCache } from '../../../lib/Instance/Connection/ConfigFieldsCache.js'
import type { ConnectionModuleVersionInfo } from '../../../lib/Instance/Types.js'
import { FakeSchemaTableView, FakeTableView } from '../../utils/FakeTableView.js'

const fields: SomeCompanionInputField[] = [{ id: 'host', type: 'textinput', label: 'Host', default: '' }]

function createCache() {
	const table = new FakeTableView<unknown>()
	const cacheStore = {
		getSchemaTableView: (tableName: string, schema: any) => {
			expect(tableName).toBe('module_config_fields')
			return new FakeSchemaTableView(table, schema)
		},
	} as unknown as DataCache

	return { cache: new ConnectionConfigFieldsCache(cacheStore), table }
}

function versionInfo(versionId: string, isPackaged: boolean): ConnectionModuleVersionInfo {
	return {
		type: ModuleInstanceType.Connection,
		versionId,
		isPackaged,
		manifest: { id: 'bmd-atem' },
	} as ConnectionModuleVersionInfo
}

describe('ConnectionConfigFieldsCache', () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: 1000 })
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	test('keys a packaged version by its module and version', () => {
		expect(ConnectionConfigFieldsCache.keyFor(versionInfo('1.2.3', true))).toBe('bmd-atem@1.2.3')
	})

	test('does not key dev, builtin or unpackaged modules', () => {
		expect(ConnectionConfigFieldsCache.keyFor(versionInfo('dev', false))).toBeNull()
		expect(ConnectionConfigFieldsCache.keyFor(versionInfo('builtin', true))).toBeNull()
		expect(ConnectionConfigFieldsCache.keyFor(versionInfo('1.2.3', false))).toBeNull()
	})

	test('stores the fields of a module version', () => {
		const { cache, table } = createCache()

		cache.update('bmd-atem@1.2.3', fields)

		expect(table.data).toEqual({ 'bmd-atem@1.2.3': { formatVersion: 1, fields, savedAt: 1000 } })
	})

	test('does not rewrite unchanged fields, but does rewrite changed ones', () => {
		const { cache, table } = createCache()
		cache.update('bmd-atem@1.2.3', fields)

		vi.setSystemTime(2000)
		cache.update('bmd-atem@1.2.3', structuredClone(fields))
		expect(table.data['bmd-atem@1.2.3']).toMatchObject({ savedAt: 1000 })

		const changed = [{ ...fields[0], label: 'Address' }]
		cache.update('bmd-atem@1.2.3', changed)
		expect(table.data['bmd-atem@1.2.3']).toEqual({ formatVersion: 1, fields: changed, savedAt: 2000 })
	})

	test('rewrites a row stored in an older format', () => {
		const { cache, table } = createCache()
		table.data['bmd-atem@1.2.3'] = { formatVersion: 0, fields, savedAt: 1 }

		cache.update('bmd-atem@1.2.3', fields)

		expect(table.data['bmd-atem@1.2.3']).toEqual({ formatVersion: 1, fields, savedAt: 1000 })
	})

	test('forgets the fields when the module reports none', () => {
		const { cache, table } = createCache()
		cache.update('bmd-atem@1.2.3', fields)

		cache.update('bmd-atem@1.2.3', null)

		expect(table.data).toEqual({})
	})

	test('forgets the fields of an uninstalled version only', () => {
		const { cache, table } = createCache()
		cache.update('bmd-atem@1.2.3', fields)
		cache.update('bmd-atem@1.2.4', fields)

		cache.forgetVersion('bmd-atem', '1.2.3')

		expect(Object.keys(table.data)).toEqual(['bmd-atem@1.2.4'])
	})
})
