import { faCancel, faExpand, faGamepad } from '@fortawesome/free-solid-svg-icons'
import './Emulator.css'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useSubscription } from '@trpc/tanstack-react-query'
import { observer } from 'mobx-react-lite'
import { useCallback, useMemo, useState } from 'react'
import type { EmulatorConfig } from '@companion-app/shared/Model/Common.js'
import { Button } from '~/Components/Button.js'
import { Form } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { StandalonePageError } from '~/Components/StandalonePageError.js'
import { useWakeLock } from '~/Hooks/useScreenWakeLock.js'
import { trpc } from '~/Resources/TRPC.js'
import { PreventDefaultHandler, useMountEffect } from '~/Resources/util.js'
import { EmulatorButtons } from './Buttons.js'
import { useEmulatorImageCache } from './ImageCache.js'
import { buildEmulatorKeymap } from './Keymaps.js'
import { EmulatorLockedPage } from './LockedState.js'

export const Emulator = observer(function Emulator() {
	const { emulatorId } = useParams({ from: '/_standalone/emulator/$emulatorId' })

	const config = useSubscription(trpc.surfaces.emulatorConfig.subscriptionOptions({ id: emulatorId }))
	const lockedState = useSubscription(trpc.surfaces.emulatorLocked.subscriptionOptions({ id: emulatorId }))

	const doRetryLoad = useCallback(() => config.reset(), [config])

	const { imagesSub, getImage } = useEmulatorImageCache(emulatorId, !!config.data)

	const keymap = useMemo(() => (config.data ? buildEmulatorKeymap(config.data) : new Map()), [config.data])

	useWakeLock()

	return (
		<div className="page-tablet page-emulator">
			{config.data && imagesSub.data && lockedState.data !== null ? (
				<>
					<ConfigurePanel config={config.data} />

					{lockedState.data ? (
						<EmulatorLockedPage emulatorId={emulatorId} lockedState={lockedState.data} />
					) : (
						<EmulatorButtons
							emulatorId={emulatorId}
							getImage={getImage}
							columns={config.data.emulator_columns}
							rows={config.data.emulator_rows}
							keymap={keymap}
						/>
					)}
				</>
			) : config.data === null ? (
				<Grid.Row className={'loading'}>
					<EmulatorNotFound emulatorId={emulatorId} />
				</Grid.Row>
			) : (
				<StandalonePageError
					dataReady={false}
					error={config.error || imagesSub.error || lockedState.error}
					doRetry={doRetryLoad}
				/>
			)}
		</div>
	)
})

interface ConfigurePanelProps {
	config: EmulatorConfig
}

function ConfigurePanel({ config }: ConfigurePanelProps): React.JSX.Element | null {
	const [show, setShow] = useState(true)
	const [fullscreen, setFullscreen] = useState(document.fullscreenElement !== null)

	useMountEffect(() => {
		const handleChange = () => {
			console.log('fullscreen change')
			setFullscreen(document.fullscreenElement !== null)
		}

		document.addEventListener('fullscreenchange', handleChange)
		return () => {
			document.removeEventListener('fullscreenchange', handleChange)
		}
	})

	const doRequestFullscreen = useCallback(() => {
		document.documentElement.requestFullscreen().catch((err) => {
			console.error('Error attempting to enable fullscreen mode:', err)
		})
	}, [])
	const doDismiss = useCallback(() => {
		setShow(false)
	}, [])

	return show && config.emulator_prompt_fullscreen && !fullscreen ? (
		<Grid.Row className="configure">
			<Grid.Col sm={12}>
				<Form onSubmit={PreventDefaultHandler}>
					<Grid.Row>
						<Grid.Col xs={12}>
							<Button
								onClick={doRequestFullscreen}
								title="Fullscreen"
								disabled={!document.documentElement.requestFullscreen}
							>
								<FontAwesomeIcon icon={faExpand} /> Fullscreen
							</Button>
							<Button onClick={doDismiss} title="Dismiss">
								<FontAwesomeIcon icon={faCancel} /> Dismiss
							</Button>
						</Grid.Col>
					</Grid.Row>
				</Form>
			</Grid.Col>
		</Grid.Row>
	) : null
}

function EmulatorNotFound({ emulatorId }: { emulatorId: string }) {
	const navigate = useNavigate({ from: '/emulator' })

	return (
		<div className="emulator-not-found">
			<NonIdealState icon={faGamepad} className="emulator-nonideal">
				<div>
					The emulator with ID <code>{emulatorId}</code> was not found.
				</div>
				<div>
					<Button
						color="secondary"
						className="emulator-back-button"
						onClick={() => void navigate({ to: '/emulators' })}
						title="Back to emulator list"
					>
						Back
					</Button>
				</div>
			</NonIdealState>
		</div>
	)
}
