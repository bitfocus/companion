import type { TlsTrustValue, UntrustedCertificate } from './Model/Options.js'
import { assertNever } from './Util.js'

/** Why a certificate is not trusted, as a sentence fragment */
export function describeUntrustedCertificateReason(certificate: UntrustedCertificate): string {
	switch (certificate.reason) {
		case 'self-signed':
			return 'self-signed'
		case 'expired':
			return 'expired'
		case 'unknown-issuer':
			return 'unknown issuer'
		case 'wrong-hostname':
			return 'issued for another host'
		case 'changed':
			return 'changed since it was trusted'
		case 'other':
			return certificate.errorCode ?? 'not valid'
		default:
			assertNever(certificate.reason)
			return 'not valid'
	}
}

/** Format a SHA-256 as lowercase hex in the way browsers show it, eg `52:03:FA:…` */
export function formatCertificateFingerprint(hex: string): string {
	return (hex.toUpperCase().match(/.{1,2}/g) ?? []).join(':')
}

/** The value which trusts a reported certificate */
export function trustUntrustedCertificate(certificate: UntrustedCertificate): TlsTrustValue {
	return {
		mode: 'pinned',
		publicKey: certificate.publicKey,
		fingerprint: certificate.fingerprint,
		// Left out rather than undefined, as the value is stored as JSON
		...(certificate.subject !== undefined ? { subject: certificate.subject } : {}),
		approvedFor: `${certificate.host}:${certificate.port}`,
	}
}

/**
 * The status a connection shows while it has certificates which are not trusted, or null when it has none
 */
export function untrustedCertificateStatus(
	certificates: Iterable<UntrustedCertificate>
): { level: string; message: string } | null {
	for (const certificate of certificates) {
		return {
			level: 'Certificate not trusted',
			message: `${certificate.host}:${certificate.port}: ${describeUntrustedCertificateReason(certificate)}`,
		}
	}
	return null
}
