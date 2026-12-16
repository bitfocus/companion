import { useSubscription } from '@trpc/tanstack-react-query'
import './Recorder.css'
import { faVideoCamera } from '@fortawesome/free-solid-svg-icons'
import { observer } from 'mobx-react-lite'
import { useCallback, useId, useMemo, useRef } from 'react'
import type { RecordSessionUpdate } from '@companion-app/shared/Model/ActionRecorderModel.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { PanelCollapseHelperProvider } from '~/Helpers/CollapseHelper.js'
import { PageHeader } from '~/Layout/PageHeader.js'
import { PanelEmptyState } from '~/Layout/PanelEmptyState.js'
import { trpc } from '~/Resources/TRPC.js'
import { useComputed } from '~/Resources/util.js'
import { RecorderClearActionsButton, RecorderSession } from './RecorderSession.js'
import { RecorderSessionFinishModal } from './RecorderSessionFinishModal.js'
import { RecorderToolbar } from './RecorderToolbar.js'
import { ActionRecorderSessionStore } from './SessionStore.js'

export const ActionRecorder = observer(function ActionRecorder(): React.JSX.Element {
	const confirmRef = useRef<GenericConfirmModalRef>(null)

	const sessionsStore = useMemo(() => new ActionRecorderSessionStore(), [])

	// Subscribe to the list of sessions using tRPC
	useSubscription(
		trpc.actionRecorder.sessionList.subscriptionOptions(undefined, {
			onData: (newSessions) => {
				sessionsStore.updateSessionList(newSessions)
			},
			onError: (e) => {
				console.error('Action record subscribe', e)
			},
		})
	)

	// Subscribe to specific session info using tRPC
	const selectedSessionId = sessionsStore.selectedSessionId
	useSubscription(
		trpc.actionRecorder.session.watch.subscriptionOptions(
			{ sessionId: selectedSessionId || '' },
			{
				enabled: !!selectedSessionId,
				onData: (info) => {
					sessionsStore.updateSessionInfo(info as RecordSessionUpdate) // TODO - some ts mismatch
				},
				onError: (e) => {
					console.error('Action record session subscribe', e)
				},
			}
		)
	)

	const closeFinishingModal = useCallback(() => {
		sessionsStore.isFinishing = false
	}, [sessionsStore])
	const openFinishingModal = useCallback(() => {
		sessionsStore.isFinishing = true
	}, [sessionsStore])

	const actionsHeadingId = useId()

	const actionIds = useComputed(
		() => sessionsStore.selectedSessionInfo?.actions?.map((a) => a.id) ?? [],
		[sessionsStore]
	)

	return (
		<div className="page-shell action-recorder-page">
			<GenericConfirmModal ref={confirmRef} />

			{sessionsStore.isFinishing && selectedSessionId ? (
				<RecorderSessionFinishModal
					doClose={closeFinishingModal}
					sessionId={selectedSessionId}
					actionCount={actionIds.length}
				/>
			) : (
				''
			)}

			<PageHeader
				icon={faVideoCamera}
				title="Action Recorder"
				helpAction="/user-guide/config/buttons/action-recorder"
			/>

			{sessionsStore.selectedSessionInfo && (
				<RecorderToolbar
					confirmRef={confirmRef}
					sessionInfo={sessionsStore.selectedSessionInfo}
					doFinish={openFinishingModal}
				/>
			)}

			<section className="recorder-actions-card list-card" aria-labelledby={actionsHeadingId}>
				{selectedSessionId ? (
					<>
						<div className="recorder-actions-header">
							<div className="recorder-actions-title">
								<h2 id={actionsHeadingId}>Recorded actions</h2>
								<span className="recorder-actions-count">{actionIds.length}</span>
							</div>
							{sessionsStore.selectedSessionInfo && (
								<RecorderClearActionsButton sessionInfo={sessionsStore.selectedSessionInfo} />
							)}
						</div>
						<div className="recorder-actions-body page-scroll">
							<PanelCollapseHelperProvider storageId="action_recorder" knownPanelIds={actionIds}>
								<RecorderSession sessionId={selectedSessionId} sessionInfo={sessionsStore.selectedSessionInfo} />
							</PanelCollapseHelperProvider>
						</div>
					</>
				) : (
					<PanelEmptyState
						icon={faVideoCamera}
						title="No recording session"
						description="A recording session will appear here once Companion has started one."
					/>
				)}
			</section>
		</div>
	)
})
