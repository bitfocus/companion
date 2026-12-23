import { faQuestionCircle } from '@fortawesome/free-solid-svg-icons'
import { useSubscription } from '@trpc/tanstack-react-query'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useId, useMemo } from 'react'
import type { JsonValue } from 'type-fest'
import {
	isCustomConnectionId,
	isInternalConnectionId,
	isVirtualConnectionId,
} from '@companion-app/shared/ConnectionId.js'
import { ParseControlId, type SomeControlId } from '@companion-app/shared/ControlId.js'
import { isLabelValid } from '@companion-app/shared/Label.js'
import type { ClientEntityDefinition } from '@companion-app/shared/Model/EntityDefinitionModel.js'
import {
	EntityModelType,
	FeedbackEntitySubType,
	isInternalUserValueFeedback,
	type SomeEntityModel,
} from '@companion-app/shared/Model/EntityModel.js'
import {
	isFieldDisabledForControl,
	type CompanionInputFieldCheckboxExtended,
	type ExpressionOrValue,
} from '@companion-app/shared/Model/Options.js'
import { StaticAlert } from '~/Components/Alert.js'
import { CopyButton } from '~/Components/CopyButton.js'
import { Form, FormLabel } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid'
import { InlineHelpIcon } from '~/Components/InlineHelp.js'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { SwitchInputField } from '~/Components/SwitchInputField.js'
import { VariableValueDisplay } from '~/Components/VariableValueDisplay.js'
import { useOptionsVisibility } from '~/Hooks/useOptionsAndIsVisible.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { LoadingBar } from '~/Resources/Loading.js'
import { trpc } from '~/Resources/TRPC.js'
import { PreventDefaultHandler } from '~/Resources/util.js'
import type { IEntityEditorActionService } from '~/Services/Controls/ControlEntitiesService.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { TextInputFieldSimple } from '../../Components/TextInputField.js'
import VariableInputGroup from '../../Components/VariableInputGroup.js'
import type { LocalVariablesStore } from '../LocalVariablesStore.js'
import { OptionButtonPreview } from '../OptionButtonPreview.js'
import { OptionsInputField } from '../OptionsInputField.js'
import { EntityChangeConnection } from './EntityChangeConnection.js'
import { EntityChangeCustomDefinition } from './EntityChangeCustomDefinition.js'
import { useEntityEditorContext, type LocalVariableOutputs } from './EntityEditorContext.js'
import { LayeredStylesOverrides } from './LayeredStylesOverrides.js'
import { StoreResultFields } from './StoreResultFields.js'

interface EntityCommonCellsProps {
	entity: SomeEntityModel
	entityTypeLabel: string
	feedbackListType: FeedbackEntitySubType | null
	entityDefinition: ClientEntityDefinition | undefined
	service: IEntityEditorActionService
}

export const EntityCommonCells = observer(function EntityCommonCells({
	entity,
	entityTypeLabel,
	feedbackListType,
	entityDefinition,
	service,
}: EntityCommonCellsProps): React.JSX.Element {
	const { location, localVariablePrefix, controlId, readonly, localVariablesStore, localVariableOutputs } =
		useEntityEditorContext()
	const { connections } = useContext(RootAppStoreContext)

	const isConnectionEnabled =
		isVirtualConnectionId(entity.connectionId) || !!connections.connections.get(entity.connectionId)?.enabled

	const showButtonPreview = isInternalConnectionId(entity?.connectionId) && entityDefinition?.showButtonPreview

	const controlKind = controlId ? (ParseControlId(controlId)?.type ?? null) : null
	const visibleOptions = useMemo(
		() => entityDefinition?.options.filter((opt) => !isFieldDisabledForControl(opt, controlKind)),
		[entityDefinition?.options, controlKind]
	)

	const optionVisibility = useOptionsVisibility(visibleOptions, entity?.options)

	const setInverted = useCallback(
		(_k: string, inverted: ExpressionOrValue<JsonValue | undefined>) => {
			service.setInverted(inverted.isExpression ? inverted : { isExpression: false, value: !!inverted.value })
		},
		[service]
	)

	const variableNameId = useId()

	return (
		<>
			<div className="entity-cells-wrapper">
				{showButtonPreview && controlId && (
					<div className="cell-button-preview">
						<OptionButtonPreview controlId={controlId} options={entity.options} />
					</div>
				)}

				<Form row className="sm:gap-2 grow" onSubmit={PreventDefaultHandler}>
					{entity.type === EntityModelType.Feedback && localVariablePrefix && controlId && (
						<>
							<MyErrorBoundary>
								<FormLabel htmlFor={variableNameId} sm={4} column="sm">
									Variable name
									<InlineHelpIcon className="ms-1">
										The name to give this value as a {localVariablePrefix} variable
										{localVariablesStore?.hasReservedNames &&
											". It can't have the id of an input, as each input is a local variable of a placed button"}
									</InlineHelpIcon>
									<CopyButton
										size="sm"
										title="Copy variable name"
										className="ps-0 py-0 align-middle"
										color="primary"
										variant="ghost"
										text={`$(${localVariablePrefix}:${entity.variableName ?? ''})`}
									/>
								</FormLabel>
								<Grid.Col sm={8}>
									<TextInputFieldSimple
										id={variableNameId}
										value={entity.variableName ?? ''}
										setValue={service.setVariableName}
										checkValid={(str) => str === '' || (isLabelValid(str) && !localVariablesStore?.isNameReserved(str))}
										disabled={readonly}
									/>
								</Grid.Col>
							</MyErrorBoundary>

							<MyErrorBoundary>
								<EntityLocalVariableValueField
									controlId={controlId}
									entity={entity}
									localVariablesStore={localVariablesStore}
									readonly={readonly}
									service={service}
								/>
							</MyErrorBoundary>
						</>
					)}

					<EntityChangeConnection entityConnectionId={entity.connectionId} setConnectionId={service.setConnection} />

					{isCustomConnectionId(entity.connectionId) && (
						<EntityChangeCustomDefinition
							entityType={entity.type}
							definitionId={entity.definitionId}
							setDefinitionId={service.setCustomDefinition}
						/>
					)}

					{!!entityDefinition &&
						entityDefinition.entityType === EntityModelType.Feedback &&
						entityDefinition.feedbackType === FeedbackEntitySubType.Boolean &&
						entityDefinition.showInvert !== false && (
							<MyErrorBoundary>
								<OptionsInputField
									isLocatedInGrid={!!location}
									entityType={entity.type}
									allowInternalFields={isVirtualConnectionId(entity.connectionId)}
									controlId={controlId}
									option={FeedbackInvertOption}
									value={'isInverted' in entity ? entity.isInverted : undefined}
									setValue={setInverted}
									visibility={true}
									readonly={readonly}
									localVariablesStore={localVariablesStore}
									fieldSupportsExpression={!entityDefinition.invertDisableAutoExpression}
								/>
							</MyErrorBoundary>
						)}

					{!entityDefinition && (
						<NonIdealState
							className="pt-2 pb-0"
							icon={faQuestionCircle}
							text={
								!isConnectionEnabled
									? `This ${entityTypeLabel} is not editable while the connection is not running`
									: `This is not a known ${entityTypeLabel}`
							}
						/>
					)}

					{visibleOptions?.map((opt, i) => (
						<MyErrorBoundary key={i}>
							<OptionsInputField
								key={i}
								isLocatedInGrid={!!location}
								entityType={entity.type}
								allowInternalFields={isVirtualConnectionId(entity.connectionId)}
								controlId={controlId}
								option={opt}
								value={(entity.options || {})[opt.id]}
								setValue={service.setValue}
								visibility={optionVisibility.get(opt.id) ?? true}
								readonly={readonly}
								localVariablesStore={localVariablesStore}
								fieldSupportsExpression={!opt.disableAutoExpression}
								allRawOptions={entity.options || {}}
							/>
						</MyErrorBoundary>
					))}

					{entityDefinition?.entityType === EntityModelType.Action &&
						!!entityDefinition.actionHasResult &&
						!!service.setRawStoreResult &&
						controlId && (
							<StoreResultFields
								label="Store Action Result"
								tooltip="The action result will be stored here"
								isLocatedInGrid={!!location}
								controlId={controlId}
								storeResult={entity.type === EntityModelType.Action ? entity.storeResult : undefined}
								setStoreResult={service.setRawStoreResult}
								readonly={readonly}
								localVariablesStore={localVariablesStore}
							/>
						)}

					{entity.type === EntityModelType.Action &&
						entityDefinition?.entityType === EntityModelType.Action &&
						!!service.setRawOutputTarget &&
						!!controlId &&
						entityDefinition.actionOutputs?.map((output) => (
							<StoreResultFields
								key={output.id}
								label={`Store ${output.label || output.id}`}
								tooltip="This output of the custom action will be stored here"
								isLocatedInGrid={!!location}
								controlId={controlId}
								storeResult={entity.outputTargets?.[output.id]}
								setStoreResult={(target) => service.setRawOutputTarget?.(output.id, target ?? null)}
								readonly={readonly}
								localVariablesStore={localVariablesStore}
							/>
						))}

					{/* After the options, as where a result is stored is */}
					{localVariableOutputs &&
						entity.type === EntityModelType.Feedback &&
						isInternalUserValueFeedback(entity) &&
						!!entity.variableName && (
							<MyErrorBoundary>
								<EntityLocalVariableOutputFields
									variableName={entity.variableName}
									outputs={localVariableOutputs}
									readonly={readonly}
								/>
							</MyErrorBoundary>
						)}

					{!!entity &&
						entityDefinition?.entityType === EntityModelType.Feedback &&
						entity.type === EntityModelType.Feedback &&
						feedbackListType === FeedbackEntitySubType.StyleOverride &&
						!entityDefinition.feedbackDisableStyleOverrides &&
						!entityDefinition.feedbackStyleOverridesUnsupported && (
							<LayeredStylesOverrides
								feedback={entity}
								feedbackType={entityDefinition.feedbackType}
								service={service}
								localVariablesStore={localVariablesStore}
							/>
						)}
				</Form>
			</div>
		</>
	)
})

/**
 * Whether a user value is an output of the custom action it is in, written to wherever its caller chooses, and its label
 */
function EntityLocalVariableOutputFields({
	variableName,
	outputs,
	readonly,
}: {
	variableName: string
	outputs: LocalVariableOutputs
	readonly: boolean
}) {
	const outputFieldId = useId()
	const labelFieldId = useId()

	const label = outputs.labels.get(variableName)
	const isOutput = label !== undefined

	return (
		<>
			<FormLabel htmlFor={outputFieldId} sm={4} column="sm">
				Output to caller
				<InlineHelpIcon className="ms-1">
					Each time a run sets this variable, its value is written to wherever the calling action chooses
				</InlineHelpIcon>
			</FormLabel>
			<Grid.Col sm={8}>
				<SwitchInputField
					id={outputFieldId}
					value={isOutput}
					setValue={(value) => outputs.setOutput(variableName, value ? '' : null)}
					disabled={readonly}
				/>
			</Grid.Col>

			{isOutput && (
				<>
					<FormLabel htmlFor={labelFieldId} sm={4} column="sm">
						Output label
					</FormLabel>
					<Grid.Col sm={8}>
						<TextInputFieldSimple
							id={labelFieldId}
							value={label}
							placeholder={variableName}
							setValue={(value) => outputs.setOutput(variableName, value)}
							disabled={readonly}
						/>
					</Grid.Col>
				</>
			)}
		</>
	)
}

const EntityLocalVariableValueField = observer(function EntityLocalVariableValueField({
	controlId,
	entity,
	localVariablesStore,
	readonly,
	service,
}: {
	controlId: SomeControlId
	entity: SomeEntityModel
	localVariablesStore: LocalVariablesStore | null
	readonly: boolean
	service: IEntityEditorActionService
}) {
	const invertFieldId = useId()

	if (!localVariablesStore || entity.type !== EntityModelType.Feedback) return null

	return (
		<MyErrorBoundary>
			<FormLabel htmlFor={invertFieldId} sm={4} column="sm">
				Current Value
			</FormLabel>
			<Grid.Col sm={8}>
				{isInternalConnectionId(entity.connectionId) && entity.definitionId === 'user_value' ? (
					<VariableInputGroup
						id={invertFieldId}
						disabled={!entity.variableName || readonly}
						title={
							!entity.variableName ? 'The variable must have a name before it can have a current value' : undefined
						}
						value={entity.variableName ? localVariablesStore.getValue(entity.variableName) : undefined}
						setValue={service.setVariableValue}
					/>
				) : entity.variableName ? (
					<LocalVariableCurrentValue controlId={controlId} name={entity.variableName} />
				) : (
					<small>Variable is not active (the name is empty)</small>
				)}
			</Grid.Col>
		</MyErrorBoundary>
	)
})

function LocalVariableCurrentValue({ controlId, name }: { controlId: SomeControlId; name: string }) {
	const sub = useSubscription(
		trpc.preview.expressionStream.watchExpression.subscriptionOptions(
			{
				controlId: controlId,
				expression: `$(local:${name})`,
				isVariableString: false,
			},
			{}
		)
	)

	if (!sub.data) {
		return <LoadingBar />
	}

	if (!sub.data.ok) {
		return <StaticAlert color="danger">Error: {sub.data.error}</StaticAlert>
	}

	return <VariableValueDisplay value={sub.data.value} />
}

const FeedbackInvertOption: CompanionInputFieldCheckboxExtended = {
	id: 'isInverted',
	type: 'checkbox',
	default: false,
	label: 'Invert',
	tooltip: 'If checked, the behaviour of this feedback is inverted',
	displayToggle: true,
}
