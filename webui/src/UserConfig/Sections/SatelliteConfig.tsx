import { faRotate } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link } from '@tanstack/react-router'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useRef } from 'react'
import { StaticAlert } from '~/Components/Alert.js'
import { Button } from '~/Components/Button.js'
import { CopyButton } from '~/Components/CopyButton.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { useSatelliteStatus } from '~/Hooks/useSatelliteStatus.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import type { UserConfigProps } from '../Components/Common.js'
import { ConfigFieldRow, ConfigStaticField, ConfigSwitchField } from '../Components/ConfigFieldRows.js'

export const SatelliteConfig = observer(function SatelliteConfig(props: UserConfigProps) {
	return (
		<>
			<ConfigStaticField label="TCP Port" value={16622} help="This port is fixed." />
			<ConfigStaticField label="WebSocket Port" value={16623} help="This port is fixed." />
			<ConfigSwitchField
				userConfig={props}
				label="Require encryption"
				field="satellite_encryption_required"
				help="Refuse satellite clients which don't encrypt their connection."
			/>
			<ConfigSwitchField
				userConfig={props}
				label="Require approval"
				field="satellite_approval_required"
				help={
					<>
						New satellite clients must be approved on the <Link to="/surfaces/satellites">Satellites</Link> page before
						they can add surfaces. An unencrypted client is approved by its address, so another device given that
						address later, such as by DHCP, is approved too. Encrypted clients let in while this was off stay approved;
						unencrypted ones must be approved.
					</>
				}
			/>
			<SatelliteFingerprintField />
			<ConfigSwitchField
				userConfig={props}
				label="Button Subscriptions API"
				field="satellite_subscriptions_enabled"
				help={
					<StaticAlert color="warning" className="mb-0">
						Required for full functionality from the Elgato plugin, but it allows any satellite client to bypass the
						pincode/page system and interact with any button within Companion.
					</StaticAlert>
				}
			/>
		</>
	)
})

function SatelliteFingerprintField() {
	const { notifier } = useContext(RootAppStoreContext)
	const status = useSatelliteStatus()

	const confirmModalRef = useRef<GenericConfirmModalRef>(null)
	const regenerateMutation = useMutationExt(trpc.satellites.regenerateServerKey.mutationOptions())

	const doRegenerate = useCallback(() => {
		confirmModalRef.current?.show(
			'Regenerate key',
			[
				'Encrypted satellite clients are disconnected, and will see a different fingerprint when they reconnect.',
				'A client which has pinned the old fingerprint will refuse to connect until it is reset to trust the new one.',
				'Only do this if the key may have been copied, eg with a backup.',
			],
			'Regenerate',
			() => {
				regenerateMutation.mutateAsync().catch((e) => {
					notifier.show('Failed to regenerate key', e?.message ?? String(e))
				})
			}
		)
	}, [regenerateMutation, notifier])

	return (
		<ConfigFieldRow
			label="Fingerprint"
			htmlFor={null}
			help="Encrypted satellite clients show this when they first connect, to check they have found this Companion."
		>
			<GenericConfirmModal ref={confirmModalRef} />
			<span className="font-mono text-xs break-all">{status?.serverFingerprint ?? '…'}</span>
			{status && <CopyButton text={status.serverFingerprint} variant="ghost" />}
			<Button
				size="sm"
				color="secondary"
				variant="ghost"
				title="Regenerate the key"
				onClick={doRegenerate}
				disabled={!status}
			>
				<FontAwesomeIcon icon={faRotate} />
			</Button>
		</ConfigFieldRow>
	)
}
