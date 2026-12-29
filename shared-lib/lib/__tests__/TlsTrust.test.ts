import { describe, expect, it } from 'vitest'
import type { UntrustedCertificate } from '../Model/Options.js'
import {
	describeUntrustedCertificateReason,
	formatCertificateFingerprint,
	trustUntrustedCertificate,
	untrustedCertificateStatus,
} from '../TlsTrust.js'

const certificate: UntrustedCertificate = {
	host: '10.0.0.5',
	port: 443,
	publicKey: 'a'.repeat(64),
	fingerprint: '5203fa' + '0'.repeat(58),
	reason: 'self-signed',
	subject: 'device.local',
}

describe('describeUntrustedCertificateReason', () => {
	it('describes each reason', () => {
		expect(describeUntrustedCertificateReason(certificate)).toBe('self-signed')
		expect(describeUntrustedCertificateReason({ ...certificate, reason: 'wrong-hostname' })).toBe(
			'issued for another host'
		)
		expect(describeUntrustedCertificateReason({ ...certificate, reason: 'changed' })).toBe(
			'changed since it was trusted'
		)
	})

	it('falls back to the error code for other reasons', () => {
		expect(describeUntrustedCertificateReason({ ...certificate, reason: 'other', errorCode: 'CERT_REVOKED' })).toBe(
			'CERT_REVOKED'
		)
		expect(describeUntrustedCertificateReason({ ...certificate, reason: 'other' })).toBe('not valid')
	})
})

describe('formatCertificateFingerprint', () => {
	it('formats like a browser', () => {
		expect(formatCertificateFingerprint('5203fa1b')).toBe('52:03:FA:1B')
	})
})

describe('trustUntrustedCertificate', () => {
	it('pins the public key, for the host it was reported for', () => {
		expect(trustUntrustedCertificate(certificate)).toEqual({
			mode: 'pinned',
			publicKey: certificate.publicKey,
			fingerprint: certificate.fingerprint,
			subject: 'device.local',
			approvedFor: '10.0.0.5:443',
		})
	})

	it('leaves out a missing subject', () => {
		expect(trustUntrustedCertificate({ ...certificate, subject: undefined })).not.toHaveProperty('subject')
	})
})

describe('untrustedCertificateStatus', () => {
	it('is null without certificates', () => {
		expect(untrustedCertificateStatus([])).toBeNull()
	})

	it('describes the first certificate', () => {
		expect(untrustedCertificateStatus([certificate, { ...certificate, host: 'other' }])).toEqual({
			level: 'Certificate not trusted',
			message: '10.0.0.5:443: self-signed',
		})
	})
})
