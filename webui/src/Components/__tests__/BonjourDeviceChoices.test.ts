import { describe, expect, it } from 'vitest'
import type { ClientBonjourService } from '@companion-app/shared/Model/Common.js'
import type { BonjourDeviceServiceValue } from '@companion-app/shared/Model/Options.js'
import { buildBonjourDeviceChoices, type BonjourDeviceFieldOptions } from '../BonjourDeviceChoices.js'

function makeService(fqdn: string, extra: Partial<ClientBonjourService> = {}): ClientBonjourService {
	return {
		subId: 'sub',
		fqdn,
		name: fqdn.split('.')[0],
		hostname: 'device.local',
		type: 'oca',
		protocol: 'tcp',
		queryIndex: 0,
		port: 65000,
		addresses: ['10.0.0.1'],
		txt: {},
		...extra,
	}
}

function toValue(svc: ClientBonjourService): BonjourDeviceServiceValue {
	return {
		name: svc.name,
		fqdn: svc.fqdn,
		hostname: svc.hostname,
		type: svc.type,
		protocol: svc.protocol,
		host: svc.addresses[0],
		port: svc.port,
		txt: svc.txt,
	}
}

function serviceOptions(extra: Partial<BonjourDeviceFieldOptions> = {}): BonjourDeviceFieldOptions {
	return { valueFormat: 'service', identityExpression: undefined, labelExpression: undefined, ...extra }
}

const tcp = makeService('Studio._oca._tcp.local', { protocol: 'tcp', queryIndex: 0 })
const udp = makeService('Studio._oca._udp.local', { protocol: 'udp', queryIndex: 1 })

describe('buildBonjourDeviceChoices', () => {
	describe("valueFormat 'service'", () => {
		it('gives each service its own choice by default, even at the same host:port', () => {
			const result = buildBonjourDeviceChoices([udp, tcp], null, serviceOptions())

			expect(result.choices).toEqual([
				{ id: '', label: 'Manual' },
				{ id: 'service:Studio._oca._tcp.local', label: 'Studio (10.0.0.1:65000)' },
				{ id: 'service:Studio._oca._udp.local', label: 'Studio (10.0.0.1:65000)' },
			])
			expect(result.selectedId).toBe('')
			expect(result.values.get('service:Studio._oca._udp.local')).toEqual(toValue(udp))
		})

		it('dedupes by the identity expression, preferring the first query', () => {
			// Discovered in the other order, the tcp query is still first in the manifest
			const result = buildBonjourDeviceChoices(
				[udp, tcp],
				null,
				serviceOptions({ identityExpression: '$(service:name)' })
			)

			expect(result.choices).toEqual([
				{ id: '', label: 'Manual' },
				{ id: 'service:Studio', label: 'Studio (10.0.0.1:65000)' },
			])
			expect(result.values.get('service:Studio')).toEqual(toValue(tcp))
		})

		it('uses the first address of a service', () => {
			const svc = makeService('Cam._oca._tcp.local', { addresses: ['10.0.0.5', '10.0.0.6'] })
			const result = buildBonjourDeviceChoices([svc], null, serviceOptions())

			expect(result.choices.map((c) => c.label)).toEqual(['Manual', 'Cam (10.0.0.5:65000)'])
		})

		it('skips a service with no address', () => {
			const svc = makeService('Cam._oca._tcp.local', { addresses: [] })
			expect(buildBonjourDeviceChoices([svc], null, serviceOptions()).choices).toHaveLength(1)
		})

		it('labels choices with the label expression, which can read the txt record', () => {
			const svc = makeService('Cam._oca._tcp.local', { txt: { model: 'X1' } })
			const result = buildBonjourDeviceChoices(
				[svc],
				null,
				serviceOptions({ labelExpression: '`${$(service:name)} - ${$(service:txt).model} on ${$(service:hostname)}`' })
			)

			expect(result.choices[1].label).toBe('Cam - X1 on device.local')
		})

		it('falls back to the default when an expression is invalid or fails', () => {
			const result = buildBonjourDeviceChoices(
				[tcp],
				null,
				serviceOptions({ identityExpression: '$(other:thing)', labelExpression: '((' })
			)

			expect(result.choices[1]).toEqual({ id: 'service:Studio._oca._tcp.local', label: 'Studio (10.0.0.1:65000)' })
		})

		it('selects the choice of the saved service, ignoring a changed txt record', () => {
			const saved = { ...toValue(udp), txt: { firmware: '1' } }
			const result = buildBonjourDeviceChoices([tcp, { ...udp, txt: { firmware: '2' } }], saved, serviceOptions())

			expect(result.selectedId).toBe('service:Studio._oca._udp.local')
			expect(result.choices).toHaveLength(3)
		})

		it('selects the saved service while it still advertises the saved address, even not first', () => {
			const saved = toValue(udp)
			const result = buildBonjourDeviceChoices(
				[{ ...udp, addresses: ['10.0.0.9', '10.0.0.1'] }],
				saved,
				serviceOptions()
			)

			expect(result.selectedId).toBe('service:Studio._oca._udp.local')
			expect(result.choices).toHaveLength(2)
		})

		it('selects the saved service at an address from a later query with the same identity', () => {
			const ipv4 = makeService('Studio._oca._tcp.local', { queryIndex: 0 })
			const ipv6 = makeService('Studio._oca._tcp.local', { queryIndex: 1, addresses: ['fe80::1'] })
			const result = buildBonjourDeviceChoices([ipv4, ipv6], toValue(ipv6), serviceOptions())

			expect(result.selectedId).toBe('service:Studio._oca._tcp.local')
			expect(result.choices).toHaveLength(2)
			expect(result.values.get('service:Studio._oca._tcp.local')).toEqual(toValue(ipv4))
		})

		it('shows the saved service as unavailable when it is not discovered, or is at another address', () => {
			const saved = toValue(udp)
			for (const services of [[tcp], [{ ...udp, addresses: ['10.0.0.9'] }]]) {
				const result = buildBonjourDeviceChoices(services, saved, serviceOptions())

				expect(result.selectedId).toBe('unavailable')
				expect(result.choices.at(-1)).toEqual({ id: 'unavailable', label: '*Unavailable* (Studio (10.0.0.1:65000))' })
				expect(result.values.get('unavailable')).toBe(saved)
			}
		})

		it('matches a value converted from host:port by its address, type and protocol', () => {
			const converted: BonjourDeviceServiceValue = {
				name: '10.0.0.1:65000',
				fqdn: null,
				hostname: null,
				type: 'oca',
				protocol: 'udp',
				host: '10.0.0.1',
				port: 65000,
				txt: {},
			}

			expect(buildBonjourDeviceChoices([tcp, udp], converted, serviceOptions()).selectedId).toBe(
				'service:Studio._oca._udp.local'
			)
			expect(buildBonjourDeviceChoices([tcp], converted, serviceOptions()).selectedId).toBe('unavailable')
		})
	})

	describe("valueFormat 'address'", () => {
		it('dedupes by host:port and selects by the address', () => {
			const result = buildBonjourDeviceChoices([tcp, udp], '10.0.0.1:65000', serviceOptions({ valueFormat: 'address' }))

			expect(result.choices).toEqual([
				{ id: '', label: 'Manual' },
				{ id: '10.0.0.1:65000', label: 'Studio (10.0.0.1:65000)' },
			])
			expect(result.selectedId).toBe('10.0.0.1:65000')
			expect(result.values.get('10.0.0.1:65000')).toBe('10.0.0.1:65000')
		})

		it('shows an address which is not discovered as unavailable', () => {
			const result = buildBonjourDeviceChoices([], '10.0.0.2:80', serviceOptions({ valueFormat: 'address' }))

			expect(result.selectedId).toBe('unavailable')
			expect(result.choices.at(-1)).toEqual({ id: 'unavailable', label: '*Unavailable* (10.0.0.2:80)' })
		})
	})
})
