import { faLayerGroup } from '@fortawesome/free-solid-svg-icons'
import { observer } from 'mobx-react-lite'
import { useMemo, useRef, useState } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { LayeredButtonModel, NormalButtonRuntimeProps } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import type { SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { ResizeHandle } from '~/Components/ResizeHandle.js'
import { LayeredStyleElementsProvider } from '~/Controls/Components/LayeredStyleElementsContext.js'
import { useLocalVariablesStore, type LocalVariablesStore } from '~/Controls/LocalVariablesStore.js'
import { useSplitResize } from '~/Hooks/useSplitResize.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { LocalVariablesEditor } from '../../../Controls/LocalVariablesEditor.js'
import { ButtonEditorTabs } from '../ButtonEditorTabs.js'
import { FeedbackOverridesTab } from '../FeedbackOverridesTab.js'
import { ControlOptionsEditor } from './ControlOptionsEditor.js'
import { ElementPropertiesEditor } from './ElementPropertiesEditor.js'
import { ElementsList } from './ElementsList.js'
import { PinnedPropertiesEditor } from './PinnedPropertiesEditor.js'
import { LayeredButtonPreviewRenderer } from './Preview/LayeredButtonPreviewRenderer.js'
import { LayeredStyleStore } from './StyleStore.js'
import './LayeredButtonEditorStyle.css'

export const LayeredButtonEditor = observer(function LayeredButtonEditor({
	config,
	controlId,
	runtimeProps,
	location,
	inputFields,
	activeMainTab,
	stepId,
	setStepId,
}: {
	/** A button, or a custom preset which is built like one */
	config: LayeredButtonModel | CustomPresetModel
	controlId: SomeControlId
	runtimeProps: NormalButtonRuntimeProps
	/** The location of the button, or null if it is not on the grid (eg a custom preset) */
	location: ControlLocation | null
	/** The inputs of a custom preset, which its fields can use as `$(options:<id>)`, or null for a button */
	inputFields: SomeCompanionInputField[] | null
	activeMainTab: string
	/** The action step being edited, or null for the first */
	stepId: string | null
	setStepId: (stepId: string | null) => void
}) {
	const configRef = useRef<LayeredButtonModel | CustomPresetModel>(config)
	configRef.current = config // update the ref every render

	const [styleStore] = useState(() => {
		console.log('new store')
		return new LayeredStyleStore()
	})
	useMemo(() => {
		console.log('update data')
		styleStore.updateData(config.style?.layers || [])
	}, [styleStore, config.style?.layers])
	useMemo(() => {
		console.log('update overrides')
		styleStore.updateOverridesData(config.feedbacks || [])
	}, [styleStore, config.feedbacks])

	// Each input of a custom preset is a local variable of a placed button, so a local variable can't have its id.
	// Static text holds no value, so isn't one
	const reservedLocalVariableNames = useMemo(
		() =>
			inputFields ? new Set(inputFields.flatMap((field) => (field.type === 'static-text' ? [] : [field.id]))) : null,
		[inputFields]
	)
	const localVariablesStore = useLocalVariablesStore(
		controlId,
		config.localVariables,
		location?.pageNumber ?? null,
		inputFields,
		reservedLocalVariableNames
	)
	// The entity editors take a missing location as undefined
	const entitiesLocation = location ?? undefined

	return (
		<div className="grow flex flex-col min-h-0">
			<MyErrorBoundary>
				<ButtonEditorTabs
					location={entitiesLocation}
					controlId={controlId}
					steps={config.steps || {}}
					runtimeProps={runtimeProps}
					rotaryActions={config?.options?.rotaryActions}
					activeMainTab={activeMainTab}
					stepId={stepId}
					setStepId={setStepId}
					localVariablesStore={localVariablesStore}
					disabledSetStep={config?.options?.stepProgression === 'expression'}
				>
					{(currentTab) => {
						if (currentTab === 'style') {
							return (
								<div className="button-editor-tab-content h-full">
									{/* Wrap the entity-category, for :first-child to work */}
									<MyErrorBoundary>
										<LayeredButtonEditorStyle
											controlId={controlId}
											location={location}
											bare={false}
											styleStore={styleStore}
											localVariablesStore={localVariablesStore}
										/>
									</MyErrorBoundary>
								</div>
							)
						}

						if (currentTab === 'feedbacks') {
							return (
								<div className="button-editor-tab-content">
									<MyErrorBoundary>
										<LayeredStyleElementsProvider styleStore={styleStore}>
											<FeedbackOverridesTab
												controlId={controlId}
												location={entitiesLocation}
												feedbacks={config.feedbacks}
												localVariablesStore={localVariablesStore}
											/>
										</LayeredStyleElementsProvider>
									</MyErrorBoundary>
								</div>
							)
						}

						if (currentTab === 'variables') {
							return (
								<div className="button-editor-tab-content">
									<MyErrorBoundary>
										<LocalVariablesEditor
											description={null}
											controlId={controlId}
											location={entitiesLocation}
											variables={config.localVariables}
											localVariablesStore={localVariablesStore}
										/>
									</MyErrorBoundary>
								</div>
							)
						}

						if (currentTab === 'options') {
							return (
								<div className="button-editor-tab-content">
									{/* Wrap the entity-category, for :first-child to work */}
									<MyErrorBoundary>
										<ControlOptionsEditor
											controlType={config.type}
											options={config.options}
											configRef={configRef}
											controlId={controlId}
											localVariablesStore={localVariablesStore}
										/>
									</MyErrorBoundary>
								</div>
							)
						}

						return null
					}}
				</ButtonEditorTabs>
			</MyErrorBoundary>
		</div>
	)
})

interface LayeredButtonEditorStyleProps {
	controlId: SomeControlId
	/** The location of the button, or null if the elements aren't those of a button */
	location: ControlLocation | null
	/** Draw the elements without the decoration of a button, as they are drawn inside another (eg a custom element) */
	bare: boolean
	styleStore: LayeredStyleStore
	localVariablesStore: LocalVariablesStore
}
/**
 * The editor of a tree of elements: a preview of them, the list of them, and the properties of the selected one
 */
export const LayeredButtonEditorStyle = observer(function LayeredButtonEditorStyle({
	controlId,
	location,
	bare,
	styleStore,
	localVariablesStore,
}: LayeredButtonEditorStyleProps) {
	const elementProps = styleStore.getSelectedElement()
	const isPinnedViewSelected = styleStore.isPinnedViewSelected
	const { rootRef, rootStyle, handleProps } = useSplitResize({
		orientation: 'vertical',
		enabled: true,
		storageKey: 'split-panels-height:layered-editor',
		panelSelectors: ['.button-layer-top', '.button-layer-options'],
		minFirstPx: 200,
		minSecondPx: 250,
		defaultFirstPercent: 45,
	})

	return (
		<div ref={rootRef} className="button-layer-style-editor h-full" style={rootStyle}>
			<div className="button-layer-top">
				<div className="button-layer-preview">
					<LayeredButtonPreviewRenderer controlId={controlId} location={location} bare={bare} styleStore={styleStore} />
				</div>
				<div className="button-layer-elementlist">
					<ElementsList styleStore={styleStore} controlId={controlId} />
				</div>
			</div>
			<div className="button-layer-options">
				{isPinnedViewSelected ? (
					<PinnedPropertiesEditor
						controlId={controlId}
						styleStore={styleStore}
						localVariablesStore={localVariablesStore}
						isPropertyOverridden={styleStore.isPropertyOverridden}
						isLocatedInGrid={location !== null}
					/>
				) : elementProps ? (
					<ElementPropertiesEditor
						controlId={controlId}
						elementProps={elementProps}
						localVariablesStore={localVariablesStore}
						isPropertyOverridden={styleStore.isPropertyOverridden}
						hasExternalUsage={!bare}
						isLocatedInGrid={location !== null}
					/>
				) : (
					<NonIdealState icon={faLayerGroup}>
						Select an element from the list above to edit its properties
					</NonIdealState>
				)}
			</div>
			<ResizeHandle {...handleProps} />
		</div>
	)
})
