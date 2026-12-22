import { faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { observer } from 'mobx-react-lite'
import { useCallback } from 'react'
import type { ClientEntityDefinition } from '@companion-app/shared/Model/EntityDefinitionModel.js'
import { EntityModelType, type EntityOwner, type SomeEntityModel } from '@companion-app/shared/Model/EntityModel.js'
import { EditorRow, useNoteEditor, type EditorRowParent } from '~/Components/EditorRow.js'
import { LearnButton } from '~/Components/LearnButton.js'
import { VariableValueDisplayPopover } from '~/Components/VariableValueDisplay.js'
import type { IEntityEditorActionService } from '~/Services/Controls/ControlEntitiesService.js'
import type { LocalVariablesStore } from '../LocalVariablesStore.js'
import { ConnectionStatusDot } from './ConnectionStatusDot.js'
import { getEntityRowHeaderDisplay } from './EntityRowHeaderDisplay.js'

interface EntityCellControlProps {
	service: IEntityEditorActionService
	entityTypeLabel: string
	entity: SomeEntityModel
	entityDefinition: ClientEntityDefinition | undefined
	connectionLabel: string
	ownerId: EntityOwner | null
	isPanelCollapsed: boolean
	canCollapse: boolean
	setPanelCollapsed: (collapsed: boolean) => void
	definitionName: string
	readonly: boolean
	localVariablesStore: LocalVariablesStore | null
	localVariablePrefix: string | null
}

export const EntityRowHeader = observer(function EntityRowHeader({
	service,
	entityTypeLabel,
	entity,
	entityDefinition,
	connectionLabel,
	ownerId,
	isPanelCollapsed,
	canCollapse,
	setPanelCollapsed,
	definitionName,
	readonly,
	localVariablesStore,
	localVariablePrefix,
}: EntityCellControlProps) {
	const note = useNoteEditor()

	const toggleCollapse = useCallback(() => {
		if (!canCollapse) return
		if (!isPanelCollapsed) note.setEditing(false)
		setPanelCollapsed(!isPanelCollapsed)
	}, [canCollapse, isPanelCollapsed, setPanelCollapsed, note])

	// When a local variable is collapsed, show its name and current value instead of the definition name
	const { headline, localVariableValueName } = getEntityRowHeaderDisplay(
		entity,
		ownerId,
		definitionName,
		isPanelCollapsed,
		localVariablePrefix
	)

	const isCollapsedLocalVariable =
		isPanelCollapsed && !!localVariablePrefix && entity.type === EntityModelType.Feedback && !ownerId

	let cleanDefinitionName = definitionName
	if (connectionLabel && cleanDefinitionName.toLowerCase().startsWith(`${connectionLabel.toLowerCase()}:`)) {
		cleanDefinitionName = cleanDefinitionName.slice(connectionLabel.length + 1).trim()
	}

	let cleanHeadline = isCollapsedLocalVariable ? headline : cleanDefinitionName
	if (
		isCollapsedLocalVariable &&
		connectionLabel &&
		cleanHeadline.toLowerCase().startsWith(`${connectionLabel.toLowerCase()}:`)
	) {
		cleanHeadline = cleanHeadline.slice(connectionLabel.length + 1).trim()
	}

	const connectionParent: EditorRowParent | null = connectionLabel
		? { label: connectionLabel, indicator: <ConnectionStatusDot connectionId={entity.connectionId} /> }
		: null

	return (
		<EditorRow.Header
			onToggleCollapsed={canCollapse ? toggleCollapse : null}
			controls={
				<EditorRow.NoteControls
					itemLabel={entityTypeLabel}
					note={note}
					headline={entity.headline}
					setHeadline={service.setHeadline ?? null}
					isCollapsed={isPanelCollapsed}
					readonly={readonly}
				>
					{!isPanelCollapsed && entityDefinition?.hasLearn && !!service.performLearn && (
						<LearnButton
							id={entity.id}
							doLearn={service.performLearn}
							doCancel={service.cancelLearn}
							disabled={readonly}
						/>
					)}
					<EditorRow.DuplicateButton
						itemLabel={entityTypeLabel}
						disabled={readonly}
						onClick={service.performDuplicate}
					/>
					<EditorRow.RemoveButton itemLabel={entityTypeLabel} disabled={readonly} onClick={service.performDelete} />
					{!!service.setEnabled && (
						<EditorRow.EnabledSwitch
							itemLabel={entityTypeLabel}
							enabled={!entity.disabled}
							setEnabled={service.setEnabled}
						/>
					)}
					{canCollapse && (
						<EditorRow.CollapseButton
							itemLabel={entityTypeLabel}
							isCollapsed={isPanelCollapsed}
							onClick={toggleCollapse}
						/>
					)}
				</EditorRow.NoteControls>
			}
		>
			<div className="flex flex-col flex-1 min-w-0 gap-0.5">
				{localVariableValueName !== null && localVariablesStore ? (
					<div className="cell-name-local-variable">
						<EditorRow.PathLine
							parent={connectionParent}
							singleLine={true}
							className="cell-name-local-variable-label font-semibold text-xs text-body"
						>
							{cleanHeadline}
						</EditorRow.PathLine>
						<div className="cell-name-local-variable-value">
							<VariableValueDisplayPopover
								value={localVariablesStore.getValue(localVariableValueName)}
								showCopy={false}
							/>
						</div>
					</div>
				) : isCollapsedLocalVariable ? (
					<EditorRow.Title parent={connectionParent} isCollapsed={isPanelCollapsed}>
						{cleanHeadline}
					</EditorRow.Title>
				) : (
					<EditorRow.Name
						title={cleanHeadline}
						parent={connectionParent}
						headline={entity.headline}
						setHeadline={service.setHeadline ?? null}
						note={note}
						placeholder="Add a note"
						isCollapsed={isPanelCollapsed}
						readonly={readonly}
					/>
				)}

				{entityDefinition?.warning && (
					<span className="text-3xs text-tone-warning-text leading-snug">
						<FontAwesomeIcon icon={faTriangleExclamation} className="me-1" />
						{entityDefinition.warning}
					</span>
				)}
			</div>
		</EditorRow.Header>
	)
})
