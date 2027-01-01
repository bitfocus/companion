import { faClock, faHand, faPencil, faStopwatch, faTrash } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useRef } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ActionSetsModel, DurationActionSetModel } from '@companion-app/shared/Model/ActionModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { Button } from '~/Components/Button'
import { ExecutionModeButton } from '~/Controls/Components/ExecutionModeButton.js'
import { ControlEntitiesEditor } from '~/Controls/EntitiesEditor.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import type { IControlActionStepsAndSetsService } from '~/Services/Controls/ControlActionStepsAndSetsService.js'
import type { LocalVariablesStore } from '../../Controls/LocalVariablesStore.js'
import { ActionSetPropertiesButton } from './ActionSetPropertiesButton.js'
import {
	EditDurationGroupPropertiesModal,
	type EditDurationGroupPropertiesModalRef,
} from './EditDurationGroupPropertiesModal.js'

interface EditActionsReleaseProps {
	controlId: SomeControlId
	location: ControlLocation | undefined
	action_sets: ActionSetsModel
	stepId: string
	service: IControlActionStepsAndSetsService
	removeSet: (stepId: string, setId: number) => void
	localVariablesStore: LocalVariablesStore
}

export function EditActionsRelease({
	controlId,
	location,
	action_sets,
	stepId,
	service,
	removeSet,
	localVariablesStore,
}: EditActionsReleaseProps): React.JSX.Element {
	const editRef = useRef<EditDurationGroupPropertiesModalRef>(null)

	const renameMutation = useMutationExt(trpc.controls.actionSets.rename.mutationOptions())
	const setRunWhileHeldMutation = useMutationExt(trpc.controls.actionSets.setRunWhileHeld.mutationOptions())

	const configureSet = useCallback(
		(oldIdNumber: number, actionSet: DurationActionSetModel) => {
			if (editRef.current) {
				const { runWhileHeld, controlEvents } = actionSet
				editRef.current?.show(
					oldIdNumber,
					runWhileHeld,
					controlEvents,
					(newId: number, newRunWhileHeld: boolean, newControlEvents: boolean) => {
						if (!isNaN(newId)) {
							const renamePromise =
								newId === oldIdNumber
									? Promise.resolve(true)
									: renameMutation.mutateAsync({ controlId, stepId, oldSetId: oldIdNumber, newSetId: newId })

							renamePromise
								.then(async (renamed) => {
									if (!renamed) return

									if (newRunWhileHeld !== runWhileHeld) {
										await setRunWhileHeldMutation
											.mutateAsync({ controlId, stepId, setId: newId, runWhileHeld: newRunWhileHeld })
											.catch((e) => {
												console.error('Failed to set runWhileHeld:', e)
											})
									}
									if (newControlEvents !== controlEvents) {
										service.setControlEvents(stepId, newId, newControlEvents)
									}
								})
								.catch((e) => {
									console.error('Failed to rename set:', e)
								})
						}
					}
				)
			}
		},
		[renameMutation, setRunWhileHeldMutation, service, controlId, stepId]
	)

	const candidate_sets: [number, DurationActionSetModel][] = []
	for (const [key, actionSet] of Object.entries(action_sets)) {
		const id = Number(key)
		if (!isNaN(id) && actionSet?.type === 'duration') candidate_sets.push([id, actionSet])
	}
	candidate_sets.sort((a, b) => a[0] - b[0])

	const components = candidate_sets.map(([id, actionSet]) => {
		const runWhileHeld = actionSet.runWhileHeld
		const ident = runWhileHeld ? `Held for ${id}ms` : `Release after ${id}ms`
		const icon = runWhileHeld ? faStopwatch : faClock
		const iconColor = runWhileHeld ? 'text-tone-warning-text' : 'text-muted'

		return (
			<MyErrorBoundary key={id}>
				<ControlEntitiesEditor
					key={id}
					heading={
						<div className="flex items-center gap-2">
							<FontAwesomeIcon icon={icon} className={`${iconColor} text-xs`} />
							<span>{ident} actions</span>
						</div>
					}
					headingActions={[
						<ExecutionModeButton
							key="executionMode"
							value={actionSet.executionMode}
							setValue={(mode) => service.setExecutionMode(stepId, id, mode)}
						/>,
						<Button key="rename" title="Configure" size="sm" onClick={() => configureSet(id, actionSet)}>
							<FontAwesomeIcon icon={faPencil} />
						</Button>,
						<Button
							key="delete"
							title="Delete step"
							size="sm"
							onClick={() => removeSet(stepId, id)}
							variant="ghost"
							color="danger"
						>
							<FontAwesomeIcon icon={faTrash} />
						</Button>,
					]}
					controlId={controlId}
					location={location}
					listId={{ stepId, setId: id }}
					entities={actionSet.actions}
					entityType={EntityModelType.Action}
					entityTypeLabel="action"
					feedbackListType={null}
					executionMode={actionSet.executionMode}
					localVariablesStore={localVariablesStore}
					localVariablePrefix={null}
				/>
			</MyErrorBoundary>
		)
	})

	return (
		<>
			<EditDurationGroupPropertiesModal ref={editRef} />

			<MyErrorBoundary>
				<ControlEntitiesEditor
					heading={
						<div className="flex items-center gap-2">
							<FontAwesomeIcon icon={faHand} className="text-secondary text-xs" />
							<span>{candidate_sets.length ? 'Short release actions' : 'Release actions'}</span>
						</div>
					}
					headingActions={[
						<ExecutionModeButton
							key="executionMode"
							value={action_sets.up.executionMode}
							setValue={(mode) => service.setExecutionMode(stepId, 'up', mode)}
						/>,
						<ActionSetPropertiesButton
							key="properties"
							controlEvents={action_sets.up.controlEvents}
							setControlEvents={(enabled) => service.setControlEvents(stepId, 'up', enabled)}
						/>,
					]}
					controlId={controlId}
					location={location}
					listId={{ stepId, setId: 'up' }}
					entities={action_sets.up.actions}
					entityType={EntityModelType.Action}
					entityTypeLabel="action"
					feedbackListType={null}
					executionMode={action_sets.up.executionMode}
					localVariablesStore={localVariablesStore}
					localVariablePrefix={null}
				/>
			</MyErrorBoundary>

			{components}
		</>
	)
}
