import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import type { TlsTrustValue, UntrustedCertificate } from '@companion-app/shared/Model/Options.js'
import { InstanceTlsTrustField } from './InstanceTlsTrustField'

const certificate: UntrustedCertificate = {
	host: '10.0.0.5',
	port: 443,
	publicKey: '9e1c9b1dcaffe98c861e52e4cdf0f45e38d17f6d9d17f24ca211fb12e1901774',
	fingerprint: 'c15cd047dba456c2ad0312e993fcd4fa4891f8d76acacfd928151bcb390b8229',
	reason: 'self-signed',
	errorCode: 'DEPTH_ZERO_SELF_SIGNED_CERT',
	subject: 'device.local',
	issuer: 'device.local',
	validTo: '2036-01-01T00:00:00.000Z',
}

/** Holds the value, as the config panel does, so that choosing a mode or trusting a certificate shows the result */
function StatefulField({
	initialValue,
	untrustedCertificate,
}: {
	initialValue: TlsTrustValue | undefined
	untrustedCertificate: UntrustedCertificate | null
}) {
	const [value, setValue] = useState<TlsTrustValue | undefined>(initialValue)
	return (
		<InstanceTlsTrustField
			inputId="tls-trust"
			definition={{ id: 'tlsTrust', type: 'tls-trust', label: 'TLS certificate', untrustedCertificate }}
			value={value}
			setValue={setValue}
		/>
	)
}

const meta = {
	component: StatefulField,
	decorators: [
		(Story) => (
			<div style={{ padding: 24, maxWidth: 560, background: 'var(--color-surface)' }}>
				<Story />
			</div>
		),
	],
} satisfies Meta<typeof StatefulField>

export default meta
type Story = StoryObj<typeof meta>

export const Verify: Story = {
	args: { initialValue: { mode: 'verify' }, untrustedCertificate: null },
}

export const UntrustedSelfSigned: Story = {
	args: { initialValue: { mode: 'verify' }, untrustedCertificate: certificate },
}

export const ChangedSincePinned: Story = {
	args: {
		initialValue: {
			mode: 'pinned',
			publicKey: 'a'.repeat(64),
			fingerprint: 'b'.repeat(64),
			subject: 'device.local',
			approvedFor: '10.0.0.5:443',
		},
		untrustedCertificate: { ...certificate, reason: 'changed' },
	},
}

export const Pinned: Story = {
	args: {
		initialValue: {
			mode: 'pinned',
			publicKey: certificate.publicKey,
			fingerprint: certificate.fingerprint,
			subject: 'device.local',
			approvedFor: '10.0.0.5:443',
		},
		untrustedCertificate: null,
	},
}

export const AnyCertificate: Story = {
	args: { initialValue: { mode: 'any' }, untrustedCertificate: null },
}
