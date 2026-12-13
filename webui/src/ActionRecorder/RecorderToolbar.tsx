import classNames from 'classnames'
import { Circle, Pause, Save, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useId, type RefObject } from 'react'
import type { RecordSessionInfo } from '@companion-app/shared/Model/ActionRecorderModel.js'
import type { DropdownChoice, DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { Button } from '~/Components/Button'
import { FormLabel } from '~/Components/Form.js'
import type { GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { MultiDropdownInputField } from '~/Components/MultiDropdownInputField.js'
import { StatusBadge } from '~/Components/StatusBadge.js'
import { PageToolbar } from '~/Layout/PageToolbar.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { useComputed } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'

interface RecorderToolbarProps {
	confirmRef: RefObject<GenericConfirmModalRef | null>
	sessionInfo: RecordSessionInfo
	doFinish: () => void
}

/** Everything that drives the session, in one strip: record or pause, what to record from, then discard or save */
export const RecorderToolbar = observer(function RecorderToolbar({
	sessionInfo,
	confirmRef,
	doFinish,
}: RecorderToolbarProps) {
	const { connections } = useContext(RootAppStoreContext)
	const setRecordingMutation = useMutationExt(trpc.actionRecorder.session.setRecording.mutationOptions())
	const setConnectionsMutation = useMutationExt(trpc.actionRecorder.session.setConnections.mutationOptions())
	const abortSessionMutation = useMutationExt(trpc.actionRecorder.session.abort.mutationOptions())

	const sessionId = sessionInfo.id
	const doAbort = useCallback(() => {
		confirmRef.current?.show(
			'Discard session',
			'Are you sure you wish to discard the current session?',
			'Discard',
			() => {
				abortSessionMutation.mutateAsync({ sessionId }).catch((e) => {
					console.error(e)
				})
			}
		)
	}, [abortSessionMutation, sessionId, confirmRef])

	const changeRecording = useCallback(
		(isRunning: boolean) => {
			setRecordingMutation.mutateAsync({ sessionId, isRunning }).catch((e) => {
				console.error(e)
			})
		},
		[setRecordingMutation, sessionId]
	)
	const toggleRecording = useCallback(
		() => changeRecording(!sessionInfo.isRunning),
		[changeRecording, sessionInfo.isRunning]
	)
	const doSave = useCallback(() => {
		changeRecording(false)
		doFinish()
	}, [changeRecording, doFinish])

	const changeConnectionIds = useCallback(
		(ids: DropdownChoiceId[]) => {
			const connectionIds = ids.map((id) => String(id))
			setConnectionsMutation.mutateAsync({ sessionId, connectionIds }).catch((e) => {
				console.error(e)
			})
		},
		[setConnectionsMutation, sessionId]
	)

	const connectionsWhichCanRecord = useComputed(() => {
		const result: DropdownChoice[] = []
		for (const [id, info] of connections.connections.entries()) {
			if (info.hasRecordActionsHandler) result.push({ id, label: info.label })
		}
		return result
	}, [connections])

	const connectionsFieldId = useId()
	const hasActions = !!sessionInfo.actions?.length

	return (
		<PageToolbar>
			<div className="recorder-toolbar">
				<div className="recorder-toolbar-transport">
					{sessionInfo.isRunning ? (
						<Button color="secondary" size="sm" onClick={toggleRecording}>
							<Pause size={14} /> Pause
						</Button>
					) : (
						<Button color="danger" size="sm" onClick={toggleRecording}>
							<Circle size={12} fill="currentColor" /> Record
						</Button>
					)}

					<span aria-live="polite">
						<StatusBadge
							tone={sessionInfo.isRunning ? 'error' : 'neutral'}
							indicator={
								<span
									aria-hidden="true"
									className={
										sessionInfo.isRunning ? 'recorder-state-dot recorder-state-dot-active' : 'recorder-state-dot'
									}
								/>
							}
						>
							<span aria-label={sessionInfo.isRunning ? 'Recording in progress' : 'Recording paused'}>
								{sessionInfo.isRunning ? 'Recording' : 'Paused'}
							</span>
						</StatusBadge>
					</span>
				</div>

				<div
					className={classNames('recorder-toolbar-connections', {
						'recorder-toolbar-connections-empty': sessionInfo.connectionIds.length === 0,
					})}
				>
					<FormLabel htmlFor={connectionsFieldId} className="mb-0">
						Connections
					</FormLabel>
					<MultiDropdownInputField
						className="recorder-toolbar-connections-picker"
						htmlName={connectionsFieldId}
						placeholder="Choose connections to record from…"
						value={sessionInfo.connectionIds}
						setValue={changeConnectionIds}
						choices={connectionsWhichCanRecord}
					/>
				</div>

				<div className="recorder-toolbar-finish">
					<Button variant="ghost" color="danger" size="sm" onClick={doAbort}>
						<X size={14} /> Discard
					</Button>
					<Button
						color="primary"
						size="sm"
						onClick={doSave}
						disabled={!hasActions}
						title={hasActions ? 'Save the recorded actions to a button or trigger' : 'Record some actions first'}
					>
						<Save size={14} /> Save to…
					</Button>
				</div>
			</div>
		</PageToolbar>
	)
})
