import { faChevronLeft, faChevronRight, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import './ButtonEditorTabs.css'
import { observer } from 'mobx-react-lite'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GetStepIds } from '@companion-app/shared/Controls.js'
import type { ActionStepOptions } from '@companion-app/shared/Model/ActionModel.js'
import type { NormalButtonRuntimeProps, NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { Button } from '~/Components/Button'
import { DuplicateIcon } from '~/Components/DuplicateIcon.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { TabArea } from '~/Components/TabArea.js'
import { TextInputFieldSimple } from '~/Components/TextInputField.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { useControlActionStepsAndSetsService } from '~/Services/Controls/ControlActionStepsAndSetsService.js'
import type { LocalVariablesStore } from '../../Controls/LocalVariablesStore.js'
import { ControlActionStepTab } from './ControlActionStepTab.js'
import { LiveStepDot } from './LiveStep.js'
import type { ButtonEditorMainTabState } from './useButtonEditorMainTab.js'

export function ButtonEditorTabBar({ tabs, activeTab, setActiveTab }: ButtonEditorMainTabState): React.JSX.Element {
	return (
		<TabArea.Root variant="pills" value={activeTab} onValueChange={setActiveTab}>
			<TabArea.List>
				{tabs.map((tab) => (
					<TabArea.Tab key={tab.id} value={tab.id} title={tab.name}>
						<div className="flex items-center gap-1.5">
							<span>{tab.name}</span>
							{tab.count !== undefined && (
								<span className="px-1.5 py-0.5 rounded-full text-3xs font-semibold bg-primary/20 text-primary">
									{tab.count}
								</span>
							)}
						</div>
					</TabArea.Tab>
				))}
			</TabArea.List>
		</TabArea.Root>
	)
}

interface ButtonEditorTabsProps {
	controlId: SomeControlId
	location: ControlLocation | undefined
	steps: NormalButtonSteps
	disabledSetStep: boolean
	runtimeProps: NormalButtonRuntimeProps
	rotaryActions: boolean
	localVariablesStore: LocalVariablesStore
	/** From useButtonEditorMainTab; the tab bar itself is rendered in the edit button summary card */
	activeMainTab: string
	/** The action step being edited, or null for the first */
	stepId: string | null
	setStepId: (stepId: string | null) => void
	children?: (currentTab: string) => React.ReactNode
}

export const ButtonEditorTabs = observer(function ButtonEditorTabs({
	controlId,
	location,
	steps,
	disabledSetStep,
	runtimeProps,
	rotaryActions,
	localVariablesStore,
	activeMainTab,
	stepId,
	setStepId,
	children,
}: ButtonEditorTabsProps): React.JSX.Element {
	const confirmRef = useRef<GenericConfirmModalRef>(null)

	const stepKeys = useMemo(() => GetStepIds(steps), [steps])

	const currentStepKey = stepId !== null && stepKeys.includes(stepId) ? stepId : stepKeys[0] || '0'
	const selectedIndex = stepKeys.indexOf(currentStepKey)

	// The first step is the one shown when none is named, so it is written as none
	const setSelectedStepId = useCallback(
		(nextStepId: string) => setStepId(nextStepId === stepKeys[0] ? null : nextStepId),
		[setStepId, stepKeys]
	)

	// A step which has gone (or a stale link to one) shows the first; say so
	const missingStep =
		activeMainTab === 'actions' && stepId !== null && stepKeys.length > 0 && !stepKeys.includes(stepId)
	useEffect(() => {
		if (missingStep) setStepId(null)
	}, [missingStep, setStepId])

	const service = useControlActionStepsAndSetsService(controlId, confirmRef, (newStepKey) => {
		if (newStepKey.startsWith('step:')) {
			setSelectedStepId(newStepKey.slice(5))
		}
	})

	const selectedStepProps = steps[currentStepKey]

	return (
		<>
			<GenericConfirmModal ref={confirmRef} />

			<div className="edit-sticky-body">
				{activeMainTab === 'actions' ? (
					<>
						{/* Inside Actions: Modern Step Navigator Bar */}
						<div className="button-editor-steps flex items-center justify-between gap-3 p-1.5 bg-surface-muted/50 rounded-xl border border-border/70 flex-wrap">
							<div className="flex items-center gap-1.5 flex-wrap">
								<span className="text-3xs font-semibold uppercase tracking-wider text-muted px-1.5">Steps:</span>
								{stepKeys.map((stepId, i) => (
									<StepPill
										key={stepId}
										controlId={controlId}
										stepId={stepId}
										stepIndex={i}
										stepOptions={steps[stepId]?.options}
										isSelected={stepId === currentStepKey}
										isCurrent={runtimeProps.current_step_id === stepId}
										onSelect={() => setSelectedStepId(stepId)}
									/>
								))}

								<Button
									variant="ghost"
									size="sm"
									onClick={service.appendStep}
									title="Add another step (for latching / toggle buttons)"
									className="text-xs px-2 py-1 flex items-center gap-1"
								>
									<FontAwesomeIcon icon={faPlus} className="text-2xs" />
									<span className="text-3xs font-medium">Add Step</span>
								</Button>
							</div>

							{stepKeys.length > 1 && (
								<div className="flex items-center gap-1 shrink-0">
									<Button
										variant="ghost"
										size="sm"
										disabled={runtimeProps.current_step_id === currentStepKey || disabledSetStep}
										onClick={() => service.setCurrentStep(currentStepKey)}
										title="Make this step the current active live step"
										className={`text-3xs px-2 py-0.5 font-medium rounded-md ${
											runtimeProps.current_step_id === currentStepKey
												? 'bg-tone-good-fill/10 text-tone-good-text border border-tone-good-fill/20'
												: 'text-action-text hover:text-body'
										}`}
									>
										{runtimeProps.current_step_id === currentStepKey ? '● Live' : 'Set Live'}
									</Button>

									<Button
										variant="ghost"
										size="sm"
										title="Move step left"
										disabled={selectedIndex === 0}
										onClick={() => service.swapSteps(currentStepKey, stepKeys[selectedIndex - 1])}
										className="p-1"
									>
										<FontAwesomeIcon icon={faChevronLeft} className="text-xs" />
									</Button>
									<Button
										variant="ghost"
										size="sm"
										title="Move step right"
										disabled={selectedIndex === stepKeys.length - 1}
										onClick={() => service.swapSteps(currentStepKey, stepKeys[selectedIndex + 1])}
										className="p-1"
									>
										<FontAwesomeIcon icon={faChevronRight} className="text-xs" />
									</Button>
									<Button
										variant="ghost"
										size="sm"
										title="Duplicate step"
										onClick={() => service.duplicateStep(currentStepKey)}
										className="p-1"
									>
										<DuplicateIcon />
									</Button>
									<Button
										variant="ghost"
										size="sm"
										title="Delete step"
										onClick={() => service.removeStep(currentStepKey)}
										className="p-1"
										color="danger"
									>
										<FontAwesomeIcon icon={faTrash} className="text-xs" />
									</Button>
								</div>
							)}
						</div>

						{selectedStepProps && (
							<ControlActionStepTab
								service={service}
								controlId={controlId}
								location={location}
								rotaryActions={rotaryActions}
								stepKeys={stepKeys}
								selectedIndex={selectedIndex}
								selectedKey={currentStepKey}
								selectedStepProps={selectedStepProps}
								localVariablesStore={localVariablesStore}
								disabledSetStep={disabledSetStep}
							/>
						)}
					</>
				) : (
					children && children(activeMainTab)
				)}
			</div>
		</>
	)
})

interface StepPillProps {
	controlId: SomeControlId
	stepId: string
	stepIndex: number
	stepOptions: ActionStepOptions | undefined
	isSelected: boolean
	isCurrent: boolean
	onSelect: () => void
}

function StepPill({ controlId, stepId, stepIndex, stepOptions, isSelected, isCurrent, onSelect }: StepPillProps) {
	const name = stepOptions?.name ? `${stepOptions.name} (${stepIndex + 1})` : `Step ${stepIndex + 1}`
	const renameStepMutation = useMutationExt(trpc.controls.steps.rename.mutationOptions())

	const [editingSize, setEditingSize] = useState<{ width: number; height: number } | null>(null)

	const doRename = useCallback(
		(newName: string) => {
			renameStepMutation.mutateAsync({ controlId, stepId, newName }).catch((e) => {
				console.error('Failed to rename step:', e)
			})
		},
		[renameStepMutation, controlId, stepId]
	)

	const liveDot = isCurrent && <LiveStepDot pulse={!isSelected} />

	if (editingSize) {
		return (
			<div
				className={`button button-pill button-sm button-step-rename${isSelected ? ' active' : ''}`}
				style={editingSize}
			>
				{liveDot}
				<TextInputFieldSimple
					id={undefined}
					value={stepOptions?.name ?? ''}
					setValue={doRename}
					tooltip="Step name"
					onBlur={() => setEditingSize(null)}
					onKeyDown={(e) => {
						if (e.key === 'Enter' || e.key === 'Escape') setEditingSize(null)
					}}
					autoFocus
				/>
			</div>
		)
	}

	return (
		<Button
			variant="pill"
			size="sm"
			active={isSelected}
			onClick={onSelect}
			onDoubleClick={(e) => {
				const { width, height } = e.currentTarget.getBoundingClientRect()
				setEditingSize({ width, height })
			}}
		>
			{liveDot}
			<span>{name}</span>
		</Button>
	)
}
