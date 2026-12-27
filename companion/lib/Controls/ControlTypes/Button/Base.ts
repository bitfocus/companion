import type z from 'zod'
import type { BankControlId, CustomPresetControlId } from '@companion-app/shared/ControlId.js'
import { isControlEventsActionSetId, type ActionSetId } from '@companion-app/shared/Model/ActionModel.js'
import type {
	ButtonOptionsBase,
	ButtonStatus,
	LayeredButtonModel,
	NormalButtonRuntimeProps,
	PresetReferenceButtonModel,
} from '@companion-app/shared/Model/ButtonModel.js'
import type { CustomPresetModel } from '@companion-app/shared/Model/CustomPresetModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import type { DrawStyleButtonStateProps } from '@companion-app/shared/Model/StyleModel.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { KeyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { ControlActionRunner } from '../../ActionRunner.js'
import type { ButtonPressEvents, ControlPressSource } from '../../ButtonPressEvents.js'
import { ControlBase } from '../../ControlBase.js'
import type { ControlDependencies } from '../../ControlDependencies.js'
import type { ControlEntityListChangeProps } from '../../Entities/EntityListPoolBase.js'
import {
	EditableControlEntityListPoolButton,
	type ButtonEntityPoolConstructor,
	type ButtonInputVariables,
	type SomeButtonEntityPool,
} from '../../Entities/EntityListPoolButton.js'
import type { ControlWithEntities, ControlWithOptions, ControlWithPushed } from '../../IControlFragments.js'
import { parseOptionsField } from '../../OptionsField.js'
import type { LayeredButtonDrawer } from './LayeredButtonDrawer.js'

/**
 * Abstract class for a editable button control.
 *
 * @author Håkon Nessjøen <haakon@bitfocus.io>
 * @author Keith Rocheck <keith.rocheck@gmail.com>
 * @author William Viker <william@bitfocus.io>
 * @author Julian Waller <me@julusian.co.uk>
 * @since 3.0.0
 * @copyright 2022 Bitfocus AS
 * @license
 * This program is free software.
 * You should have received a copy of the MIT licence as well as the Bitfocus
 * Individual Contributor License Agreement for Companion along with
 * this program.
 */
/** The ids of the controls which are a button: those on the grid, and the custom presets which are built like one */
export type ButtonControlId = BankControlId | CustomPresetControlId

export abstract class ButtonControlRuntimeBase<
	TControlId extends ButtonControlId,
	TJson extends LayeredButtonModel | PresetReferenceButtonModel | CustomPresetModel,
	TOptions extends ButtonOptionsBase,
	TPool extends SomeButtonEntityPool,
>
	extends ControlBase<TControlId, TJson, NormalButtonRuntimeProps>
	implements ControlWithEntities, ControlWithPushed
{
	readonly supportsEntities = true
	readonly supportsPushed = true

	readonly optionsSchema: z.ZodType<TOptions>

	/**
	 * Button hold state for each surface
	 */
	#surfaceHoldState = new Map<string, SurfaceHoldState>()

	/**
	 * The current status of this button
	 */
	button_status: ButtonStatus = 'good'

	/**
	 * The config of this button
	 */
	options!: TOptions

	/**
	 * Whether this button is currently pressed
	 */
	pushed = false

	readonly entities: TPool

	protected readonly actionRunner: ControlActionRunner

	/** Buttons always host a drawer; subclasses provide it (the editor or the plain reader). */
	abstract override get drawing(): LayeredButtonDrawer

	protected triggerInvalidation = (): void => {
		this.drawing.invalidate()
	}

	constructor(
		deps: ControlDependencies,
		controlId: TControlId,
		debugNamespace: string,
		isLayered: boolean,
		EntityPoolClass: ButtonEntityPoolConstructor<TPool>,
		optionsSchema: z.ZodType<TOptions>
	) {
		super(deps, controlId, debugNamespace)

		this.optionsSchema = optionsSchema
		this.actionRunner = new ControlActionRunner(deps.actionRunner, this.controlId, this.triggerInvalidation.bind(this))

		this.entities = new EntityPoolClass(
			{
				controlId,
				reportChange: this.entityListReportChange.bind(this),
				instanceDefinitions: deps.instance.definitions,
				internalModule: deps.internalModule,
				processManager: deps.instance.processManager,
				variableValues: deps.variableValues,
				pageStore: deps.pageStore,
				renderClock: deps.renderClock,
				variableDependencies: deps.variableDependencies,
				getPageVariableEntities: deps.getPageVariableEntities,
				customActionInstances: deps.customActionInstances,
				customFeedbackInstances: deps.customFeedbackInstances,
			},
			this.sendRuntimePropsChange.bind(this),
			isLayered,
			() => this.getInputVariables()
		)
	}

	/**
	 * The `$(inputs:*)` variables of the button. Only a custom preset has them, as its inputs
	 */
	protected getInputVariables(): ButtonInputVariables | null {
		return null
	}

	/**
	 * Report that the entity list has changed
	 * @param options - change options
	 */
	protected abstract entityListReportChange(options: ControlEntityListChangeProps): void

	override abortDelayedActions(markReleased: boolean, exceptSignal: AbortSignal | null, _linkHops: number): void {
		if (!exceptSignal) this.#finishPressEvents()
		if (markReleased) {
			this.setPushed(false)
		}

		this.actionRunner.abortAll(exceptSignal)
	}

	abortDelayedActionsSingle(markReleased: boolean, onlySignal: AbortSignal): void {
		if (markReleased) {
			this.setPushed(false)
		}

		this.actionRunner.abortSingle(onlySignal)
	}

	#finishPressEvents(): void {
		for (const state of this.#surfaceHoldState.values()) state.pressEvents?.finish()
	}

	/**
	 * Abort any running 'while held' timers
	 */
	private abortRunningHoldTimers(surfaceId: string | undefined): void {
		if (surfaceId) {
			const existingState = this.#surfaceHoldState.get(surfaceId)
			if (existingState) {
				// Cancel any pending 'runWhileHeld' timers
				for (const timer of existingState.timers) {
					clearTimeout(timer)
				}
			}
			this.#surfaceHoldState.delete(surfaceId)
		} else {
			for (const holdState of this.#surfaceHoldState.values()) {
				if (holdState) {
					// Cancel any pending 'runWhileHeld' timers
					for (const timer of holdState.timers) {
						clearTimeout(timer)
					}
				}
			}
			this.#surfaceHoldState.clear()
		}
	}

	/**
	 * Check the status of a control, and re-draw if needed
	 * @param redraw whether to perform a draw
	 * @returns whether the status changed
	 */
	checkButtonStatus = (redraw = true): boolean => {
		// Find all the connections referenced by the button
		const connectionIds = this.entities.getAllEnabledConnectionIds()

		// Figure out the combined status
		let status: ButtonStatus = 'good'
		for (const connectionId of connectionIds) {
			const connectionStatus = this.deps.instance.getInstanceStatus(connectionId)
			if (connectionStatus) {
				// TODO - can this be made simpler
				switch (connectionStatus.category) {
					case 'error':
						status = 'error'
						break
					case 'warning':
						if (status !== 'error') {
							status = 'warning'
						}
						break
				}
			}
		}

		// If the status has changed, emit the eent
		if (status != this.button_status) {
			this.button_status = status
			if (redraw) this.triggerInvalidation()
			return true
		} else {
			return false
		}
	}

	/**
	 * Prepare this control for deletion
	 */
	destroy(): void {
		this.#finishPressEvents()
		this.actionRunner.abortAll(null)
		this.abortRunningHoldTimers(undefined)

		// Buttons always host a drawer, so the base owns tearing it down
		this.drawing.dispose()

		this.entities.destroy()

		super.destroy()
	}

	protected getDrawStyleButtonStateProps(): DrawStyleButtonStateProps {
		const result: DrawStyleButtonStateProps = {
			stepCurrent: this.entities.getActiveStepIndex() + 1,
			stepCount: this.entities.getStepIds().length,

			pushed: !!this.pushed,
			action_running: this.actionRunner.hasRunningChains,
			button_status: this.button_status,
		}

		return result
	}

	override start(save: boolean): void {
		this.entities.resubscribeEntities()

		if (save) this.commitChange()
	}

	/**
	 * Execute a press of this control
	 * @param pressed Whether the control is pressed
	 * @param source The surface that initiated this press, or null when there is none
	 * @param force Trigger actions even if already in the state
	 */
	pressControl(pressed: boolean, source: ControlPressSource | null, force: boolean): void {
		const surfaceId = source?.surfaceId
		const pressEvents = source?.pressEvents ?? null
		const [thisStepId, nextStepId] = this.entities.validateCurrentStepIdAndGetNextProgression()

		let pressedDuration = 0
		let pressedStep = thisStepId
		let holdState: SurfaceHoldState | undefined = undefined
		if (surfaceId) {
			// Calculate the press duration, or track when the press started
			if (pressed) {
				// A replaced press sends nothing more. This is not in abortRunningHoldTimers, as the release also calls that
				// before running its group, and finishing there would drop the cue of a release-only group
				this.#surfaceHoldState.get(surfaceId)?.pressEvents?.finish()
				this.abortRunningHoldTimers(surfaceId)

				holdState = {
					pressed: Date.now(),
					step: thisStepId,
					timers: [],
					pressEvents,
				}
				this.#surfaceHoldState.set(surfaceId, holdState)
			} else {
				const state = this.#surfaceHoldState.get(surfaceId)
				if (state) {
					pressedDuration = Date.now() - state.pressed
					pressedStep = state.step

					this.abortRunningHoldTimers(surfaceId)
				}
			}
		}

		const changed = this.setPushed(pressed, surfaceId)

		// if the state has changed, the choose the set to execute
		if (changed || force) {
			// progress to the next step, if there is one, and the step hasnt already been changed
			if (
				thisStepId !== null &&
				nextStepId !== null &&
				this.options.stepProgression === 'auto' &&
				!pressed &&
				(pressedStep === undefined || thisStepId === pressedStep)
			) {
				// update what the new step will be
				this.entities.stepSelectCurrent(nextStepId)
			}

			// Make sure to execute for the step that was active when the press started
			const step = pressedStep ? this.entities.getStepActions(pressedStep) : null
			if (step) {
				let actionSetId: ActionSetId = pressed ? 'down' : 'up'

				const location = this.deps.pageStore.getLocationOfControlId(this.controlId)

				if (!pressed && pressedDuration) {
					// find the correct set to execute on up

					const setIds = step.sets
						.keys()
						.map((id) => Number(id))
						.filter((id) => !isNaN(id) && id < pressedDuration)
						.toArray()
					if (setIds.length) {
						actionSetId = Math.max(...setIds)
					}
				}

				const runActionSet = (setId: ActionSetId): void => {
					const set = step.sets.get(setId)
					if (!set) return
					const actions = set.actions

					this.logger.silly(`found ${actions.length} actions`)
					this.actionRunner
						.runActions(actions, {
							executionMode: set.properties.executionMode,
							surfaceId,
							location,
							rotationDelta: null,
							frame: null,
						})
						.catch((e: unknown) => {
							this.logger.error(`action execution failed: ${stringifyError(e)}`)
						})

					if (
						pressEvents &&
						pressedStep &&
						isControlEventsActionSetId(setId) &&
						this.entities.isActionSetControlEventsEnabled(pressedStep, setId) &&
						actions.some((action) => action.type === EntityModelType.Action && !action.disabled)
					) {
						if (typeof setId !== 'number') {
							pressEvents.request(setId)
						} else if (pressed) {
							// Release-selected duration feedback needs a timing decision before this draft ships.
							pressEvents.request('held')
						}
					}
				}

				const isRunWhileHeld = (setId: ActionSetId): boolean => {
					const properties = step.sets.get(setId)?.properties
					return properties?.type === 'duration' && properties.runWhileHeld
				}

				if (pressed && holdState && holdState.timers.length === 0) {
					// queue any 'runWhileHeld' timers
					const times = [...step.sets.keys()]
						.filter((time): time is number => typeof time === 'number' && isRunWhileHeld(time))
						.sort((a, b) => a - b)

					for (const time of times) {
						holdState.timers.push(
							setTimeout(() => {
								try {
									runActionSet(time)
								} catch (e) {
									this.logger.warn(`hold actions execution failed: ${stringifyError(e)}`)
								}
							}, time)
						)
					}
				}

				// Run the actions if it wasn't already run from being held
				if (!isRunWhileHeld(actionSetId)) {
					runActionSet(actionSetId)
				}
			}
		}
	}

	/**
	 * Execute a rotate of this control
	 * @param delta Signed rotation amount - sign is the direction, magnitude is the number of steps
	 * @param surfaceId The surface that initiated this rotate
	 */
	override rotateControl(delta: number, surfaceId: string | undefined): boolean {
		const setId = delta > 0 ? 'rotate_right' : 'rotate_left'
		const actions = this.entities.getActionsToExecuteForSet(setId)

		const location = this.deps.pageStore.getLocationOfControlId(this.controlId)

		this.logger.silly(`found ${actions.length} actions`)
		this.actionRunner
			.runActions(actions, {
				executionMode: this.entities.getExecutionModeForSet(setId),
				surfaceId,
				location,
				rotationDelta: delta,
				frame: null,
			})
			.catch((e: unknown) => {
				this.logger.error(`action execution failed: ${stringifyError(e)}`)
			})

		return true
	}

	/**
	 * Set the button as being pushed.
	 * Notifies interested observers
	 * @param direction new state
	 * @param surfaceId surface which triggered the change
	 * @returns the pushed state changed
	 */
	setPushed(direction: boolean, surfaceId?: string): boolean {
		const wasPushed = this.pushed
		// Record is as pressed
		this.pushed = !!direction

		if (this.pushed !== wasPushed) {
			const location = this.deps.pageStore.getLocationOfControlId(this.controlId)
			if (location) {
				this.deps.events.emit('updateButtonState', location, this.pushed, surfaceId)
			}

			this.triggerInvalidation()

			return true
		} else {
			return false
		}
	}

	/**
	 * Inform the control that it has been moved, and anything relying on its location must be invalidated
	 */
	triggerLocationHasChanged(): void {
		this.entities.resubscribeEntities(EntityModelType.Feedback, 'internal')

		// Report the location variables for this control as having changed
		this.deps.variableValues.triggerLocationVariablesChange(this.controlId)

		// Clear location-dependent draw state so the move is reflected immediately
		this.drawing.locationChanged()
	}
}

/**
 * Abstract class for an editable button control.
 *
 * This adds the editing surface (`optionsSetField`) on top of the runtime base. Read-only button controls
 * (e.g. a preset reference) extend {@link ButtonControlRuntimeBase} directly so they cannot inherit this -
 * or any future control-level mutator added here.
 */
export abstract class ButtonControlBase<
	TControlId extends ButtonControlId,
	TJson extends LayeredButtonModel | CustomPresetModel,
	TOptions extends ButtonOptionsBase,
>
	extends ButtonControlRuntimeBase<TControlId, TJson, TOptions, EditableControlEntityListPoolButton>
	implements ControlWithOptions<TOptions>
{
	readonly supportsConvert = false
	readonly supportsOptions = true

	constructor(
		deps: ControlDependencies,
		controlId: TControlId,
		debugNamespace: string,
		isLayered: boolean,
		optionsSchema: z.ZodType<TOptions>
	) {
		super(deps, controlId, debugNamespace, isLayered, EditableControlEntityListPoolButton, optionsSchema)
	}

	/**
	 * Update an option field of this control
	 */
	optionsSetField(change: KeyValueChange<TOptions>): boolean {
		const options = parseOptionsField(this.optionsSchema, this.options, change)
		if (!options) return false

		// Check if rotary_actions should be added/remove
		if (change.key === 'rotaryActions') {
			this.entities.setupRotaryActionSets(!!change.value, true)
		}

		this.options = options

		this.commitChange()

		return true
	}
}

interface SurfaceHoldState {
	pressed: number
	step: string | null
	timers: NodeJS.Timeout[]
	pressEvents: ButtonPressEvents | null
}
