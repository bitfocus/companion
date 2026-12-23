import { faCircleExclamation, faLock, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { useCallback } from 'react'
import {
	TlsTrustValueSchema,
	type CompanionInputFieldTlsTrustExtended,
	type TlsTrustValue,
	type UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import {
	describeUntrustedCertificateReason,
	formatCertificateFingerprint,
	trustUntrustedCertificate,
} from '@companion-app/shared/TlsTrust.js'
import { Button } from '~/Components/Button.js'
import type { DropdownChoicesOrGroups } from '~/Components/DropdownChoices.js'
import { SimpleDropdownInputField } from '~/Components/DropdownInputFieldSimple.js'
import { Note, NoteDetail } from '~/Components/Note.js'
import './InstanceTlsTrustField.css'

interface InstanceTlsTrustFieldProps {
	inputId: string
	definition: CompanionInputFieldTlsTrustExtended
	value: unknown
	setValue: (value: TlsTrustValue) => void
}

type TlsTrustMode = TlsTrustValue['mode']

/** Which TLS certificates a connection accepts, and the certificate it last could not trust, for the user to approve */
export function InstanceTlsTrustField({
	inputId,
	definition,
	value: rawValue,
	setValue,
}: InstanceTlsTrustFieldProps): React.JSX.Element {
	// A config saved before the field existed only accepts verified certificates
	const parsed = TlsTrustValueSchema.safeParse(rawValue === undefined ? { mode: 'verify' } : rawValue)
	const value: TlsTrustValue | null = parsed.success ? parsed.data : null

	const setMode = useCallback(
		(mode: TlsTrustMode) => {
			// Pinned is only reached by trusting a certificate
			if (mode === 'verify' || mode === 'any') setValue({ mode })
		},
		[setValue]
	)

	const certificate = definition.untrustedCertificate
	// Trusting it only changes the form, so until it is saved the certificate is still reported
	const isTrustUnsaved = !!certificate && value?.mode === 'pinned' && value.publicKey === certificate.publicKey

	return (
		<div className="tls-trust-field">
			<SimpleDropdownInputField<TlsTrustMode>
				id={inputId}
				choices={modeChoices(value)}
				value={value?.mode ?? 'verify'}
				setValue={setMode}
				tooltip={definition.tooltip}
			/>

			{value?.mode === 'pinned' && !isTrustUnsaved && (
				<Note tone="neutral" icon={faLock} actions={null}>
					Also trusts the certificate{value.subject ? ` "${value.subject}"` : ''}
					{value.approvedFor ? `, first trusted at ${value.approvedFor}` : ''}
					<CertificateFingerprint fingerprint={value.fingerprint} />
				</Note>
			)}

			{value?.mode === 'any' && (
				<Note tone="warning" icon={faTriangleExclamation} actions={null}>
					Any certificate is accepted, so anyone on the network can pretend to be the device
				</Note>
			)}

			{value === null && (
				<Note tone="danger" icon={faCircleExclamation} actions={null}>
					The value is not valid. Choose which certificates to accept
				</Note>
			)}

			{certificate &&
				(isTrustUnsaved ? (
					<Note tone="neutral" icon={faLock} actions={null}>
						Save to trust the certificate of {certificate.host}:{certificate.port}
						<CertificateFingerprint fingerprint={certificate.fingerprint} />
					</Note>
				) : (
					<UntrustedCertificateNote certificate={certificate} trust={setValue} />
				))}
		</div>
	)
}

/** The fingerprint wraps within itself, rather than leaving its label on a line of its own */
function CertificateFingerprint({ fingerprint }: { fingerprint: string }): React.JSX.Element {
	return (
		<NoteDetail>
			SHA-256{'\u00a0'}
			<span className="tls-trust-field-fingerprint">{formatCertificateFingerprint(fingerprint)}</span>
		</NoteDetail>
	)
}

function modeChoices(value: TlsTrustValue | null): DropdownChoicesOrGroups<TlsTrustMode> {
	return [
		{ id: 'verify', label: 'Only verified certificates' },
		// Offered only while a certificate is pinned, to keep it
		...(value?.mode === 'pinned' ? [{ id: 'pinned' as const, label: 'Verified, or the trusted certificate' }] : []),
		{ id: 'any', label: 'Any certificate (insecure)' },
	]
}

function UntrustedCertificateNote({
	certificate,
	trust,
}: {
	certificate: UntrustedCertificate
	trust: (value: TlsTrustValue) => void
}): React.JSX.Element {
	const doTrust = useCallback(() => trust(trustUntrustedCertificate(certificate)), [trust, certificate])

	const expires = certificate.validTo ? new Date(certificate.validTo) : null
	const validTo = expires && !isNaN(expires.getTime()) ? expires : null

	return (
		<Note
			tone="danger"
			icon={faCircleExclamation}
			actions={
				<Button color="primary" size="sm" onClick={doTrust}>
					Trust
				</Button>
			}
		>
			The certificate of {certificate.host}:{certificate.port} is not trusted:{' '}
			{describeUntrustedCertificateReason(certificate)}. Check the fingerprint matches what the device itself shows,
			such as on its front panel or in its settings, before trusting it
			<CertificateFingerprint fingerprint={certificate.fingerprint} />
			{(certificate.subject || certificate.issuer || validTo) && (
				<div className="tls-trust-field-certificate-details">
					{certificate.subject && <span>Subject: {certificate.subject}</span>}
					{certificate.issuer && certificate.issuer !== certificate.subject && (
						<span>Issuer: {certificate.issuer}</span>
					)}
					{validTo && <span>Expires: {validTo.toLocaleDateString()}</span>}
				</div>
			)}
		</Note>
	)
}
