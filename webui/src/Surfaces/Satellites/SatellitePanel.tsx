import { faBan, faCheck, faLockOpen, faSatelliteDish, faTrash } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useContext, useRef } from 'react'
import type { SatelliteClientApproval, SatelliteClientSurface } from '@companion-app/shared/Model/Satellite.js'
import { Button } from '~/Components/Button.js'
import { CopyButton } from '~/Components/CopyButton.js'
import { EditSectionCard } from '~/Components/EditSectionCard.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { Note } from '~/Components/Note.js'
import { PanelHeader } from '~/Layout/PanelHeader.js'
import { CloseButton } from '~/Layout/PanelIcons.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { assertNever } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { ConfigFieldRow } from '~/UserConfig/Components/ConfigFieldRows.js'
import { SatelliteStatusBadge } from './SatelliteBadges.js'
import type { SatelliteEntry } from './SatelliteEntries.js'
import { satelliteEntryApp, satelliteEntryName } from './SatelliteName.js'
import { useSatelliteStatusContext } from './SatelliteStatusContext.js'

/** A satellite client: how it is connected, its surfaces, and whether it is approved */
export function SatellitePanel({ entry }: { entry: SatelliteEntry }): React.JSX.Element {
	const navigate = useNavigate()
	const doClose = useCallback(() => void navigate({ to: '/surfaces/satellites' }), [navigate])
	const approvalRequired = !!useSatelliteStatusContext()?.approvalRequired

	return (
		<>
			<PanelHeader icon={faSatelliteDish} title={satelliteEntryName(entry)}>
				<CloseButton closeFn={doClose} />
			</PanelHeader>

			<div className="secondary-panel-simple-body p-4 flex flex-col gap-4">
				{entry.type === 'address' && (
					<Note tone="neutral" icon={faLockOpen} actions={null}>
						This client is not encrypted, so it is known only by its address. Anyone on the network can see and change
						what it sends, or use its address to pretend to be it. Update it to a version that supports encryption. To
						refuse unencrypted clients, turn on{' '}
						<Link to="/settings/protocols/$protocolId" params={{ protocolId: 'satellite' }}>
							Require encryption
						</Link>
						.
					</Note>
				)}
				<SatelliteStatusSection entry={entry} />
				<SatelliteSurfacesSection entry={entry} />
				{entry.clientId && (
					<SatelliteApprovalSection
						clientId={entry.clientId}
						approval={entry.approval}
						approvalRequired={approvalRequired}
					/>
				)}
			</div>
		</>
	)
}

function SatelliteStatusSection({ entry }: { entry: SatelliteEntry }) {
	const app = satelliteEntryApp(entry)

	return (
		<EditSectionCard title="Status" summary={<SatelliteStatusBadge entry={entry} />}>
			{entry.fingerprint && (
				<ConfigFieldRow
					label="Fingerprint"
					htmlFor={null}
					help="Check this matches the fingerprint the client shows before approving it"
				>
					<span className="font-mono text-xs break-all">{entry.fingerprint}</span>
					<CopyButton text={entry.fingerprint} variant="ghost" />
				</ConfigFieldRow>
			)}
			{app && (
				<ConfigFieldRow label="Application" htmlFor={null} help={null}>
					<span className="break-all">{app}</span>
				</ConfigFieldRow>
			)}
			{entry.connections.map((connection) => (
				<ConfigFieldRow key={connection.id} label="Connected" htmlFor={null} help={null}>
					{connection.transport === 'tcp' ? 'TCP' : 'WebSocket'} from {connection.remoteAddress ?? 'unknown address'},{' '}
					{new Date(connection.connectedAt).toLocaleString()}
				</ConfigFieldRow>
			))}
			{entry.connections.length === 0 && entry.known && (
				<ConfigFieldRow label="Last seen" htmlFor={null} help={null}>
					{new Date(entry.known.lastSeen).toLocaleString()}
					{entry.known.lastAddress ? ` from ${entry.known.lastAddress}` : ''}
				</ConfigFieldRow>
			)}
			{entry.known && (
				<ConfigFieldRow label="First seen" htmlFor={null} help={null}>
					{new Date(entry.known.firstSeen).toLocaleString()}
				</ConfigFieldRow>
			)}
		</EditSectionCard>
	)
}

function SatelliteSurfacesSection({ entry }: { entry: SatelliteEntry }) {
	const surfaces = entry.connections.flatMap((c) => c.surfaces)
	const attempted = entry.connections.flatMap((c) => c.attemptedSurfaces)
	const owned = entry.known?.surfaces ?? []

	return (
		<EditSectionCard title="Surfaces">
			{surfaces.length === 0 && attempted.length === 0 && owned.length === 0 && (
				<p className="text-sm text-muted mb-0">It has no surfaces.</p>
			)}
			{surfaces.length > 0 && (
				<ConfigFieldRow label="Added" htmlFor={null} help={null}>
					<SurfacesList surfaces={surfaces} />
				</ConfigFieldRow>
			)}
			{attempted.length > 0 && (
				<ConfigFieldRow label="Waiting to add" htmlFor={null} help="It can add these once it is approved">
					<SurfacesList surfaces={attempted} />
				</ConfigFieldRow>
			)}
			{owned.length > 0 && (
				<ConfigFieldRow
					label="Belonging to it"
					htmlFor={null}
					help="No other satellite client may add these. Forget the surface to release it."
				>
					<div className="flex flex-col min-w-0">
						{owned.map((serial) => (
							<span key={serial} className="truncate font-mono text-xs">
								{serial}
							</span>
						))}
					</div>
				</ConfigFieldRow>
			)}
		</EditSectionCard>
	)
}

function SurfacesList({ surfaces }: { surfaces: SatelliteClientSurface[] }) {
	return (
		<div className="flex flex-col min-w-0">
			{surfaces.map((surface) => (
				<span key={surface.deviceId} className="truncate">
					{surface.productName} <span className="text-muted">· {surface.serial}</span>
				</span>
			))}
		</div>
	)
}

function SatelliteApprovalSection({
	clientId,
	approval,
	approvalRequired,
}: {
	clientId: string
	/** Null when it doesn't need approving */
	approval: SatelliteClientApproval | null
	approvalRequired: boolean
}) {
	const { notifier } = useContext(RootAppStoreContext)
	const confirmModalRef = useRef<GenericConfirmModalRef>(null)
	const setStateMutation = useMutationExt(trpc.satellites.setClientState.mutationOptions())
	const forgetMutation = useMutationExt(trpc.satellites.forgetClient.mutationOptions())

	const doApprove = useCallback(() => {
		setStateMutation.mutateAsync({ clientId, state: 'approved' }).catch((e) => {
			notifier.show('Failed to approve satellite', e?.message ?? String(e))
		})
	}, [setStateMutation, clientId, notifier])

	const doBlock = useCallback(() => {
		confirmModalRef.current?.show(
			'Block satellite',
			'It is disconnected, and is refused each time it connects until it is unblocked. Its surfaces are released.',
			'Block',
			() => {
				setStateMutation.mutateAsync({ clientId, state: 'blocked' }).catch((e) => {
					notifier.show('Failed to block satellite', e?.message ?? String(e))
				})
			}
		)
	}, [setStateMutation, clientId, notifier])

	const doForget = useCallback(() => {
		forgetMutation.mutateAsync({ clientId }).catch((e) => {
			notifier.show('Failed to forget satellite', e?.message ?? String(e))
		})
	}, [forgetMutation, clientId, notifier])

	const doRevoke = useCallback(() => {
		confirmModalRef.current?.show(
			'Revoke approval',
			'It is disconnected, and must be approved again before it can add surfaces. Its surfaces are released.',
			'Revoke',
			doForget
		)
	}, [doForget])

	return (
		<EditSectionCard title="Approval" danger={approval !== 'pending'}>
			<GenericConfirmModal ref={confirmModalRef} />
			<p className="text-sm text-muted mb-0">{describeApproval(approval)}</p>
			<div className="flex flex-wrap gap-2">
				{approval === 'pending' && (
					<Button color="primary" size="sm" onClick={doApprove}>
						<FontAwesomeIcon icon={faCheck} className="me-1" /> Approve
					</Button>
				)}
				{approval === 'approved' && approvalRequired && (
					<Button color="danger" variant="outline" size="sm" onClick={doRevoke}>
						<FontAwesomeIcon icon={faTrash} className="me-1" /> Revoke approval
					</Button>
				)}
				{approval === 'blocked' ? (
					<Button color="secondary" variant="outline" size="sm" onClick={doForget}>
						<FontAwesomeIcon icon={faLockOpen} className="me-1" /> Unblock
					</Button>
				) : (
					<Button color="danger" variant="outline" size="sm" onClick={doBlock}>
						<FontAwesomeIcon icon={faBan} className="me-1" /> Block
					</Button>
				)}
			</div>
		</EditSectionCard>
	)
}

function describeApproval(approval: SatelliteClientApproval | null): string {
	switch (approval) {
		case null:
			return 'It may add surfaces, as approval is not required.'
		case 'pending':
			return 'It is connected, but may not add surfaces until it is approved. Approve a key only if its fingerprint matches the one the client shows.'
		case 'approved':
			return 'It may add surfaces, and is approved again automatically each time it connects.'
		case 'blocked':
			return 'It is refused each time it connects. Unblock it to treat it as a new client.'
		default:
			assertNever(approval)
			return ''
	}
}
