import { describe, expect, it } from 'vitest'
import type { SomeCompanionInputField, UntrustedCertificate } from '@companion-app/shared/Model/Options.js'
import { translateConnectionConfigFields } from '../../../lib/Instance/Connection/Thread/ConfigFields.js'
import {
	applyUntrustedCertificates,
	UntrustedCertificateReports,
} from '../../../lib/Instance/Connection/UntrustedCertificates.js'

const fields: SomeCompanionInputField[] = translateConnectionConfigFields([
	{ id: 'host', type: 'textinput', label: 'Host' },
	{ id: 'tlsTrust', type: 'tls-trust', label: 'TLS certificate' },
	{ id: 'otherTrust', type: 'tls-trust', label: 'Other certificate' },
])

const certificate: UntrustedCertificate = {
	host: '10.0.0.1',
	port: 443,
	publicKey: 'a'.repeat(64),
	fingerprint: 'b'.repeat(64),
	reason: 'self-signed',
}

describe('UntrustedCertificateReports', () => {
	it('keeps a report for a tls-trust field, until it is cleared', () => {
		const reports = new UntrustedCertificateReports()

		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate })).toEqual({ type: 'reported', certificate })
		expect(reports.certificates).toEqual(new Map([['tlsTrust', certificate]]))

		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate: null })).toEqual({ type: 'cleared' })
		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate: null })).toEqual({ type: 'unchanged' })
		expect(reports.certificates.size).toBe(0)
	})

	it('rejects a report for another kind of field, or without static fields', () => {
		const reports = new UntrustedCertificateReports()

		expect(reports.report(fields, { fieldId: 'host', certificate })).toMatchObject({ type: 'rejected' })
		expect(reports.report(fields, { fieldId: 'missing', certificate })).toMatchObject({ type: 'rejected' })
		expect(reports.report(null, { fieldId: 'tlsTrust', certificate })).toMatchObject({ type: 'rejected' })
		expect(reports.certificates.size).toBe(0)
	})

	it('rejects a malformed certificate', () => {
		const reports = new UntrustedCertificateReports()

		const malformed = { ...certificate, publicKey: 'not-hex', reason: 'unknown' } as any
		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate: malformed })).toMatchObject({
			type: 'rejected',
		})
		expect(reports.certificates.size).toBe(0)
	})

	it('clears only the reports of fields whose value changed', () => {
		const reports = new UntrustedCertificateReports()
		reports.configChanged({ host: 'a', tlsTrust: { mode: 'verify' }, otherTrust: { mode: 'verify' } })
		reports.report(fields, { fieldId: 'tlsTrust', certificate })
		reports.report(fields, { fieldId: 'otherTrust', certificate })

		expect(reports.configChanged({ host: 'b', tlsTrust: { mode: 'verify' }, otherTrust: { mode: 'verify' } })).toBe(
			false
		)
		expect(reports.configChanged({ host: 'b', tlsTrust: { mode: 'any' }, otherTrust: { mode: 'verify' } })).toBe(true)
		expect([...reports.certificates.keys()]).toEqual(['otherTrust'])
	})

	it('keeps a report when its value is resent with the properties in another order', () => {
		const pinned = { mode: 'pinned', publicKey: 'd'.repeat(64), fingerprint: 'e'.repeat(64) }
		const reports = new UntrustedCertificateReports()
		reports.configChanged({ tlsTrust: pinned })
		reports.report(fields, { fieldId: 'tlsTrust', certificate })

		expect(
			reports.configChanged({
				tlsTrust: { fingerprint: pinned.fingerprint, publicKey: pinned.publicKey, mode: 'pinned' },
			})
		).toBe(false)
		expect(reports.certificates.size).toBe(1)
	})

	it('compares a value with unknown properties without calling them', () => {
		const reports = new UntrustedCertificateReports()
		reports.configChanged({ tlsTrust: { mode: 'verify' } })
		reports.report(fields, { fieldId: 'tlsTrust', certificate })

		expect(reports.configChanged({ tlsTrust: { mode: 'verify', valueOf: 'x', toString: 'y' } })).toBe(false)
		expect(reports.configChanged({ tlsTrust: { mode: 'any', valueOf: 'x' } })).toBe(true)
	})

	it('ignores a repeat of the report it has', () => {
		const reports = new UntrustedCertificateReports()

		reports.report(fields, { fieldId: 'tlsTrust', certificate })
		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate: { ...certificate } })).toEqual({
			type: 'unchanged',
		})
		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate: { ...certificate, reason: 'expired' } })).toEqual(
			{
				type: 'reported',
				certificate: { ...certificate, reason: 'expired' },
			}
		)
	})

	it.each([
		['pinned to its key', { mode: 'pinned', publicKey: certificate.publicKey, fingerprint: 'c'.repeat(64) }],
		['any', { mode: 'any' }],
	])('ignores a report of a certificate the value already trusts, %s', (_name, tlsTrust) => {
		const reports = new UntrustedCertificateReports()
		reports.configChanged({ tlsTrust })

		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate })).toEqual({ type: 'unchanged' })
		expect(reports.certificates.size).toBe(0)
	})

	it('keeps a report of another key than the pinned one', () => {
		const reports = new UntrustedCertificateReports()
		reports.configChanged({ tlsTrust: { mode: 'pinned', publicKey: 'd'.repeat(64), fingerprint: 'c'.repeat(64) } })

		expect(reports.report(fields, { fieldId: 'tlsTrust', certificate })).toEqual({ type: 'reported', certificate })
	})

	it('forgets every report when cleared', () => {
		const reports = new UntrustedCertificateReports()
		expect(reports.clear()).toBe(false)

		reports.report(fields, { fieldId: 'tlsTrust', certificate })
		expect(reports.clear()).toBe(true)
		expect(reports.certificates.size).toBe(0)
	})
})

describe('applyUntrustedCertificates', () => {
	it('adds each certificate to its field', () => {
		const result = applyUntrustedCertificates(fields, new Map([['tlsTrust', certificate]]))

		expect(result.map((field) => (field.type === 'tls-trust' ? field.untrustedCertificate : undefined))).toEqual([
			undefined,
			certificate,
			null,
		])
	})

	it('returns the fields unchanged without certificates', () => {
		expect(applyUntrustedCertificates(fields, new Map())).toBe(fields)
	})
})
