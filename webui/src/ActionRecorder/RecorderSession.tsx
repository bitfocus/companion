import { faVideoCamera } from '@fortawesome/free-solid-svg-icons'
import { Trash2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext } from 'react'
import type { RecordSessionInfo } from '@companion-app/shared/Model/ActionRecorderModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { Button } from '~/Components/Button'
import { EntityEditorContextProvider } from '~/Controls/Components/EntityEditorContext'
import { MinimalEntityList } from '~/Controls/Components/EntityList.js'
import { useEntityListReorderMonitor } from '~/Controls/Components/useEntityListReorderMonitor.js'
import { EntityListActionContext } from '~/Controls/LocalVariablesStore'
import { PanelEmptyState } from '~/Layout/PanelEmptyState.js'
import { LoadingRetryOrError } from '~/Resources/Loading.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { useComputed } from '~/Resources/util.js'
import { useActionRecorderActionService } from '~/Services/Controls/ControlActionsService.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'

interface RecorderSessionProps {
	sessionId: string
	sessionInfo: RecordSessionInfo | null
}
export const RecorderSession = observer(function RecorderSession({ sessionId, sessionInfo }: RecorderSessionProps) {
	const actionsService = useActionRecorderActionService(sessionId)

	useEntityListReorderMonitor(null, EntityModelType.Action, actionsService)

	if (!sessionInfo || !sessionInfo.actions) return <LoadingRetryOrError dataReady={false} design="pulse" />

	if (sessionInfo.actions.length === 0) return <RecorderEmptyState sessionInfo={sessionInfo} />

	return (
		<div className="recorder-actions-list">
			<EntityEditorContextProvider
				controlId={null}
				location={undefined}
				serviceFactory={actionsService}
				readonly={!!sessionInfo.isRunning}
				localVariablesStore={null}
				localVariablePrefix={null}
				actionContext={EntityListActionContext.Actions}
			>
				<MinimalEntityList
					ownerId={null}
					entities={sessionInfo.actions}
					entityType={EntityModelType.Action}
					entityTypeLabel="action"
					feedbackListType={null}
				/>
			</EntityEditorContextProvider>
		</div>
	)
})

/** What to do next, while nothing has been recorded */
export const RecorderEmptyState = observer(function RecorderEmptyState({
	sessionInfo,
}: {
	sessionInfo: RecordSessionInfo
}) {
	const { connections } = useContext(RootAppStoreContext)
	const anyCanRecord = useComputed(
		() => Array.from(connections.connections.values()).some((info) => info.hasRecordActionsHandler),
		[connections]
	)

	if (!anyCanRecord) {
		return (
			<PanelEmptyState
				icon={faVideoCamera}
				title="No connections can record"
				description="Only connections whose module supports action recording can be recorded from. Add one on the Connections page."
			/>
		)
	}

	if (sessionInfo.isRunning) {
		return (
			<PanelEmptyState
				icon={faVideoCamera}
				title="Recording…"
				description={
					sessionInfo.connectionIds.length
						? 'Operate your devices, and the actions they report appear here.'
						: 'Choose the connections to record from, then operate your devices.'
				}
			/>
		)
	}

	return (
		<PanelEmptyState
			icon={faVideoCamera}
			title="Nothing recorded yet"
			description="Choose the connections to record from, then press Record and operate your devices."
		/>
	)
})

/** Throws away what has been recorded, keeping the session and its connections */
export const RecorderClearActionsButton = observer(function RecorderClearActionsButton({
	sessionInfo,
}: {
	sessionInfo: RecordSessionInfo
}) {
	const discardActionsMutation = useMutationExt(trpc.actionRecorder.session.discardActions.mutationOptions())

	const sessionId = sessionInfo.id
	const doClearActions = useCallback(() => {
		discardActionsMutation.mutateAsync({ sessionId }).catch((e) => {
			console.error(e)
		})
	}, [discardActionsMutation, sessionId])

	return (
		<Button variant="ghost" color="danger" size="sm" onClick={doClearActions} disabled={!sessionInfo.actions?.length}>
			<Trash2 size={14} /> Clear
		</Button>
	)
})
