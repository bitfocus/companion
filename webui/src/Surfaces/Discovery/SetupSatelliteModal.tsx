import { useForm } from '@tanstack/react-form'
import { skipToken, useQuery } from '@tanstack/react-query'
import { useSubscription } from '@trpc/tanstack-react-query'
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import type { SatelliteSetupProgress } from '@companion-app/shared/Model/Satellite.js'
import type { ClientDiscoveredSurfaceInfoSatellite } from '@companion-app/shared/Model/Surfaces.js'
import { StaticAlert } from '~/Components/Alert.js'
import { Button } from '~/Components/Button.js'
import { DropdownInputField } from '~/Components/DropdownInputField.js'
import { Form, FormLabel } from '~/Components/Form.js'
import { Modal } from '~/Components/Modal'
import { SecretTextInputField } from '~/Components/SecretTextInputField.js'
import { TextInputFieldSimple } from '~/Components/TextInputField.js'
import { LoadingBar } from '~/Resources/Loading.js'
import { trpc } from '~/Resources/TRPC'
import { SetupSatelliteProgressView } from './SetupSatelliteProgress.js'

type SetupInput = Parameters<typeof trpc.satellites.setup.subscriptionOptions>[0]

export interface SetupSatelliteModalRef {
	show(surfaceInfo: ClientDiscoveredSurfaceInfoSatellite): void
}
export const SetupSatelliteModal = forwardRef<SetupSatelliteModalRef>(function SetupSatelliteModal(_props, ref) {
	const [show, setShow] = useState(false)
	const [data, setData] = useState<ClientDiscoveredSurfaceInfoSatellite | null>(null)

	// Kept once asked for, so the fields stay when it goes back to the form
	const [credentialsAsked, setCredentialsAsked] = useState(false)
	const [formError, setFormError] = useState<string | null>(null)

	// While set, setup runs. Clearing it cancels setup
	const [running, setRunning] = useState<SetupInput | null>(null)
	const [progress, setProgress] = useState<SatelliteSetupProgress | null>(null)

	const buttonRef = useRef<HTMLButtonElement>(null)

	useSubscription(
		trpc.satellites.setup.subscriptionOptions(running ?? skipToken, {
			onData: (update) => {
				const result = update.result
				if (result && !result.ok && result.credentialsNeeded) {
					// Back to the form, to ask for them
					setCredentialsAsked(true)
					setFormError(result.message)
					setRunning(null)
					setProgress(null)
				} else {
					setProgress(update)
				}
			},
			onError: (error) => {
				setFormError(error.message)
				setRunning(null)
				setProgress(null)
			},
		})
	)
	const result = progress?.result ?? null

	// Satellites don't announce that their api needs logging in, so it is asked when the dialog opens
	const authQuery = useQuery(
		trpc.satellites.setupAuthEnabled.queryOptions(
			show && data && !data.apiAuth ? { satelliteAddresses: data.addresses, satellitePort: data.port } : skipToken
		)
	)
	const showCredentials = credentialsAsked || authQuery.data === true

	const form = useForm({
		defaultValues: { companionAddress: '', username: '', password: '' },
		onSubmit: ({ value }) => {
			if (!data || !value.companionAddress) return

			setFormError(null)
			setProgress(null)
			setRunning({
				satelliteAddresses: data.addresses,
				satellitePort: data.port,
				announcedFingerprint: data.fingerprint,
				companionAddress: value.companionAddress,
				credentials: showCredentials ? { username: value.username, password: value.password } : null,
			})
		},
	})

	const doSubmit = useCallback(
		(e: React.FormEvent) => {
			e.preventDefault()
			e.stopPropagation()
			form.handleSubmit().catch((err) => {
				console.error('Satellite setup failed to start', err)
			})
		},
		[form]
	)

	const backToForm = useCallback(() => {
		setRunning(null)
		setProgress(null)
	}, [])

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
	// Also run on opening, as a refetch returning the same addresses doesn't change the data
	useEffect(() => {
		const firstAddress = externalAddressesQuery.data?.addresses[0]?.id?.toString()
		if (show && firstAddress && !form.getFieldValue('companionAddress')) {
			form.setFieldValue('companionAddress', firstAddress)
		}
	}, [externalAddressesQuery.data, show, form])
	const refetchExternalAddresses = externalAddressesQuery.refetch

	useImperativeHandle(
		ref,
		() => ({
			show(surfaceInfo) {
				setRunning(null)
				setProgress(null)
				setFormError(null)
				setCredentialsAsked(surfaceInfo.apiAuth)
				// The address chosen last time is kept
				const companionAddress = form.getFieldValue('companionAddress')
				form.reset()
				form.setFieldValue('companionAddress', companionAddress)
				setData(surfaceInfo)
				setShow(true)
				refetchExternalAddresses().catch((e) => {
					console.error('Failed to refetch external addresses: ', e)
				})
			},
		}),
		[refetchExternalAddresses, form]
	)

	const onOpenChange = useCallback((open: boolean) => {
		setShow(open)
		// Closing cancels setup
		if (!open) setRunning(null)
	}, [])
	const onOpenChangeComplete = useCallback((open: boolean) => {
		if (!open) setData(null)
	}, [])

	const companionAddressFieldId = useId()
	const usernameFieldId = useId()
	const passwordFieldId = useId()

	const showingProgress = running !== null || progress !== null

	return (
		<Modal.Root open={show} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup initialFocus={buttonRef}>
						<Modal.Header closeButton>
							<Modal.Title>Setup Companion Satellite</Modal.Title>
						</Modal.Header>
						<Form onSubmit={doSubmit}>
							<Modal.Body>
								{showingProgress ? (
									<SetupSatelliteProgressView name={data?.name ?? 'The Satellite'} progress={progress} />
								) : (
									<>
										<p>This will configure the selected Companion Satellite installation to connect to Companion</p>

										{!externalAddressesQuery.data ? (
											// TODO - show error?
											<LoadingBar />
										) : (
											<>
												<FormLabel htmlFor={companionAddressFieldId}>Companion Address</FormLabel>
												<form.Field
													name="companionAddress"
													children={(field) => (
														<DropdownInputField
															htmlName={companionAddressFieldId}
															choices={externalAddressesQuery.data?.addresses}
															value={field.state.value}
															setValue={(selected) => field.handleChange(selected?.toString() ?? '')}
															allowCustom={true}
														/>
													)}
												/>
												<p>Select the address of Companion that satellite should connect to</p>
											</>
										)}

										{showCredentials && (
											<>
												<p className="mt-3 mb-2">
													Log in to the Satellite with an admin account, to change its settings
												</p>
												<FormLabel htmlFor={usernameFieldId}>Username</FormLabel>
												<form.Field
													name="username"
													children={(field) => (
														<TextInputFieldSimple
															id={usernameFieldId}
															value={field.state.value}
															setValue={field.handleChange}
															onBlur={field.handleBlur}
															immediateValue
														/>
													)}
												/>
												<FormLabel htmlFor={passwordFieldId}>Password</FormLabel>
												<form.Field
													name="password"
													children={(field) => (
														<SecretTextInputField
															id={passwordFieldId}
															value={field.state.value}
															setValue={field.handleChange}
															immediateValue
														/>
													)}
												/>
												<p className="text-muted">These are only used for this setup, and are not stored</p>
											</>
										)}

										{formError && <StaticAlert color="danger">{formError}</StaticAlert>}
									</>
								)}
							</Modal.Body>
							<Modal.Footer>
								{!showingProgress ? (
									<>
										<Modal.Close>Cancel</Modal.Close>
										<form.Subscribe
											selector={(state) => state.values}
											children={(values) => (
												<Button
													ref={buttonRef}
													color="primary"
													type="submit"
													disabled={
														!externalAddressesQuery.data ||
														authQuery.isLoading ||
														!values.companionAddress ||
														(showCredentials && (!values.username || !values.password))
													}
												>
													Setup
												</Button>
											)}
										/>
									</>
								) : !result ? (
									<Button type="button" color="secondary" onClick={backToForm}>
										Cancel
									</Button>
								) : result.ok ? (
									<Modal.Close color="primary">Done</Modal.Close>
								) : (
									<>
										<Modal.Close>Close</Modal.Close>
										<Button type="button" color="primary" onClick={backToForm}>
											Back
										</Button>
									</>
								)}
							</Modal.Footer>
						</Form>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	)
})
