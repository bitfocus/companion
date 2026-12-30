import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserConfigKeyChange, UserConfigModel } from '@companion-app/shared/Model/UserConfigModel.js'
import type { DataUserConfig } from '../../lib/Data/UserConfig.js'
import type { LinkController } from '../../lib/Link/Controller.js'
import type { AppInfo } from '../../lib/Registry.js'
import { ServiceMdnsAdvertise } from '../../lib/Service/MdnsAdvertise.js'
import type { SatelliteTrustStore } from '../../lib/Service/Satellite/SatelliteTrustStore.js'

// The real Bonjour opens mdns sockets, so record what is published instead
const hoisted = vi.hoisted(() => ({ instances: [] as any[] }))

vi.mock('@julusian/bonjour-service', async () => {
	const { vi } = await import('vitest')
	const { EventEmitter } = await import('node:events')
	class Bonjour {
		publish = vi.fn(() => new EventEmitter())
		unpublishAll = vi.fn()
		destroy = vi.fn()
		constructor(
			_opts: unknown,
			readonly errorCallback: (err: unknown) => void
		) {
			hoisted.instances.push(this)
		}
	}
	return { Bonjour }
})

function createService(config: Partial<UserConfigModel>) {
	const values: Partial<UserConfigModel> = { mdns_announcements_enabled: true, installName: 'Studio', ...config }
	const userconfig = { getKey: (key: keyof UserConfigModel) => values[key] } as unknown as DataUserConfig
	let listening = true
	const link = Object.assign(new EventEmitter(), {
		id: 'self-link-id',
		isTransportConnected: (transportId: string) =>
			transportId === 'direct-server' && !!values.link_direct_enabled && listening,
	})
	const satelliteTrust = Object.assign(new EventEmitter(), {
		serverKeyPair: { publicKey: Buffer.alloc(32, 1), secretKey: Buffer.alloc(32) },
	})
	const service = new ServiceMdnsAdvertise(
		userconfig,
		{ machineId: 'machine', appVersion: '5.2.0' } as AppInfo,
		link as unknown as LinkController,
		satelliteTrust as unknown as SatelliteTrustStore
	)

	return {
		service,
		link,
		satelliteTrust,
		set(change: UserConfigKeyChange) {
			Object.assign(values, { [change.key]: change.value })
			service.updateUserConfig(change)
		},
		setListening(value: boolean) {
			listening = value
			link.emit('transportStates')
		},
		/** The services published by the current Bonjour instance */
		published: () => hoisted.instances.at(-1)?.publish.mock.calls.map(([svc]: any[]) => svc) ?? [],
	}
}

describe('ServiceMdnsAdvertise', () => {
	beforeEach(() => {
		hoisted.instances.length = 0
		vi.useRealTimers()
	})

	it('announces the port accepting direct Link connections, with the Link protocol versions', () => {
		const ctx = createService({ link_direct_enabled: true, link_direct_port: 1234 })

		expect(ctx.published()).toContainEqual(
			expect.objectContaining({
				name: 'Studio',
				type: 'comp-link-ws',
				protocol: 'tcp',
				port: 1234,
				txt: expect.objectContaining({
					version: '5.2.0',
					protocolVersions: expect.any(String),
					linkId: 'self-link-id',
				}),
			})
		)
	})

	it('keeps service types within the 15 characters RFC 6763 allows, except the legacy ones', () => {
		const ctx = createService({ link_direct_enabled: true, link_direct_port: 1234 })

		const types = ctx
			.published()
			.filter((svc: any) => !svc.allowInvalidType)
			.map((svc: any) => svc.type as string)
		expect(types).toHaveLength(3)
		for (const type of types) expect(type.length).toBeLessThanOrEqual(15)
	})

	it('does not announce direct Link connections while they are switched off', () => {
		const ctx = createService({ link_direct_enabled: false, link_direct_port: 1234 })

		expect(ctx.published().map((svc: any) => [svc.type, svc.port, svc.allowInvalidType])).toEqual([
			['comp-sat-tcp', 16622, false],
			['companion-satellite-tcp', 16622, true],
			['comp-sat-ws', 16623, false],
			['companion-satellite-ws', 16623, true],
		])
	})

	it('announces again when direct Link connections are switched on, or their port changes', async () => {
		vi.useFakeTimers()
		const ctx = createService({ link_direct_enabled: false, link_direct_port: 1234 })

		ctx.set({ key: 'link_direct_enabled', value: true })
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published()).toContainEqual(expect.objectContaining({ type: 'comp-link-ws', port: 1234 }))

		ctx.set({ key: 'link_direct_port', value: 4321 })
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published()).toContainEqual(expect.objectContaining({ type: 'comp-link-ws', port: 4321 }))
		expect(hoisted.instances.at(-2).unpublishAll).toHaveBeenCalled()
	})

	it('announces again with the new Link id when it is regenerated', async () => {
		vi.useFakeTimers()
		const ctx = createService({ link_direct_enabled: true, link_direct_port: 1234 })

		ctx.link.id = 'new-link-id'
		ctx.link.emit('self')
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published()).toContainEqual(
			expect.objectContaining({ type: 'comp-link-ws', txt: expect.objectContaining({ linkId: 'new-link-id' }) })
		)
	})

	it("announces Companion's satellite key with the satellite services, and again when it is regenerated", async () => {
		vi.useFakeTimers()
		const ctx = createService({})
		for (const type of ['comp-sat-tcp', 'comp-sat-ws']) {
			expect(ctx.published()).toContainEqual(
				expect.objectContaining({ type, txt: expect.objectContaining({ publicKey: '01'.repeat(32) }) })
			)
		}

		ctx.satelliteTrust.serverKeyPair = { publicKey: Buffer.alloc(32, 2), secretKey: Buffer.alloc(32) }
		ctx.satelliteTrust.emit('serverKey')
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published()).toContainEqual(
			expect.objectContaining({ type: 'comp-sat-tcp', txt: expect.objectContaining({ publicKey: '02'.repeat(32) }) })
		)
	})

	it('does not announce again when other Link info changes, eg the warning about a shared Link id', async () => {
		vi.useFakeTimers()
		createService({ link_direct_enabled: true, link_direct_port: 1234 }).link.emit('self')
		await vi.advanceTimersByTimeAsync(100)
		expect(hoisted.instances).toHaveLength(1)
	})

	it('announces direct Link connections only while they are listened for, eg not while the port is in use', async () => {
		vi.useFakeTimers()
		const ctx = createService({ link_direct_enabled: true, link_direct_port: 1234 })

		ctx.setListening(false)
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published().map((svc: any) => svc.type)).not.toContain('comp-link-ws')

		ctx.setListening(true)
		await vi.advanceTimersByTimeAsync(100)
		expect(ctx.published()).toContainEqual(expect.objectContaining({ type: 'comp-link-ws' }))
	})

	it('logs when a name is in use on the network, and is advertised under another', () => {
		const ctx = createService({ link_direct_enabled: false })
		const warn = vi.spyOn((ctx.service as any).logger, 'warn')

		const bonjour = hoisted.instances.at(-1)
		const satTcp = bonjour.publish.mock.calls.findIndex(([svc]: any[]) => svc.type === 'comp-sat-tcp')
		bonjour.publish.mock.results[satTcp].value.emit('rename', 'Studio (2)')

		expect(warn).toHaveBeenCalledWith(
			'"Studio" is in use on the network, so comp-sat-tcp is advertised as "Studio (2)"'
		)
	})

	it('logs mDNS errors rather than throwing them', () => {
		const ctx = createService({})
		const warn = vi.spyOn((ctx.service as any).logger, 'warn')

		hoisted.instances.at(-1).errorCallback(new Error('send failed'))

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('send failed'))
	})
})
