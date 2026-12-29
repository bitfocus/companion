import express from 'express'
import supertest from 'supertest'
import { describe, expect, test } from 'vitest'
import { mockDeep, type DeepMockProxy } from 'vitest-mock-extended'
import type { ClientConnectionConfig } from '../../../../shared-lib/lib/Model/Connections.js'
import {
	InstanceVersionUpdatePolicy,
	ModuleInstanceType,
	type InstanceConfig,
} from '../../../../shared-lib/lib/Model/Instance.js'
import type { InstanceConfigStore } from '../../../lib/Instance/ConfigStore.js'
import { translateConnectionConfigFields as translateLegacyConnectionConfigFields } from '../../../lib/Instance/Connection/ConfigFieldsLegacy.js'
import { ConnectionCreateBodySchema } from '../../../lib/Instance/Connection/ConnectionsRestApi.js'
import { translateConnectionConfigFields } from '../../../lib/Instance/Connection/Thread/ConfigFields.js'
import type { InstanceController } from '../../../lib/Instance/Controller.js'
import { createInstanceRestApiRouter } from '../../../lib/Instance/RestApi.js'
import { UserError } from '../../../lib/Resources/UserError.js'
import { REST_API_BASE_PATH } from '../../../lib/Service/RestApi/constants.js'
import { createRestApiRouter } from '../../../lib/Service/RestApi/RestApiRouter.js'
import type { RestApiTokenStore } from '../../../lib/Service/RestApi/RestApiTokenStore.js'
import {
	createTestEnabledUserConfig,
	createTestRestApiResources,
	createTestTokenStore,
} from '../../Service/RestApi/RestApiTestHelpers.js'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

const mockAppInfo = {
	appVersion: '5.0.0-test',
}

const { store: tokenStore, mint } = createTestTokenStore()
const tokens = {
	admin: mint(['admin']),
	readOnly: mint(['connections', 'read']),
	write: mint(['connections', 'read', 'write']),
	genericRead: mint(['read']),
	genericWrite: mint(['read', 'write']),
}

type TestService = {
	app: express.Express
	instanceController: DeepMockProxy<InstanceController>
	configStore: DeepMockProxy<InstanceConfigStore>
	tokenStore: RestApiTokenStore
	validToken: string
	readOnlyToken: string
	writeToken: string
	genericReadToken: string
	genericWriteToken: string
}

function createService(): TestService {
	const instanceController = mockDeep<InstanceController>(mockOptions)
	const configStore = mockDeep<InstanceConfigStore>(mockOptions)
	const restApiRouter = createRestApiRouter(
		createTestRestApiResources({
			instance: {
				createRestApiRouter: (logger) => createInstanceRestApiRouter(logger, instanceController, configStore),
			},
		}),
		createTestEnabledUserConfig(),
		tokenStore,
		mockAppInfo
	)

	const app = express()
	app.use(express.json())
	app.use(REST_API_BASE_PATH, restApiRouter)

	return {
		app,
		instanceController,
		configStore,
		tokenStore,
		validToken: tokens.admin,
		readOnlyToken: tokens.readOnly,
		writeToken: tokens.write,
		genericReadToken: tokens.genericRead,
		genericWriteToken: tokens.genericWrite,
	}
}

function createConnectionConfigs(): Record<string, ClientConnectionConfig> {
	return {
		'conn-1': {
			id: 'conn-1',
			label: 'My OBS',
			moduleId: 'obs-websocket',
			enabled: true,
			sortOrder: 0,
			moduleType: ModuleInstanceType.Connection,
			moduleVersionId: null,
			updatePolicy: InstanceVersionUpdatePolicy.Stable,
			hasRecordActionsHandler: false,
			collectionId: null,
		},
		'conn-2': {
			id: 'conn-2',
			label: 'My ATEM',
			moduleId: 'bmd-atem',
			enabled: false,
			sortOrder: 1,
			moduleType: ModuleInstanceType.Connection,
			moduleVersionId: 'v1.2.0',
			updatePolicy: InstanceVersionUpdatePolicy.Manual,
			hasRecordActionsHandler: true,
			collectionId: 'group-a',
		},
	}
}

function createInstanceConfigs(): Record<string, InstanceConfig> {
	return {
		'conn-1': {
			moduleInstanceType: ModuleInstanceType.Connection,
			moduleId: 'obs-websocket',
			moduleVersionId: null,
			label: 'My OBS',
			config: { host: 'localhost', port: 4455 },
			secrets: { password: 'secret123' },
			isFirstInit: false,
			lastUpgradeIndex: 0,
			enabled: true,
			sortOrder: 0,
			updatePolicy: InstanceVersionUpdatePolicy.Stable,
		},
		'conn-2': {
			moduleInstanceType: ModuleInstanceType.Connection,
			moduleId: 'bmd-atem',
			moduleVersionId: 'v1.2.0',
			label: 'My ATEM',
			config: { ip: '192.168.1.100' },
			secrets: {},
			isFirstInit: false,
			lastUpgradeIndex: 0,
			enabled: false,
			sortOrder: 1,
			updatePolicy: InstanceVersionUpdatePolicy.Manual,
			collectionId: 'group-a',
		},
	}
}

const mockStatus = { category: 'good', level: 'ok', message: 'Connected' }

describe('REST API v1 — Connections', () => {
	describe('authentication', () => {
		test('does not intercept legacy API routes', async () => {
			const { app } = createService()

			app.use('/api', (_req, res) => {
				res.status(204).send()
			})

			const res = await supertest(app).get('/api/get_userconfig_all').send()
			expect(res.status).toBe(204)
		})

		test('does not allow unknown v2 routes to fall through to the legacy API', async () => {
			const { app, validToken } = createService()

			app.use('/api', (_req, res) => {
				res.status(204).send()
			})

			const res = await supertest(app).get('/api/v2/unknown').set('Authorization', `Bearer ${validToken}`).send()
			expect(res.status).toBe(404)
			expect(res.body.error.code).toBe('NOT_FOUND')
		})

		test('returns 401 without Authorization header', async () => {
			const { app } = createService()

			const res = await supertest(app).get('/api/v2/connections/v1').send()
			expect(res.status).toBe(401)
			expect(res.body.error.code).toBe('UNAUTHORIZED')
		})

		test('returns 401 with invalid token', async () => {
			const { app } = createService()

			const res = await supertest(app)
				.get('/api/v2/connections/v1')
				.set('Authorization', 'Bearer cpn_invalid_token')
				.send()
			expect(res.status).toBe(401)
			expect(res.body.error.code).toBe('UNAUTHORIZED')
		})

		test('returns 401 with malformed Authorization header', async () => {
			const { app } = createService()

			const res = await supertest(app).get('/api/v2/connections/v1').set('Authorization', 'Basic abc123').send()
			expect(res.status).toBe(401)
		})
	})

	describe('scope enforcement', () => {
		test('connections + read token can access GET endpoints', async () => {
			const { app, instanceController, readOnlyToken } = createService()
			instanceController.getConnectionClientJson.mockReturnValue({})

			const res = await supertest(app)
				.get('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${readOnlyToken}`)
				.send()
			expect(res.status).toBe(200)
		})

		test('connections + read token gets 403 on write endpoints', async () => {
			const { app, readOnlyToken } = createService()

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${readOnlyToken}`)
				.send({ moduleId: 'obs', label: 'test' })
			expect(res.status).toBe(403)
			expect(res.body.error.code).toBe('FORBIDDEN')
		})

		test('connections + read token gets 403 on restart', async () => {
			const { app, readOnlyToken } = createService()

			const res = await supertest(app)
				.post('/api/v2/connections/v1/conn-1/restart')
				.set('Authorization', `Bearer ${readOnlyToken}`)
				.send()
			expect(res.status).toBe(403)
		})

		test('generic read token gets 403 without connections scope', async () => {
			const { app, genericReadToken } = createService()

			const res = await supertest(app)
				.get('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${genericReadToken}`)
				.send()
			expect(res.status).toBe(403)
			expect(res.body.error.code).toBe('FORBIDDEN')
		})

		test('generic write token gets 403 without connections scope', async () => {
			const { app, genericWriteToken } = createService()

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${genericWriteToken}`)
				.send({ moduleId: 'obs', label: 'test' })
			expect(res.status).toBe(403)
			expect(res.body.error.code).toBe('FORBIDDEN')
		})

		test('connections + read token can request secrets', async () => {
			const { app, instanceController, readOnlyToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.get('/api/v2/connections/v1?include_config=true&include_secrets=true')
				.set('Authorization', `Bearer ${readOnlyToken}`)
				.send()
			expect(res.status).toBe(200)
			expect(res.body.data[0].secrets).toEqual({ password: 'secret123' })
		})

		test('connections + write token can patch secrets', async () => {
			const { app, instanceController, writeToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [{ id: 'password', type: 'secret-text' as const, label: 'Password' }],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${writeToken}`)
				.send({ secrets: { password: 'new' } })
			expect(res.status).toBe(200)
		})
	})

	describe('GET /connections', () => {
		test('returns paginated list of connections without config by default', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockImplementation((id: string) => {
				if (id === 'conn-1') return mockStatus
				return undefined
			})

			const res = await supertest(app).get('/api/v2/connections/v1').set('Authorization', `Bearer ${validToken}`).send()

			expect(res.status).toBe(200)
			expect(res.body.data).toHaveLength(2)
			expect(res.body.meta).toEqual({ total: 2, limit: 2, offset: 0 })

			expect(res.body.data[0]).toEqual({
				id: 'conn-1',
				label: 'My OBS',
				moduleId: 'obs-websocket',
				moduleVersionId: null,
				updatePolicy: 'stable',
				enabled: true,
				status: mockStatus,
			})

			// Config and secrets not included by default
			expect(res.body.data[0]).not.toHaveProperty('config')
			expect(res.body.data[0]).not.toHaveProperty('secrets')
		})

		test('includes config when include_config=true', async () => {
			const { app, instanceController, validToken } = createService()

			const instanceConfigs = createInstanceConfigs()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockImplementation((id: string) => instanceConfigs[id])

			const res = await supertest(app)
				.get('/api/v2/connections/v1?include_config=true')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data[0].config).toEqual({ host: 'localhost', port: 4455 })
			expect(res.body.data[0]).not.toHaveProperty('secrets')
		})

		test('includes secrets when include_config=true&include_secrets=true', async () => {
			const { app, instanceController, validToken } = createService()

			const instanceConfigs = createInstanceConfigs()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockImplementation((id: string) => instanceConfigs[id])

			const res = await supertest(app)
				.get('/api/v2/connections/v1?include_config=true&include_secrets=true')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data[0].config).toEqual({ host: 'localhost', port: 4455 })
			expect(res.body.data[0].secrets).toEqual({ password: 'secret123' })
		})

		test('returns empty array when no connections', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue({})

			const res = await supertest(app).get('/api/v2/connections/v1').set('Authorization', `Bearer ${validToken}`).send()

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual([])
			expect(res.body.meta).toEqual({ total: 0, limit: 0, offset: 0 })
		})

		test('sorts the flat list by connection id', async () => {
			const { app, instanceController, validToken } = createService()
			const configs = createConnectionConfigs()
			instanceController.getConnectionClientJson.mockReturnValue({
				'conn-2': configs['conn-2'],
				'conn-1': configs['conn-1'],
			})
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app).get('/api/v2/connections/v1').set('Authorization', `Bearer ${validToken}`).send()

			expect(res.status).toBe(200)
			expect(res.body.data.map((connection: { id: string }) => connection.id)).toEqual(['conn-1', 'conn-2'])
		})

		test('strips extra fields from response via Zod (e.g. hasRecordActionsHandler)', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app).get('/api/v2/connections/v1').set('Authorization', `Bearer ${validToken}`).send()

			expect(res.status).toBe(200)
			// hasRecordActionsHandler and moduleType should NOT appear in response
			for (const conn of res.body.data) {
				expect(conn).not.toHaveProperty('hasRecordActionsHandler')
				expect(conn).not.toHaveProperty('moduleType')
			}
		})
	})

	describe('GET /connections/:connectionId', () => {
		test('returns a single connection with config', async () => {
			const { app, instanceController, validToken } = createService()

			const instanceConfigs = createInstanceConfigs()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.getInstanceStatus.mockReturnValue(mockStatus)
			instanceController.getInstanceConfigOfType.mockReturnValue(instanceConfigs['conn-1'])

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual({
				id: 'conn-1',
				label: 'My OBS',
				moduleId: 'obs-websocket',
				moduleVersionId: null,
				updatePolicy: 'stable',
				enabled: true,
				status: mockStatus,
				config: { host: 'localhost', port: 4455 },
			})
			// Secrets not included by default
			expect(res.body.data).not.toHaveProperty('secrets')
		})

		test('returns 404 for unknown connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.get('/api/v2/connections/v1/unknown-id')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(404)
			expect(res.body.error.code).toBe('NOT_FOUND')
		})
	})

	describe('GET /connections/tree', () => {
		test('returns the complete ordered collection hierarchy', async () => {
			const { app, instanceController, validToken } = createService()
			const configs = createConnectionConfigs()
			configs['conn-1'].sortOrder = 3
			configs['conn-2'].sortOrder = 0

			instanceController.getConnectionClientJson.mockReturnValue(configs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.connectionCollections.collectAllCollectionIds.mockReturnValue(new Set(['group-a', 'group-b']))
			Object.defineProperty(instanceController.connectionCollections, 'collectionData', {
				configurable: true,
				value: [
					{
						id: 'group-a',
						label: 'Main',
						sortOrder: 0,
						metaData: { enabled: true },
						children: [
							{
								id: 'group-b',
								label: 'Nested',
								sortOrder: 0,
								metaData: { enabled: false },
								children: [],
							},
						],
					},
				],
			})

			const res = await supertest(app)
				.get('/api/v2/connections/v1/tree')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data.connections.map((connection: { id: string }) => connection.id)).toEqual(['conn-1'])
			expect(res.body.data.collections).toHaveLength(1)
			expect(res.body.data.collections[0]).toMatchObject({
				id: 'group-a',
				label: 'Main',
				enabled: true,
			})
			expect(res.body.data.collections[0].connections.map((connection: { id: string }) => connection.id)).toEqual([
				'conn-2',
			])
			expect(res.body.data.collections[0].children[0]).toEqual({
				id: 'group-b',
				label: 'Nested',
				enabled: false,
				connections: [],
				children: [],
			})
			expect(res.body.data.connections[0]).not.toHaveProperty('sortOrder')
			expect(res.body.data.collections[0].connections[0]).not.toHaveProperty('collectionId')
		})
	})

	describe('PATCH /connections/move', () => {
		test('applies a bulk move and returns no content', async () => {
			const { app, instanceController, configStore, writeToken } = createService()
			const moves = [
				{ connectionId: 'conn-1', collectionId: 'group-a', position: 0 },
				{ connectionId: 'conn-2', collectionId: null, position: 0 },
			]

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.connectionCollections.doesCollectionIdExist.mockReturnValue(true)
			configStore.moveInstances.mockReturnValue({ ok: true })

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/move')
				.set('Authorization', `Bearer ${writeToken}`)
				.send({ moves })

			expect(res.status).toBe(204)
			expect(res.body).toEqual({})
			expect(configStore.moveInstances).toHaveBeenCalledWith(ModuleInstanceType.Connection, moves)
		})

		test('keeps the current collection when collectionId is omitted', async () => {
			const { app, instanceController, configStore, writeToken } = createService()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.connectionCollections.doesCollectionIdExist.mockReturnValue(true)
			configStore.moveInstances.mockReturnValue({ ok: true })

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/move')
				.set('Authorization', `Bearer ${writeToken}`)
				.send({ moves: [{ connectionId: 'conn-2', position: 0 }] })

			expect(res.status).toBe(204)
			expect(instanceController.connectionCollections.doesCollectionIdExist).toHaveBeenCalledWith('group-a')
			expect(configStore.moveInstances).toHaveBeenCalledWith(ModuleInstanceType.Connection, [
				{ connectionId: 'conn-2', collectionId: 'group-a', position: 0 },
			])
		})

		test('rejects moving the same connection twice', async () => {
			const { app, instanceController, configStore, writeToken } = createService()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.connectionCollections.doesCollectionIdExist.mockReturnValue(true)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/move')
				.set('Authorization', `Bearer ${writeToken}`)
				.send({
					moves: [
						{ connectionId: 'conn-1', collectionId: null, position: 0 },
						{ connectionId: 'conn-1', collectionId: 'group-a', position: 0 },
					],
				})

			expect(res.status).toBe(400)
			expect(res.body.error.details).toMatchObject({ operationIndex: 1, connectionId: 'conn-1' })
			expect(configStore.moveInstances).not.toHaveBeenCalled()
		})

		test('returns an indexed error when a position is out of range', async () => {
			const { app, instanceController, configStore, writeToken } = createService()
			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.connectionCollections.doesCollectionIdExist.mockReturnValue(true)
			configStore.moveInstances.mockReturnValue({
				ok: false,
				operationIndex: 0,
				reason: 'invalid_position',
				message: 'Position 4 is outside destination collection bounds (0 to 1)',
			})

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/move')
				.set('Authorization', `Bearer ${writeToken}`)
				.send({ moves: [{ connectionId: 'conn-1', collectionId: null, position: 4 }] })

			expect(res.status).toBe(400)
			expect(res.body.error.details).toEqual({ operationIndex: 0 })
		})
	})

	describe('POST /connections', () => {
		test('defaults disabled to false', () => {
			const parsed = ConnectionCreateBodySchema.parse({
				moduleId: 'obs-websocket',
				label: 'New OBS',
			})

			expect(parsed.disabled).toBe(false)
			expect(parsed.updatePolicy).toBe(InstanceVersionUpdatePolicy.Stable)
			expect(parsed.versionId).toBeNull()
		})

		test('creates a new connection', async () => {
			const { app, instanceController, validToken } = createService()

			const newConfig: InstanceConfig = {
				moduleInstanceType: ModuleInstanceType.Connection,
				moduleId: 'obs-websocket',
				moduleVersionId: 'v2.0.0',
				label: 'New OBS',
				config: {},
				secrets: {},
				isFirstInit: true,
				lastUpgradeIndex: 0,
				enabled: true,
				sortOrder: 2,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
			}

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.modules.getModuleManifest.mockReturnValue({} as any)
			instanceController.addConnectionWithLabel.mockReturnValue(['new-id', newConfig])
			instanceController.getInstanceConfigOfType.mockReturnValue(newConfig)
			instanceController.getConnectionClientJson.mockReturnValue({
				'new-id': {
					id: 'new-id',
					label: 'New OBS',
					moduleId: 'obs-websocket',
					moduleVersionId: 'v2.0.0',
					updatePolicy: InstanceVersionUpdatePolicy.Stable,
					enabled: true,
					sortOrder: 2,
					moduleType: ModuleInstanceType.Connection,
					hasRecordActionsHandler: false,
					collectionId: null,
				},
			})
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'New OBS',
					versionId: 'v2.0.0',
					updatePolicy: InstanceVersionUpdatePolicy.Manual,
				})

			expect(res.status).toBe(201)
			expect(res.headers.location).toBe('/api/v2/connections/v1/new-id')
			expect(res.body.data).toEqual({ id: 'new-id' })

			expect(instanceController.addConnectionWithLabel).toHaveBeenCalledTimes(1)
			expect(instanceController.addConnectionWithLabel).toHaveBeenCalledWith({ type: 'obs-websocket' }, 'New OBS', {
				versionId: 'v2.0.0',
				updatePolicy: InstanceVersionUpdatePolicy.Manual,
				disabled: false,
			})
		})

		test('returns a location under the prefix Companion is hosted at', async () => {
			const { app, instanceController, validToken } = createService()

			const newConfig: InstanceConfig = {
				moduleInstanceType: ModuleInstanceType.Connection,
				moduleId: 'obs-websocket',
				moduleVersionId: null,
				label: 'New OBS',
				config: {},
				secrets: {},
				isFirstInit: true,
				lastUpgradeIndex: 0,
				enabled: true,
				sortOrder: 2,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
			}

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.modules.getModuleManifest.mockReturnValue({} as any)
			instanceController.addConnectionWithLabel.mockReturnValue(['new-id', newConfig])

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.set('companion-custom-prefix', 'companion')
				.send({ moduleId: 'obs-websocket', label: 'New OBS' })

			expect(res.status).toBe(201)
			expect(res.headers.location).toBe('/companion/api/v2/connections/v1/new-id')
		})

		test('creates a connection for a store-known module that is not installed', async () => {
			const { app, instanceController, validToken } = createService()

			const newConfig: InstanceConfig = {
				moduleInstanceType: ModuleInstanceType.Connection,
				moduleId: 'bmd-atem',
				moduleVersionId: null,
				label: 'New ATEM',
				config: {},
				secrets: {},
				isFirstInit: true,
				lastUpgradeIndex: 0,
				enabled: true,
				sortOrder: 2,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
			}

			instanceController.modules.hasModule.mockReturnValue(false)
			instanceController.modulesStore.fetchModuleVersionInfo.mockResolvedValue({
				id: '1.0.0',
				releaseChannel: 'stable',
				releasedAt: 0,
				tarUrl: 'https://example.com/bmd-atem.tgz',
				tarSha: 'sha',
				deprecationReason: null,
				apiVersion: '1.12.0',
				helpUrl: null,
			})
			instanceController.addConnectionWithLabel.mockReturnValue(['new-id', newConfig])
			instanceController.getInstanceConfigOfType.mockReturnValue(newConfig)
			instanceController.getConnectionClientJson.mockReturnValue({
				'new-id': {
					id: 'new-id',
					label: 'New ATEM',
					moduleId: 'bmd-atem',
					moduleVersionId: null,
					updatePolicy: InstanceVersionUpdatePolicy.Stable,
					enabled: true,
					sortOrder: 2,
					moduleType: ModuleInstanceType.Connection,
					hasRecordActionsHandler: false,
					collectionId: null,
				},
			})
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'bmd-atem',
					label: 'New ATEM',
				})

			expect(res.status).toBe(201)
			expect(instanceController.modulesStore.fetchModuleVersionInfo).toHaveBeenCalledWith(
				ModuleInstanceType.Connection,
				'bmd-atem',
				null,
				true
			)
			expect(instanceController.addConnectionWithLabel).toHaveBeenCalledWith({ type: 'bmd-atem' }, 'New ATEM', {
				versionId: null,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
				disabled: false,
			})
		})

		test('creates a disabled connection', async () => {
			const { app, instanceController, validToken } = createService()

			const newConfig: InstanceConfig = {
				moduleInstanceType: ModuleInstanceType.Connection,
				moduleId: 'obs-websocket',
				moduleVersionId: null,
				label: 'New OBS',
				config: {},
				secrets: {},
				isFirstInit: true,
				lastUpgradeIndex: 0,
				enabled: false,
				sortOrder: 2,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
			}

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.addConnectionWithLabel.mockReturnValue(['new-id', newConfig])
			instanceController.getInstanceConfigOfType.mockReturnValue(newConfig)
			instanceController.getConnectionClientJson.mockReturnValue({
				'new-id': {
					id: 'new-id',
					label: 'New OBS',
					moduleId: 'obs-websocket',
					moduleVersionId: null,
					updatePolicy: InstanceVersionUpdatePolicy.Stable,
					enabled: false,
					sortOrder: 2,
					moduleType: ModuleInstanceType.Connection,
					hasRecordActionsHandler: false,
					collectionId: null,
				},
			})
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'New OBS',
					disabled: true,
				})

			expect(res.status).toBe(201)
			expect(instanceController.addConnectionWithLabel).toHaveBeenCalledWith({ type: 'obs-websocket' }, 'New OBS', {
				versionId: null,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
				disabled: true,
			})
		})

		test('returns 400 for invalid body', async () => {
			const { app, validToken } = createService()

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ invalid: true })

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
		})

		test('returns 400 for unknown module id', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.modules.hasModule.mockReturnValue(false)
			instanceController.modulesStore.fetchModuleVersionInfo.mockResolvedValue(null)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'nonexistent',
					label: 'test',
				})

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(res.body.error.message).toContain('nonexistent')
			expect(instanceController.addConnectionWithLabel).not.toHaveBeenCalled()
		})

		test('returns 400 for unknown version id', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.modules.getModuleManifest.mockReturnValue(undefined)
			instanceController.modulesStore.fetchModuleVersionInfo.mockResolvedValue(null)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'test',
					versionId: 'v99.0.0',
				})

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(res.body.error.message).toContain('v99.0.0')
			expect(instanceController.addConnectionWithLabel).not.toHaveBeenCalled()
		})

		test('creates a connection for a store version when a different version is installed', async () => {
			const { app, instanceController, validToken } = createService()

			const newConfig: InstanceConfig = {
				moduleInstanceType: ModuleInstanceType.Connection,
				moduleId: 'bmd-atem',
				moduleVersionId: '4.3.1',
				label: 'New ATEM',
				config: {},
				secrets: {},
				isFirstInit: true,
				lastUpgradeIndex: 0,
				enabled: true,
				sortOrder: 2,
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
			}

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.modules.getModuleManifest.mockReturnValue(undefined)
			instanceController.modulesStore.fetchModuleVersionInfo.mockResolvedValue({
				id: '4.3.1',
				releaseChannel: 'stable',
				releasedAt: 0,
				tarUrl: 'https://example.com/bmd-atem.tgz',
				tarSha: 'sha',
				deprecationReason: null,
				apiVersion: '1.12.0',
				helpUrl: null,
			})
			instanceController.addConnectionWithLabel.mockReturnValue(['new-id', newConfig])
			instanceController.getInstanceConfigOfType.mockReturnValue(newConfig)
			instanceController.getConnectionClientJson.mockReturnValue({
				'new-id': {
					id: 'new-id',
					label: 'New ATEM',
					moduleId: 'bmd-atem',
					moduleVersionId: '4.3.1',
					updatePolicy: InstanceVersionUpdatePolicy.Stable,
					enabled: true,
					sortOrder: 2,
					moduleType: ModuleInstanceType.Connection,
					hasRecordActionsHandler: false,
					collectionId: null,
				},
			})
			instanceController.getInstanceStatus.mockReturnValue(undefined)

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'bmd-atem',
					label: 'New ATEM',
					versionId: '4.3.1',
				})

			expect(res.status).toBe(201)
			expect(instanceController.modulesStore.fetchModuleVersionInfo).toHaveBeenCalledWith(
				ModuleInstanceType.Connection,
				'bmd-atem',
				'4.3.1',
				true
			)
			expect(instanceController.addConnectionWithLabel).toHaveBeenCalledWith({ type: 'bmd-atem' }, 'New ATEM', {
				versionId: '4.3.1',
				updatePolicy: InstanceVersionUpdatePolicy.Stable,
				disabled: false,
			})
		})

		test('returns 400 for empty version id', async () => {
			const { app, instanceController, validToken } = createService()

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'test',
					versionId: '',
				})

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(instanceController.addConnectionWithLabel).not.toHaveBeenCalled()
			expect(instanceController.modulesStore.fetchModuleVersionInfo).not.toHaveBeenCalled()
		})

		test('returns 400 when addConnectionWithLabel refuses', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.addConnectionWithLabel.mockImplementation(() => {
				throw new UserError('conflict', 'Label already in use')
			})

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'test',
				})

			expect(res.status).toBe(400)
			expect(res.body.error.message).toBe('Label already in use')
		})

		test('returns 500 when addConnectionWithLabel fails unexpectedly', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.modules.hasModule.mockReturnValue(true)
			instanceController.addConnectionWithLabel.mockImplementation(() => {
				throw new Error('Cannot read properties of undefined')
			})

			const res = await supertest(app)
				.post('/api/v2/connections/v1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({
					moduleId: 'obs-websocket',
					label: 'test',
				})

			expect(res.status).toBe(500)
			expect(res.body.error.code).toBe('INTERNAL_ERROR')
		})
	})

	describe('PATCH /connections/:connectionId', () => {
		test('updates connection label', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].label = 'Renamed OBS'
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(mockStatus)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ label: 'Renamed OBS' })

			expect(res.status).toBe(200)
			expect(res.body.data.label).toBe('Renamed OBS')
			// Secrets not echoed back when not part of the update
			expect(res.body.data).not.toHaveProperty('secrets')

			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: 'Renamed OBS',
					enabled: null,
					config: null,
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('updates connection disabled state', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].enabled = false
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ disabled: true })

			expect(res.status).toBe(200)
			expect(res.body.data.enabled).toBe(false)
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: null,
					enabled: false,
					config: null,
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('updates connection disabled state to false', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-2'].enabled = true
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-2'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-2')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ disabled: false })

			expect(res.status).toBe(200)
			expect(res.body.data.enabled).toBe(true)
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-2',
				{
					label: null,
					enabled: true,
					config: null,
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('updates connection version', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.modules.getModuleManifest.mockReturnValue({} as any)
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })
			instanceController.setModuleVersionAndActivate.mockReturnValue(true)

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].moduleVersionId = 'v2.0.0'
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ versionId: 'v2.0.0' })

			expect(res.status).toBe(200)
			expect(res.body.data.moduleVersionId).toBe('v2.0.0')
			expect(instanceController.modules.getModuleManifest).toHaveBeenCalledWith(
				ModuleInstanceType.Connection,
				'obs-websocket',
				'v2.0.0'
			)
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: null,
					enabled: null,
					config: null,
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
			expect(instanceController.setModuleVersionAndActivate).toHaveBeenCalledWith('conn-1', 'v2.0.0', null)
		})

		test('updates connection version before validating config', async () => {
			const { app, instanceController, validToken } = createService()
			const callOrder: string[] = []

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.modules.getModuleManifest.mockReturnValue({} as any)
			instanceController.setModuleVersionAndActivate.mockImplementation(() => {
				callOrder.push('version')
				return true
			})

			const mockInstance = {
				requestConfigFields: async () => {
					callOrder.push('config-fields')
					return [{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' }]
				},
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].moduleVersionId = 'v2.0.0'
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ versionId: 'v2.0.0', config: { host: 'localhost' } })

			expect(res.status).toBe(200)
			expect(callOrder).toEqual(['version', 'config-fields'])
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: null,
					enabled: null,
					config: { host: 'localhost' },
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('updates connection version to latest stable', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })
			instanceController.setModuleVersionAndActivate.mockReturnValue(true)

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].moduleVersionId = null
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ versionId: null })

			expect(res.status).toBe(200)
			expect(res.body.data.moduleVersionId).toBeNull()
			expect(instanceController.modules.getModuleManifest).not.toHaveBeenCalled()
			expect(instanceController.setModuleVersionAndActivate).toHaveBeenCalledWith('conn-1', null, null)
		})

		test('returns 400 for unknown connection version', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.modules.getModuleManifest.mockReturnValue(undefined)
			instanceController.modulesStore.fetchModuleVersionInfo.mockResolvedValue(null)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ versionId: 'v99.0.0' })

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(res.body.error.message).toContain('v99.0.0')
			expect(instanceController.setConnectionLabelAndConfig).not.toHaveBeenCalled()
			expect(instanceController.setModuleVersionAndActivate).not.toHaveBeenCalled()
		})

		test('returns 400 for empty connection version', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ versionId: '' })

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(instanceController.modules.getModuleManifest).not.toHaveBeenCalled()
			expect(instanceController.setConnectionLabelAndConfig).not.toHaveBeenCalled()
			expect(instanceController.setModuleVersionAndActivate).not.toHaveBeenCalled()
		})

		test('returns 404 for unknown connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/unknown-id')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ label: 'test' })

			expect(res.status).toBe(404)
		})

		test('returns 400 when setConnectionLabelAndConfig fails', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: false, message: 'duplicate label' })

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ label: 'duplicate' })

			expect(res.status).toBe(400)
			expect(res.body.error.message).toBe('duplicate label')
		})

		test('returns 400 for invalid body', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ disabled: 'not-a-boolean' })

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
		})

		test('validates config keys against module field definitions', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' },
					{ id: 'port', type: 'number' as const, label: 'Port', default: 4455, min: 1, max: 65535 },
					{ id: 'password', type: 'secret-text' as const, label: 'Password' },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { host: 'localhost', port: 99999 } })

			expect(res.status).toBe(400)
			expect(res.body.error.code).toBe('BAD_REQUEST')
			expect(res.body.error.details['config.port']).toBeDefined()
		})

		test('rejects config field that should be in secrets', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' },
					{ id: 'password', type: 'secret-text' as const, label: 'Password' },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { password: 'secret123' } })

			expect(res.status).toBe(400)
			expect(res.body.error.details['config.password']).toContain('secret')
		})

		test('rejects a value for a button, which has none', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' },
					{
						id: 'rescan',
						type: 'button' as const,
						label: 'Rescan',
						disabledWhileDirty: false,
						pressState: 'unavailable' as const,
					},
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { host: 'localhost', rescan: true } })

			expect(res.status).toBe(400)
			expect(res.body.error.details['config.rescan']).toContain('button')
			expect(instanceController.setConnectionLabelAndConfig).not.toHaveBeenCalled()
		})

		test('rejects secrets field that should be in config', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' },
					{ id: 'password', type: 'secret-text' as const, label: 'Password' },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ secrets: { host: 'localhost' } })

			expect(res.status).toBe(400)
			expect(res.body.error.details['secrets.host']).toContain('not a secret')
		})

		test('rejects unknown config keys', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' }],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { nonexistent: 'value' } })

			expect(res.status).toBe(400)
			expect(res.body.error.details['config.nonexistent']).toContain('Unknown')
		})

		test('passes valid config through to setConnectionLabelAndConfig', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: '' },
					{ id: 'port', type: 'number' as const, label: 'Port', default: 4455, min: 1, max: 65535 },
					{ id: 'password', type: 'secret-text' as const, label: 'Password' },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(mockStatus)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { host: 'localhost', port: 4455 }, secrets: { password: 'abc' } })

			expect(res.status).toBe(200)
			// Secrets echoed back because they were part of the update
			expect(res.body.data.secrets).toEqual({ password: 'secret123' })
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: null,
					enabled: null,
					config: { host: 'localhost', port: 4455 },
					secrets: { password: 'abc' },
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('clears a config field by sending null (reset to default)', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'host', type: 'textinput' as const, label: 'Host', default: 'localhost' },
					{ id: 'port', type: 'number' as const, label: 'Port', default: 4455, min: 1, max: 65535 },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(undefined)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { host: null } })

			expect(res.status).toBe(200)
			expect(instanceController.setConnectionLabelAndConfig).toHaveBeenCalledWith(
				'conn-1',
				{
					label: null,
					enabled: null,
					config: { host: null },
					secrets: null,
					updatePolicy: null,
					upgradeIndex: null,
				},
				{ patchConfig: true, patchSecrets: true }
			)
		})

		test('returns 409 when patching config but connection is not running', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.processManager.getConnectionChild.mockReturnValue(null as any)

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ config: { anything: 'goes' } })

			expect(res.status).toBe(409)
			expect(res.body.error.code).toBe('CONFLICT')
			expect(instanceController.setConnectionLabelAndConfig).not.toHaveBeenCalled()
		})

		test('allows non-config patches when connection is not running', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValueOnce(createConnectionConfigs())
			instanceController.setConnectionLabelAndConfig.mockReturnValue({ ok: true })

			const updatedConfigs = createConnectionConfigs()
			updatedConfigs['conn-1'].label = 'New Label'
			instanceController.getConnectionClientJson.mockReturnValueOnce(updatedConfigs)
			instanceController.getInstanceStatus.mockReturnValue(mockStatus)
			instanceController.getInstanceConfigOfType.mockReturnValue(createInstanceConfigs()['conn-1'])

			const res = await supertest(app)
				.patch('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send({ label: 'New Label', disabled: true })

			expect(res.status).toBe(200)
		})
	})

	describe('GET /connections/:connectionId/config-fields', () => {
		test('returns config field definitions for a running connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{
						id: 'host',
						type: 'textinput' as const,
						label: 'Host',
						default: 'localhost',
						placeholder: 'IP or hostname',
						isVisible: true,
					},
					{ id: 'port', type: 'number' as const, label: 'Port', default: 4455, min: 1, max: 65535, step: 1 },
					{
						id: 'protocol',
						type: 'dropdown' as const,
						label: 'Protocol',
						default: 'ws',
						choices: [
							{ id: 'ws', label: 'WebSocket' },
							{ id: 'wss', label: 'WebSocket Secure' },
						],
					},
					{ id: 'password', type: 'secret-text' as const, label: 'Password' },
					{ id: 'info', type: 'static-text' as const, label: 'Info', value: 'Some info text' },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual([
				{
					id: 'host',
					type: 'text',
					label: 'Host',
					description: null,
					tooltip: null,
					visibleWhen: null,
					default: 'localhost',
					multiline: false,
					placeholder: 'IP or hostname',
					minLength: null,
					pattern: null,
				},
				{
					id: 'port',
					type: 'number',
					label: 'Port',
					description: null,
					tooltip: null,
					visibleWhen: null,
					default: 4455,
					min: 1,
					max: 65535,
					step: 1,
					integer: false,
					clampToRange: false,
					allowAuto: false,
				},
				{
					id: 'protocol',
					type: 'select',
					label: 'Protocol',
					description: null,
					tooltip: null,
					visibleWhen: null,
					default: 'ws',
					choices: [
						{ value: 'ws', label: 'WebSocket', disabled: false },
						{ value: 'wss', label: 'WebSocket Secure', disabled: false },
					],
					dynamicChoices: false,
					allowCustomValues: false,
					customValuePattern: null,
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
					id: 'info',
					type: 'staticText',
					label: 'Info',
					description: null,
					tooltip: null,
					visibleWhen: null,
					text: 'Some info text',
				},
			])
		})

		test.each([
			['legacy', translateLegacyConnectionConfigFields],
			['current', translateConnectionConfigFields],
		])('sanitises loosely typed fields from %s modules', async (_name, translate) => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			// Shapes seen in generic-http and generic-tcp-udp
			const rawFields: any[] = [
				{ id: 'warning', type: 'static-text', value: 'Use at your own risk' },
				{ id: 'port', type: 'textinput', label: 'Target Port', default: 7000 },
				{
					id: 'rejectUnauthorized',
					type: 'dropdown',
					label: 'Unauthorized Certificates',
					default: true,
					choices: [
						{ id: true, label: 'Reject' },
						{ id: false, label: 'Accept' },
					],
				},
			]
			const mockInstance = {
				requestConfigFields: async () => translate(rawFields),
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject([
				{ id: 'warning', type: 'staticText', label: '', text: 'Use at your own risk' },
				{ id: 'port', type: 'text', label: 'Target Port', default: '7000' },
				{
					id: 'rejectUnauthorized',
					type: 'select',
					label: 'Unauthorized Certificates',
					// Stored as-is in the config, so must be reported as-is
					default: true,
					choices: [
						{ value: true, label: 'Reject' },
						{ value: false, label: 'Accept' },
					],
				},
			])
		})

		test('leaves out the defaults a legacy module did not give, rather than failing', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const rawFields: any[] = [
				{ id: 'port', type: 'number', label: 'Port', min: 1, max: 65535 },
				{ id: 'tally', type: 'checkbox', label: 'Tally' },
				{ id: 'colour', type: 'colorpicker', label: 'Colour' },
				{ id: 'mode', type: 'dropdown', label: 'Mode', choices: [{ id: 'a', label: 'A' }] },
				{ id: 'inputs', type: 'multidropdown', label: 'Inputs', choices: [{ id: 1, label: 'One' }] },
			]
			const mockInstance = {
				requestConfigFields: async () => translateLegacyConnectionConfigFields(rawFields),
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data.map((f: any) => f.type)).toEqual(['number', 'boolean', 'color', 'select', 'multiSelect'])
			for (const field of res.body.data) expect(field).not.toHaveProperty('default')
		})

		test('reports a dynamic dropdown of a current module as waiting, without its declared choices', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () =>
					translateConnectionConfigFields([
						{
							id: 'device',
							type: 'dropdown',
							label: 'Device',
							width: 6,
							default: '',
							choices: [{ id: 'ignored', label: 'Ignored' }],
							dynamicChoices: true,
						},
					]),
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject([
				{ id: 'device', type: 'select', choices: [], dynamicChoices: true, allowCustomValues: true },
			])
		})

		test('reports a button of a current module, without the state of the config panel session', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () =>
					translateConnectionConfigFields([
						{
							id: 'refresh',
							type: 'button',
							label: 'Refresh',
							tooltip: 'Read from the device',
							disabledWhileDirty: true,
						},
						{ id: 'rescan', type: 'button', label: 'Rescan' },
					]),
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject([
				{ id: 'refresh', type: 'button', label: 'Refresh', tooltip: 'Read from the device', disabledWhileDirty: true },
				{ id: 'rescan', type: 'button', label: 'Rescan', disabledWhileDirty: false },
			])
			for (const field of res.body.data) expect(field).not.toHaveProperty('pressState')
		})

		test('reports a tls-trust field, without an untrusted certificate', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const [field] = translateConnectionConfigFields([{ id: 'tlsTrust', type: 'tls-trust', label: 'TLS certificate' }])
			const mockInstance = {
				// Even if a field were given with a certificate, it is left out
				requestConfigFields: async () => [
					{
						...field,
						untrustedCertificate: {
							host: '10.0.0.1',
							port: 443,
							publicKey: 'a'.repeat(64),
							fingerprint: 'b'.repeat(64),
							reason: 'self-signed',
						},
					},
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject([
				{ id: 'tlsTrust', type: 'tlsTrust', label: 'TLS certificate', default: { mode: 'verify' } },
			])
			expect(res.body.data[0]).not.toHaveProperty('untrustedCertificate')
		})

		test('returns a null number default', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const mockInstance = {
				requestConfigFields: async () => [
					{ id: 'fps', type: 'number', label: 'FPS', default: null, min: 1, max: 60, allowNull: true },
				],
			}
			instanceController.processManager.getConnectionChild.mockReturnValue(mockInstance as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toMatchObject([
				{ id: 'fps', type: 'number', label: 'FPS', default: null, min: 1, max: 60, allowAuto: true },
			])
		})

		test('returns 409 when connection is not running', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.processManager.getConnectionChild.mockReturnValue(null as any)

			const res = await supertest(app)
				.get('/api/v2/connections/v1/conn-1/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(409)
		})

		test('returns 404 for unknown connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.get('/api/v2/connections/v1/unknown-id/config-fields')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(404)
		})
	})

	describe('DELETE /connections/:connectionId', () => {
		test('deletes a connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.removeConnection.mockResolvedValue(undefined)

			const res = await supertest(app)
				.delete('/api/v2/connections/v1/conn-1')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(204)
			expect(instanceController.removeConnection).toHaveBeenCalledWith('conn-1')
		})

		test('returns 404 for unknown connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.delete('/api/v2/connections/v1/unknown-id')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(404)
		})
	})

	describe('POST /connections/:connectionId/restart', () => {
		test('triggers restart for existing enabled connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.restartConnection.mockReturnValue(true)

			const res = await supertest(app)
				.post('/api/v2/connections/v1/conn-1/restart')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(200)
			expect(res.body.data).toEqual({ id: 'conn-1', message: 'Restart triggered' })
			expect(instanceController.restartConnection).toHaveBeenCalledWith('conn-1')
		})

		test('returns 409 for inactive connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())
			instanceController.restartConnection.mockReturnValue(false)

			const res = await supertest(app)
				.post('/api/v2/connections/v1/conn-2/restart')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(409)
			expect(res.body.error.code).toBe('CONFLICT')
		})

		test('returns 404 for unknown connection', async () => {
			const { app, instanceController, validToken } = createService()

			instanceController.getConnectionClientJson.mockReturnValue(createConnectionConfigs())

			const res = await supertest(app)
				.post('/api/v2/connections/v1/unknown-id/restart')
				.set('Authorization', `Bearer ${validToken}`)
				.send()

			expect(res.status).toBe(404)
		})
	})
})
