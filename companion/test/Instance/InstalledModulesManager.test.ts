import { TRPCError } from '@trpc/server'
import { describe, expect, test, vi } from 'vitest'
import { ModuleInstanceType } from '../../../shared-lib/lib/Model/Instance.js'
import type { InstanceConfigStore } from '../../lib/Instance/ConfigStore.js'
import { InstanceInstalledModulesManager } from '../../lib/Instance/InstalledModulesManager.js'
import type { InstanceModules } from '../../lib/Instance/Modules.js'
import type { ModuleStoreService } from '../../lib/Instance/ModuleStore.js'
import type { AppInfo } from '../../lib/Registry.js'
import { createCallerFactory } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

function createManager(installed: boolean) {
	const modulesManager = { getModuleManifest: vi.fn(() => (installed ? {} : undefined)) }
	const modulesStore = {
		fetchModuleVersionInfo: vi.fn(async () => null),
		getCachedModuleVersionInfo: vi.fn(() => null),
	}

	const manager = new InstanceInstalledModulesManager(
		{
			options: { enableRestrictedModules: false },
			modulesDirs: { connection: '/nonexistent/modules', surface: '/nonexistent/surfaces' },
		} as unknown as AppInfo,
		modulesManager as unknown as InstanceModules,
		modulesStore as unknown as ModuleStoreService,
		{} as InstanceConfigStore
	)

	return { manager, modulesStore }
}

describe('ensureModuleIsInstalled', () => {
	test.each(['dev', 'builtin'])('does not look for a %s version in the store', (versionId) => {
		const { manager, modulesStore } = createManager(false)

		manager.ensureModuleIsInstalled(ModuleInstanceType.Connection, 'my-module', versionId)

		expect(modulesStore.fetchModuleVersionInfo).not.toHaveBeenCalled()
	})

	test.each([null, '1.2.3'])('fetches a missing %s version from the store', (versionId) => {
		const { manager, modulesStore } = createManager(false)

		manager.ensureModuleIsInstalled(ModuleInstanceType.Connection, 'my-module', versionId)

		expect(modulesStore.fetchModuleVersionInfo).toHaveBeenCalledWith(
			ModuleInstanceType.Connection,
			'my-module',
			versionId,
			true
		)
	})

	test('does nothing when the version is already installed', () => {
		const { manager, modulesStore } = createManager(true)

		manager.ensureModuleIsInstalled(ModuleInstanceType.Connection, 'my-module', '1.2.3')

		expect(modulesStore.fetchModuleVersionInfo).not.toHaveBeenCalled()
	})
})

describe('trpc failures', () => {
	function createCaller(isLocalClient: boolean) {
		const { manager } = createManager(false)
		return createCallerFactory(manager.createTrpcRouter())(
			createMockTrpcContext({ isLocalClient: () => isLocalClient })
		)
	}

	async function getError(call: Promise<unknown>): Promise<TRPCError> {
		const err = await call.then(
			() => null,
			(e: unknown) => e
		)
		expect(err).toBeInstanceOf(TRPCError)
		return err as TRPCError
	}

	test('installing a module from another machine is forbidden', async () => {
		const err = await getError(createCaller(false).installModuleTar({ tarBuffer: '' }))

		expect(err.code).toBe('FORBIDDEN')
		expect(err.message).toMatch(/only allowed from the local machine/)
	})

	test('installing a file which is not a module is a bad request', async () => {
		const tarBuffer = Buffer.from('not a module').toString('base64')
		const err = await getError(createCaller(true).installModuleTar({ tarBuffer }))

		expect(err.code).toBe('BAD_REQUEST')
		expect(err.message).toBe('Failed to decompress the file. Is it a module?')
	})

	test('installing a version the store does not know is not found', async () => {
		const err = await getError(
			createCaller(true).installStoreModule({
				moduleType: ModuleInstanceType.Connection,
				moduleId: 'my-module',
				versionId: '1.2.3',
			})
		)

		expect(err.code).toBe('NOT_FOUND')
		expect(err.message).toBe('Module my-module v1.2.3 not found')
	})

	test('uninstalling a version which is not installed is not found', async () => {
		const err = await getError(
			createCaller(true).uninstallModule({
				moduleType: ModuleInstanceType.Connection,
				moduleId: 'my-module',
				versionId: '1.2.3',
			})
		)

		expect(err.code).toBe('NOT_FOUND')
	})
})
