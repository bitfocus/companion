import { useMutation, useQuery } from '@tanstack/react-query'
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import type { ClientDiscoveredSurfaceInfoSatellite } from '@companion-app/shared/Model/Surfaces.js'
import { StaticAlert } from '~/Components/Alert.js'
import { Button } from '~/Components/Button.js'
import { DropdownInputField } from '~/Components/DropdownInputField.js'
import { Form, FormLabel } from '~/Components/Form.js'
import { Modal } from '~/Components/Modal'
import { LoadingBar } from '~/Resources/Loading.js'
import { trpc } from '~/Resources/TRPC'

export interface SetupSatelliteModalRef {
	show(surfaceInfo: ClientDiscoveredSurfaceInfoSatellite): void
}
export const SetupSatelliteModal = forwardRef<SetupSatelliteModalRef>(function SetupSatelliteModal(_props, ref) {
	const [show, setShow] = useState(false)
	const [data, setData] = useState<ClientDiscoveredSurfaceInfoSatellite | null>(null)

	const [selectedAddress, setSelectedAddress] = useState<string | null>(null)

	const buttonRef = useRef<HTMLButtonElement>(null)

	const saveMutation = useMutation(trpc.satellites.setup.mutationOptions())
	const saveMutate = saveMutation.mutate
	const resetSaveMutation = saveMutation.reset
	const result = saveMutation.data ?? null

	const doAction = useCallback(
		(e: React.FormEvent) => {
			e.preventDefault()
			e.stopPropagation()

			if (!data || !selectedAddress) return

			saveMutate({
				satelliteAddresses: data.addresses,
				satellitePort: data.port,
				announcedFingerprint: data.fingerprint,
				companionAddress: selectedAddress,
			})
		},
		[saveMutate, data, selectedAddress]
	)

	// Show that it connected for a moment before closing
	useEffect(() => {
		if (!result?.ok || result.awaitingApproval) return
		const timeout = setTimeout(() => setShow(false), 2000)
		return () => clearTimeout(timeout)
	}, [result])

	const externalAddressesQuery = useQuery(
		trpc.surfaces.outbound.discovery.externalAddresses.queryOptions(undefined, {
			enabled: show,
		})
	)
	useEffect(() => {
		setSelectedAddress((address) => (address || externalAddressesQuery.data?.addresses[0]?.id?.toString()) ?? null)
	}, [externalAddressesQuery.data])
	const refetchExternalAddresses = externalAddressesQuery.refetch

	useImperativeHandle(
		ref,
		() => ({
			show(surfaceInfo) {
				resetSaveMutation()
				setData(surfaceInfo)
				setShow(true)
				refetchExternalAddresses().catch((e) => {
					console.error('Failed to refetch external addresses: ', e)
				})
			},
		}),
		[refetchExternalAddresses, resetSaveMutation]
	)

	const onOpenChangeComplete = useCallback((open: boolean) => {
		if (!open) setData(null)
	}, [])

	const companionAddressFieldId = useId()

	return (
		<Modal.Root open={show} onOpenChange={setShow} onOpenChangeComplete={onOpenChangeComplete}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup initialFocus={buttonRef}>
						<Modal.Header closeButton>
							<Modal.Title>Setup Companion Satellite</Modal.Title>
						</Modal.Header>
						<Modal.Body>
							<Form onSubmit={doAction}>
								<p>This will configure the selected Companion Satellite installation to connect to Companion</p>

								{!externalAddressesQuery.data ? (
									// TODO - show error?
									<LoadingBar />
								) : (
									<>
										<FormLabel htmlFor={companionAddressFieldId}>Companion Address</FormLabel>
										<DropdownInputField
											htmlName={companionAddressFieldId}
											choices={externalAddressesQuery.data?.addresses}
											value={selectedAddress ?? ''}
											setValue={(selected) => setSelectedAddress(selected?.toString() ?? '')}
											allowCustom={true}
											disabled={saveMutation.isPending}
										/>
										<p>Select the address of Companion that satellite should connect to</p>
									</>
								)}

								{saveMutation.isPending && (
									<StaticAlert color="info">Waiting for the Satellite to connect…</StaticAlert>
								)}
								{saveMutation.error && <StaticAlert color="danger">{saveMutation.error.message}</StaticAlert>}
								{result && !result.ok && <StaticAlert color="danger">{result.message}</StaticAlert>}
								{result?.ok && (
									<StaticAlert color={result.awaitingApproval ? 'warning' : 'success'}>
										{result.awaitingApproval
											? 'The Satellite connected without encryption. Approve it on the Satellites page before it can add surfaces.'
											: result.encrypted
												? 'The Satellite is connected, and encrypted.'
												: 'The Satellite is connected. Update it to a newer version to encrypt its connection.'}
									</StaticAlert>
								)}
							</Form>
						</Modal.Body>
						<Modal.Footer>
							<Modal.Close>{result?.ok ? 'Close' : 'Cancel'}</Modal.Close>
							<Button
								ref={buttonRef}
								color="primary"
								onClick={doAction}
								disabled={!externalAddressesQuery.data || !selectedAddress || saveMutation.isPending || !!result?.ok}
								aria-busy={saveMutation.isPending}
							>
								Setup
							</Button>
						</Modal.Footer>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	)
})
