import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type {
	CompanionInputFieldTlsTrustExtended,
	TlsTrustValue,
	UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import { InstanceTlsTrustField } from '../InstanceTlsTrustField.js'

const certificate: UntrustedCertificate = {
	host: '10.0.0.5',
	port: 443,
	publicKey: 'a'.repeat(64),
	fingerprint: '5203fa' + '0'.repeat(58),
	reason: 'self-signed',
	subject: 'device.local',
}

function renderField(
	value: unknown,
	untrustedCertificate: UntrustedCertificate | null,
	setValue: (value: TlsTrustValue) => void = () => {}
) {
	const definition: CompanionInputFieldTlsTrustExtended = {
		id: 'tlsTrust',
		type: 'tls-trust',
		label: 'TLS certificate',
		untrustedCertificate,
	}
	return render(<InstanceTlsTrustField inputId="input" definition={definition} value={value} setValue={setValue} />)
}

describe('InstanceTlsTrustField', () => {
	it('shows a missing value as only verified certificates', () => {
		renderField(undefined, null)

		expect(screen.getByText('Only verified certificates')).toBeInTheDocument()
		expect(screen.queryByRole('button', { name: 'Trust' })).not.toBeInTheDocument()
	})

	it('offers to trust a reported certificate, by pinning it in the form', () => {
		const setValue = vi.fn()
		renderField({ mode: 'verify' }, certificate, setValue)

		expect(screen.getByText(/is not trusted: self-signed/)).toBeInTheDocument()
		expect(screen.getByText(/SHA-256 52:03:FA:00/)).toBeInTheDocument()

		fireEvent.click(screen.getByRole('button', { name: 'Trust' }))
		expect(setValue).toHaveBeenCalledWith({
			mode: 'pinned',
			publicKey: certificate.publicKey,
			fingerprint: certificate.fingerprint,
			subject: 'device.local',
			approvedFor: '10.0.0.5:443',
		})
	})

	it('asks to save once the reported certificate is trusted in the form', () => {
		renderField({ mode: 'pinned', publicKey: certificate.publicKey, fingerprint: certificate.fingerprint }, certificate)

		expect(screen.getByText(/Save to trust the certificate of 10.0.0.5:443/)).toBeInTheDocument()
		expect(screen.queryByRole('button', { name: 'Trust' })).not.toBeInTheDocument()
	})

	it('offers to trust a certificate which changed from the pinned one', () => {
		renderField(
			{ mode: 'pinned', publicKey: 'c'.repeat(64), fingerprint: 'd'.repeat(64) },
			{ ...certificate, reason: 'changed' }
		)

		expect(screen.getByText(/changed since it was trusted/)).toBeInTheDocument()
		expect(screen.getByRole('button', { name: 'Trust' })).toBeInTheDocument()
	})

	it('shows the pinned certificate', () => {
		renderField(
			{
				mode: 'pinned',
				publicKey: certificate.publicKey,
				fingerprint: certificate.fingerprint,
				subject: 'device.local',
				approvedFor: '10.0.0.5:443',
			},
			null
		)

		expect(
			screen.getByText(/Also trusts the certificate "device.local", first trusted at 10.0.0.5:443/)
		).toBeInTheDocument()
		expect(screen.getByText(/SHA-256 52:03:FA:00/)).toBeInTheDocument()
	})

	it('shows the issuer alone, and leaves out an expiry which is not a date', () => {
		renderField(undefined, { ...certificate, subject: undefined, issuer: 'Device CA', validTo: 'never' })

		expect(screen.getByText('Issuer: Device CA')).toBeInTheDocument()
		expect(screen.queryByText(/Expires/)).not.toBeInTheDocument()
	})

	it('warns that any certificate is insecure', () => {
		renderField({ mode: 'any' }, null)

		expect(screen.getByText(/anyone on the network can pretend to be the device/)).toBeInTheDocument()
	})

	it.each([[{ mode: 'pinned' }], [null]])('reports a malformed value of %j', (value) => {
		renderField(value, null)

		expect(screen.getByText(/The value is not valid/)).toBeInTheDocument()
	})
})
