import { EditPanelSaveFooter } from '~/Components/EditPanelSaveFooter.js'
import { getErrorMessage, logUnexpectedError } from '~/Resources/TRPCErrors.js'
import './InstanceEditPanel.css'
import {
	faArrowsRotate,
	faCircleCheck,
	faCircleExclamation,
	faFlask,
	faLock,
	faPowerOff,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useSubscription } from '@trpc/tanstack-react-query'
import classNames from 'classnames'
import { observable } from 'mobx'
import { observer } from 'mobx-react-lite'
import React, { useCallback, useContext, useId, useMemo, useState } from 'react'
import {
	InstanceVersionUpdatePolicy,
	ModuleInstanceType,
	type ClientInstanceConfigBase,
} from '@companion-app/shared/Model/Instance.js'
import type { ClientModuleInfo } from '@companion-app/shared/Model/ModuleInfo.js'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { capitalize } from '@companion-app/shared/Util.js'
import { DismissableAlert, StaticAlert } from '~/Components/Alert.js'
import { Button } from '~/Components/Button.js'
import { EditSectionCard } from '~/Components/EditSectionCard.js'
import { Form, FormLabel } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid'
import { InlineHelpIcon } from '~/Components/InlineHelp.js'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { Note } from '~/Components/Note.js'
import { StatusBadge } from '~/Components/StatusBadge.js'
import { SwitchInputField } from '~/Components/SwitchInputField.js'
import { TextInputFieldSimple } from '~/Components/TextInputField.js'
import { StaticTextFieldText } from '~/Controls/StaticTextField.js'
import { useSaveShortcut } from '~/Hooks/useSaveShortcut.js'
import { InstanceConfigButtonField } from '~/Instances/InstanceEdit/InstanceConfigButtonField.js'
import { InstanceEditField } from '~/Instances/InstanceEdit/InstanceEditField.js'
import type { InstanceEditPanelService } from '~/Instances/InstanceEdit/InstanceEditPanelService.js'
import { InstanceEditPanelStore, isConfigFieldSecret } from '~/Instances/InstanceEdit/InstanceEditPanelStore.js'
import { InstanceSecretField } from '~/Instances/InstanceEdit/InstanceSecretField.js'
import { InstanceTlsTrustField } from '~/Instances/InstanceEdit/InstanceTlsTrustField.js'
import { UpdateInstanceToLatestBadge } from '~/Instances/UpdateInstanceToLatestBadge.js'
import { getModuleVersionInfo } from '~/Instances/Util.js'
import { ModuleDeprecationAlert, useModuleDeprecation } from '~/Modules/ModuleDeprecation.js'
import { LoadingRetryOrError } from '~/Resources/Loading.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { InstanceVersionChangeButton } from '../../Instances/InstanceEdit/InstanceVersionChangeButton.js'

interface InstanceGenericEditPanelProps<TConfig extends ClientInstanceConfigBase> {
	instanceInfo: TConfig
	service: InstanceEditPanelService<TConfig>
	changeModuleDangerMessage: React.ReactNode
	cannotEnableReason?: string | null
}

export const InstanceGenericEditPanel = observer(function InstanceGenericEditPanel<
	TConfig extends ClientInstanceConfigBase,
>({ instanceInfo, service, changeModuleDangerMessage, cannotEnableReason }: InstanceGenericEditPanelProps<TConfig>) {
	const { modules } = useContext(RootAppStoreContext)

	const panelStore = useMemo(() => new InstanceEditPanelStore(service, instanceInfo), [service, instanceInfo])

	// A single subscription drives the config-fields editor: the backend reports the current state
	// (loading / running-with-config / not-running / error) whenever anything relevant changes.
	useSubscription(
		service.watchConfig({
			onStarted: () => panelStore.applyState(null),
			onData: (state) => panelStore.applyState(state),
			onError: (error) => {
				console.error('Error in instance config subscription', error)
				panelStore.applyState({ type: 'error', message: 'Lost connection to the configuration' })
			},
		})
	)

	const moduleInfo = modules.getModuleInfo(panelStore.instanceInfo.moduleType, panelStore.instanceInfo.moduleId)

	const isSaving = useMemo(() => observable.box(false), [])
	const [saveError, setSaveError] = useState<string | null>(null)
	const performSave = useCallback(() => {
		if (isSaving.get()) return
		setSaveError(null)

		// Bail early if the form is not dirty
		if (!panelStore.isDirty()) return

		if (panelStore.isLoading) {
			setSaveError(`${capitalize(service.moduleTypeDisplayName)} is still loading, cannot save changes`)
			return
		}

		isSaving.set(true)

		service
			.saveConfig(panelStore)
			.catch((error) => {
				logUnexpectedError('Failed to save instance:', error)
				setSaveError(getErrorMessage(error))
			})
			.finally(() => {
				isSaving.set(false)
			})
	}, [service, panelStore, isSaving])

	useSaveShortcut(performSave)

	const discardChanges = useCallback(() => {
		setSaveError(null)
		panelStore.discardChanges()
	}, [panelStore])

	return (
		<>
			<Form
				className="edit-panel instance-edit-panel flex flex-col flex-1 min-h-0 overflow-hidden relative"
				onSubmit={(e) => {
					e.preventDefault()
					e.stopPropagation()
					performSave()
				}}
			>
				<div className="page-scroll edit-panel-scroll">
					{saveError && (
						<StaticAlert color="danger" className="mb-4">
							{saveError}
						</StaticAlert>
					)}

					<InstanceDeprecationAlert panelStore={panelStore} />

					{getModuleVersionInfo(moduleInfo, panelStore.instanceInfo.moduleVersionId)?.isRuntimeOverridden && (
						<StaticAlert color="warning" className="mb-4">
							This module version was built for a version of Node.js that is no longer supported, so Companion is
							running it on a newer one. It may not work correctly; check for a newer version of the module.
						</StaticAlert>
					)}

					{/* General Settings */}
					<EditSectionCard title="General Settings">
						<InstanceLabelInputField panelStore={panelStore} />
						<InstanceModuleVersionInputField
							panelStore={panelStore}
							moduleInfo={moduleInfo}
							changeModuleDangerMessage={changeModuleDangerMessage}
						/>
						<InstanceEnabledInputField panelStore={panelStore} cannotEnableReason={cannotEnableReason} />
					</EditSectionCard>

					{/* Dynamic Device Config */}
					<InstanceConfigArea panelStore={panelStore} />

					{/* Danger Zone */}
					<DangerZoneSection panelStore={panelStore} isSaving={isSaving.get()} />
				</div>

				<InstanceFormButtons panelStore={panelStore} isSaving={isSaving.get()} onDiscard={discardChanges} />
			</Form>
		</>
	)
})

/**
 * Why the module behind this instance should no longer be used, spelled out at the top of the panel.
 * Renders nothing when the module and the version in use are both current.
 */
const InstanceDeprecationAlert = observer(function InstanceDeprecationAlert<TConfig extends ClientInstanceConfigBase>({
	panelStore,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
}): React.JSX.Element | null {
	const { moduleType, moduleId, moduleVersionId } = panelStore.instanceInfo

	const deprecation = useModuleDeprecation(moduleType, moduleId, moduleVersionId)
	if (!deprecation) return null

	return <ModuleDeprecationAlert deprecation={deprecation} className="mb-4" />
})

function InstanceFieldLabel({ fieldInfo }: { fieldInfo: SomeCompanionInputField }) {
	// The button shows its own label
	if (fieldInfo.type === 'button') return null

	return (
		<>
			{fieldInfo.label}
			{fieldInfo.tooltip && <InlineHelpIcon className="ms-1">{fieldInfo.tooltip}</InlineHelpIcon>}
		</>
	)
}

const InstanceLabelInputField = observer(function InstanceLabelInputField<TConfig extends ClientInstanceConfigBase>({
	panelStore,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
}): React.JSX.Element {
	const labelId = useId()

	return (
		<div className="edit-field-row">
			<FormLabel htmlFor={labelId}>Label</FormLabel>
			<TextInputFieldSimple
				id={labelId}
				setValue={panelStore.setLabelValue}
				checkValid={panelStore.checkLabelIsValid}
				value={panelStore.labelValue}
				immediateValue
			/>
		</div>
	)
})

const InstanceModuleVersionInputField = observer(function InstanceModuleVersionInputField<
	TConfig extends ClientInstanceConfigBase,
>({
	panelStore,
	moduleInfo,
	changeModuleDangerMessage,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
	moduleInfo: ClientModuleInfo | undefined
	changeModuleDangerMessage: React.ReactNode
}): React.JSX.Element {
	const moduleVersionId = useId()

	const moduleVersion = getModuleVersionInfo(moduleInfo, panelStore.instanceInfo.moduleVersionId)

	return (
		<div className="edit-field-row">
			<FormLabel htmlFor={moduleVersionId}>Module Version</FormLabel>
			<div className="instance-module-version-row">
				<div className="instance-module-version-details">
					<span className="instance-module-version-value text-xs font-mono font-medium text-body">
						{moduleVersion?.displayName ?? panelStore.instanceInfo.moduleVersionId}
					</span>
					{panelStore.instanceInfo.moduleType === ModuleInstanceType.Connection && (
						<UpdateInstanceToLatestBadge instance={panelStore.instanceInfo} variant="label" />
					)}
					<UpdatePolicyLabel policy={panelStore.updatePolicy} />
				</div>

				<InstanceVersionChangeButton
					id={moduleVersionId}
					service={panelStore.service}
					currentModuleId={panelStore.instanceInfo.moduleId}
					currentVersionId={panelStore.instanceInfo.moduleVersionId}
					currentUpdatePolicy={panelStore.updatePolicy}
					changeModuleDangerMessage={changeModuleDangerMessage}
				/>
			</div>
		</div>
	)
})

function UpdatePolicyLabel({ policy }: { policy: InstanceVersionUpdatePolicy }): React.JSX.Element {
	const [icon, label] =
		policy === InstanceVersionUpdatePolicy.Manual
			? [faLock, 'Manual updates']
			: policy === InstanceVersionUpdatePolicy.Stable
				? [faArrowsRotate, 'Stable updates']
				: [faFlask, 'Stable + Beta']

	return (
		<StatusBadge
			tone="neutral"
			className="instance-update-policy"
			indicator={<FontAwesomeIcon icon={icon} className="text-3xs shrink-0" aria-hidden="true" />}
		>
			{label}
		</StatusBadge>
	)
}

const InstanceEnabledInputField = observer(function InstanceEnabledInputField<
	TConfig extends ClientInstanceConfigBase,
>({
	panelStore,
	cannotEnableReason,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
	cannotEnableReason?: string | null
}): React.JSX.Element {
	const enabledId = useId()

	const isEnabled = panelStore.enabled
	const canToggle = !cannotEnableReason || isEnabled

	return (
		<div className="edit-field-row">
			<FormLabel htmlFor={enabledId}>Enabled</FormLabel>
			<div className="shrink-0">
				<SwitchInputField
					id={enabledId}
					value={isEnabled}
					setValue={panelStore.setEnabled}
					disabled={!canToggle}
					tooltip={cannotEnableReason || undefined}
				/>
			</div>
			{cannotEnableReason && !isEnabled && (
				<div className="edit-field-help text-danger text-xs">{cannotEnableReason}</div>
			)}
		</div>
	)
})

const DangerZoneSection = observer(function DangerZoneSection<TConfig extends ClientInstanceConfigBase>({
	panelStore,
	isSaving,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
	isSaving: boolean
}): React.JSX.Element {
	const doDelete = useCallback(() => panelStore.service.deleteInstance(panelStore.labelValue), [panelStore])

	return (
		<EditSectionCard title={`Delete ${panelStore.service.moduleTypeDisplayName}`} danger>
			<div className="flex items-center justify-between gap-3">
				<div>
					<p className="text-xs text-muted mb-0">
						{panelStore.service.moduleType === ModuleInstanceType.Surface
							? 'Delete this surface integration. Its surfaces will disconnect, and any remote surfaces added through it will be removed.'
							: `Delete this ${panelStore.service.moduleTypeDisplayName} and remove its associated actions and feedbacks.`}
					</p>
				</div>
				<Button color="danger" size="sm" onClick={doDelete} disabled={isSaving || panelStore.isLoading}>
					Delete
				</Button>
			</div>
		</EditSectionCard>
	)
})

/**
 * Renders the config-fields area for an instance, driven entirely by the state reported by the config
 * subscription (disabled / loading / running-with-config / crashed / error).
 */
const InstanceConfigArea = observer(function InstanceConfigArea<TConfig extends ClientInstanceConfigBase>({
	panelStore,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
}): React.JSX.Element {
	const displayName = capitalize(panelStore.service.moduleTypeDisplayName)

	// A terminal failure (e.g. incompatible module version) - show the reported reason
	if (panelStore.loadError) {
		return (
			<EditSectionCard title="Configuration">
				<NonIdealState icon={faCircleExclamation}>
					{panelStore.loadError}
					<br />
					Please check the logs for more information.
				</NonIdealState>
			</EditSectionCard>
		)
	}

	// Crashed and not running
	if (panelStore.notRunningReason === 'crashed') {
		return (
			<EditSectionCard title="Configuration">
				<NonIdealState icon={faCircleExclamation}>
					{displayName} is not running.
					<br />
					Please check the logs for more information.
				</NonIdealState>
			</EditSectionCard>
		)
	}

	// Disabled (directly or via its collection), so there is nothing running to configure
	if (panelStore.notRunningReason === 'disabled' || panelStore.notRunningReason === 'missing') {
		return (
			<EditSectionCard title="Configuration">
				<Note tone="neutral" icon={faPowerOff} actions={null}>
					Enable this {panelStore.service.moduleTypeDisplayName} to edit its configuration
				</Note>
			</EditSectionCard>
		)
	}

	// Still starting up / waiting for the config fields
	if (panelStore.isLoading || panelStore.configAndSecrets === null) {
		return (
			<EditSectionCard title="Configuration">
				<LoadingRetryOrError error={null} dataReady={false} design="pulse" />
			</EditSectionCard>
		)
	}

	return (
		<EditSectionCard title="Configuration">
			{panelStore.externalChangeWarning && (
				<DismissableAlert color="warning" onClose={panelStore.dismissExternalChangeWarning} className="mb-3">
					This {panelStore.service.moduleTypeDisplayName}'s configuration was changed elsewhere. Your unsaved changes
					have been kept.
				</DismissableAlert>
			)}
			<InstanceConfigFields panelStore={panelStore} />
		</EditSectionCard>
	)
})

const InstanceConfigFields = observer(function InstanceConfigFields<TConfig extends ClientInstanceConfigBase>({
	panelStore,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
}): React.JSX.Element {
	const idPrefix = useId()

	const configData = panelStore.configAndSecrets

	if (!configData) {
		return <NonIdealState icon={faCircleExclamation}>No config data loaded</NonIdealState>
	}

	if (configData.fields.length === 0) {
		return (
			<Note tone="good" icon={faCircleCheck} actions={null}>
				This {panelStore.service.moduleTypeDisplayName} requires no configuration
			</Note>
		)
	}

	return (
		<Grid.Row className={classNames('edit-connection', configData.useNewLayout && 'instance-edit-horizontal-fields')}>
			{configData.fields.map((fieldInfo) => {
				const isVisible = panelStore.isVisible(fieldInfo)
				if (!isVisible) return null

				const inputId = `${idPrefix}_${fieldInfo.id}`

				const isSecret = isConfigFieldSecret(fieldInfo)
				const pressConfigButton = panelStore.service.pressConfigButton
				return (
					<InstanceFormRow
						key={fieldInfo.id}
						inputId={inputId}
						fieldInfo={fieldInfo}
						isVisible={isVisible}
						useNewLayout={configData.useNewLayout}
					>
						{fieldInfo.type === 'button' ? (
							pressConfigButton ? (
								<InstanceConfigButtonField
									inputId={inputId}
									definition={fieldInfo}
									isDirty={panelStore.isDirty()}
									press={pressConfigButton}
								/>
							) : (
								<p>Buttons are not supported here</p>
							)
						) : fieldInfo.type === 'tls-trust' ? (
							<InstanceTlsTrustField
								inputId={inputId}
								definition={fieldInfo}
								value={configData.config[fieldInfo.id]}
								setValue={(value) => panelStore.setConfigValue(fieldInfo.id, value)}
							/>
						) : isSecret ? (
							<InstanceSecretField
								inputId={inputId}
								definition={fieldInfo}
								value={configData.secrets[fieldInfo.id]}
								setValue={(value) => panelStore.setConfigValue(fieldInfo.id, value)}
							/>
						) : (
							<InstanceEditField
								inputId={inputId}
								definition={fieldInfo}
								value={configData.config[fieldInfo.id]}
								setValue={(value) => panelStore.setConfigValue(fieldInfo.id, value)}
								moduleType={panelStore.instanceInfo.moduleType}
								instanceId={panelStore.service.instanceId}
							/>
						)}
					</InstanceFormRow>
				)
			})}
		</Grid.Row>
	)
})

const InstanceFormButtons = observer(function InstanceFormButtons<TConfig extends ClientInstanceConfigBase>({
	panelStore,
	isSaving,
	onDiscard,
}: {
	panelStore: InstanceEditPanelStore<TConfig>
	isSaving: boolean
	onDiscard: () => void
}): React.JSX.Element {
	return (
		<EditPanelSaveFooter
			isDirty={panelStore.isDirty()}
			isValid={panelStore.isValid()}
			isSaving={isSaving}
			isBusy={panelStore.isLoading}
			onDiscard={onDiscard}
		/>
	)
})

interface InstanceFormRowProps {
	inputId: string
	fieldInfo: SomeCompanionInputField
	isVisible: boolean
	useNewLayout: boolean
}

const InstanceFormRow = observer(function InstanceFormRow({
	inputId,
	fieldInfo,
	isVisible,
	useNewLayout,
	children,
}: React.PropsWithChildren<InstanceFormRowProps>): React.JSX.Element | null {
	const description = fieldInfo.description?.trim() ? (
		<div
			className="form-text instance-config-description"
			style={{ display: !isVisible && useNewLayout ? 'none' : undefined }}
		>
			{fieldInfo.description}
		</div>
	) : null

	if (useNewLayout) {
		if (fieldInfo.type === 'static-text') {
			if (!fieldInfo.label && !fieldInfo.value) return null // Skip rendering the fields used to force alignment

			const fieldValueStr = fieldInfo.value?.toString() ?? ''
			const isLong = fieldValueStr.includes('\n') || fieldValueStr.length > 100 // Arbitrary length to consider text "long"

			if (isLong && (!fieldInfo.width || fieldInfo.width > 6)) {
				return (
					<div className="instance-edit-static-text">
						{fieldInfo.label ? <FormLabel htmlFor={inputId}>{fieldInfo.label}</FormLabel> : ''}
						<StaticTextFieldText {...fieldInfo} id={inputId} allowImages />
					</div>
				)
			}
		}

		return (
			<React.Fragment>
				<FormLabel htmlFor={inputId} style={{ display: !isVisible ? 'none' : undefined }}>
					<InstanceFieldLabel fieldInfo={fieldInfo} />
				</FormLabel>
				<div style={{ display: !isVisible ? 'none' : undefined }} className="self-center">
					{children}
				</div>
				{/* Its own grid row under the control, so the label centres on the control alone */}
				{description}
			</React.Fragment>
		)
	} else {
		// Hide certain fields when in 'xs' column size, to avoid unexpected padding
		const hideInXs = fieldInfo.type === 'static-text' && !fieldInfo.label && !fieldInfo.value

		return (
			<Grid.Col
				className={classNames(`fieldtype-${fieldInfo.type}`, { hidden: hideInXs, 'sm:block': hideInXs })}
				sm={fieldInfo.width}
				style={{ display: !isVisible ? 'none' : undefined }}
			>
				<FormLabel htmlFor={inputId}>
					<InstanceFieldLabel fieldInfo={fieldInfo} />
				</FormLabel>

				{children}
				{description}
			</Grid.Col>
		)
	}
})
