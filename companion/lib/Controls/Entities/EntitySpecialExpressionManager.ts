import debounceFn from 'debounce-fn'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ExecuteExpressionResultError } from '@companion-app/shared/ExpressionResult.js'
import type { RawStoreResult } from '@companion-app/shared/Model/EntityModel.js'
import { isExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { ExpressionOrValue, JsonValue } from '@companion-module/host'
import LogController, { type Logger } from '../../Log/Controller.js'
import type {
	VariableDependency,
	VariableDependencyListener,
	VariableDependencyRegistry,
} from '../../Variables/DependencyRegistry.js'
import type { VariablesAndExpressionParser } from '../../Variables/VariablesAndExpressionParser.js'
import type { RenderClock } from '../RenderClock.js'
import type { ControlEntityInstance } from './EntityInstance.js'
import type {
	NewSpecialExpressionValue,
	SpecialExpression,
	SpecialExpressions,
	UpdateSpecialExpressionValuesFn,
} from './SpecialExpressions.js'
import type { StoreResult } from './Types.js'

export type CreateVariablesAndExpressionParser = (
	overrideVariableValues: VariableValues | null
) => VariablesAndExpressionParser

interface EntityWrapper {
	/**
	 * The entity containing the special expression being tracked.
	 */
	readonly entity: WeakRef<ControlEntityInstance>

	/**
	 * If null, then the pertinent special expression is in need of initial
	 * computation or subsequent recomputation, and so the set of variables it
	 * uses is unknown.
	 *
	 * Otherwise the special expression *has* been computed, that computed value
	 * has been recorded, and the special expression depends upon this *nonempty*
	 * set of variables.
	 *
	 * No wrapper is tracked for a special expression that has been computed that
	 * depends upon no variables and is not clock-sensitive.
	 */
	referencedVariableIds: null | ReadonlySet<string>

	/** Whether the last computed value depends on the render clock */
	dependsOnRenderClock: boolean
}

type SpecialExpressionComputation<Expression extends SpecialExpression> = {
	referencedVariableIds: EntityWrapper['referencedVariableIds']
	computedValue: SpecialExpressions[Expression]
	clockSensitive: boolean
}

type ComputeSpecialExpressionValueFn<Expression extends SpecialExpression> = (
	entity: ControlEntityInstance,
	parser: VariablesAndExpressionParser,
	logger: Logger
) => SpecialExpressionComputation<Expression>

type EvaluationResult<T> = { variableIds: ReadonlySet<string>; clockSensitive: boolean } & (
	{ ok: true; value: T } | { ok: false; error: ExecuteExpressionResultError['error'] }
)

const NoVariables = new Set<string>()

function evaluateBoolean(
	exprOrVal: ExpressionOrValue<JsonValue>,
	parser: VariablesAndExpressionParser
): EvaluationResult<boolean> {
	if (!exprOrVal.isExpression) {
		return { ok: true, variableIds: NoVariables, clockSensitive: false, value: !!exprOrVal.value }
	}

	const parsed = parser.executeExpression(exprOrVal.value, 'boolean')
	return parsed.ok
		? { ok: true, variableIds: parsed.variableIds, clockSensitive: parsed.clockCycleMs > 0, value: !!parsed.value }
		: {
				ok: false,
				variableIds: parsed.variableIds,
				clockSensitive: parsed.clockCycleMs > 0,
				error: parsed.error,
			}
}

const ComputeIsInverted: ComputeSpecialExpressionValueFn<'isInverted'> = (
	entity: ControlEntityInstance,
	parser: VariablesAndExpressionParser,
	logger: Logger
): SpecialExpressionComputation<'isInverted'> => {
	const isInvertedExpression = entity.rawIsInverted
	if (!isInvertedExpression || !isExpressionOrValue(isInvertedExpression)) {
		return { referencedVariableIds: null, computedValue: false, clockSensitive: false }
	}

	const result = evaluateBoolean(isInvertedExpression, parser)
	let isInverted: boolean
	if (result.ok) {
		isInverted = result.value
	} else {
		logger.warn(`Failed to parse boolean expression: ${result.error}`)
		isInverted = false
	}
	return { referencedVariableIds: result.variableIds, computedValue: isInverted, clockSensitive: result.clockSensitive }
}

function evaluateString(
	exprOrVal: ExpressionOrValue<JsonValue>,
	parser: VariablesAndExpressionParser
): EvaluationResult<string> {
	if (!exprOrVal.isExpression) {
		// eslint-disable-next-line @typescript-eslint/no-base-to-string
		const parsed = parser.parseVariables(String(exprOrVal.value))
		return { ok: true, variableIds: parsed.variableIds, clockSensitive: parsed.clockCycleMs > 0, value: parsed.text }
	}

	const parsed = parser.executeExpression(exprOrVal.value, 'string')
	return parsed.ok
		? {
				ok: true,
				variableIds: parsed.variableIds,
				clockSensitive: parsed.clockCycleMs > 0,
				// eslint-disable-next-line @typescript-eslint/no-base-to-string
				value: String(parsed.value),
			}
		: {
				ok: false,
				variableIds: parsed.variableIds,
				clockSensitive: parsed.clockCycleMs > 0,
				error: parsed.error,
			}
}

const ComputeStoreResult: ComputeSpecialExpressionValueFn<'storeResult'> = (
	entity: ControlEntityInstance,
	parser: VariablesAndExpressionParser,
	logger: Logger
): SpecialExpressionComputation<'storeResult'> => computeStoreResult(entity.rawStoreResult, parser, logger)

/**
 * Resolve the expressions of where a value is stored, such as an output of an action
 * @param rawStoreResult The target, or undefined for none
 * @param parser A parser in the context of the action
 * @param logger For any expressions which fail
 */
export function resolveStoreResult(
	rawStoreResult: RawStoreResult | undefined,
	parser: VariablesAndExpressionParser,
	logger: Logger
): StoreResult | undefined {
	return computeStoreResult(rawStoreResult, parser, logger).computedValue
}

function computeStoreResult(
	rawStoreResult: RawStoreResult | undefined,
	parser: VariablesAndExpressionParser,
	logger: Logger
): SpecialExpressionComputation<'storeResult'> {
	if (rawStoreResult === undefined) {
		return { referencedVariableIds: null, computedValue: undefined, clockSensitive: false }
	}

	const variableNameResult = evaluateString(rawStoreResult.variableName, parser)
	let variableName: string
	if (variableNameResult.ok) {
		variableName = variableNameResult.value
	} else {
		logger.warn(`Failed to parse string expression: ${variableNameResult.error}`)
		variableName = ''
	}

	if (rawStoreResult.type === 'local-variable') {
		const locationResult = evaluateString(rawStoreResult.location, parser)

		let location: string
		if (locationResult.ok) {
			location = locationResult.value
		} else {
			logger.warn(`Failed to parse string expression: ${locationResult.error}`)
			location = ''
		}

		return {
			referencedVariableIds: locationResult.variableIds.union(variableNameResult.variableIds),
			computedValue: {
				type: 'local-variable',
				location,
				variableName,
			},
			clockSensitive: locationResult.clockSensitive || variableNameResult.clockSensitive,
		}
	}

	if (rawStoreResult.type === 'page-variable') {
		const pageResult = evaluateString(rawStoreResult.page, parser)

		let page: string
		if (pageResult.ok) {
			page = pageResult.value
		} else {
			logger.warn(`Failed to parse string expression: ${pageResult.error}`)
			page = ''
		}

		return {
			referencedVariableIds: pageResult.variableIds.union(variableNameResult.variableIds),
			computedValue: {
				type: 'page-variable',
				page,
				variableName,
			},
			clockSensitive: pageResult.clockSensitive || variableNameResult.clockSensitive,
		}
	}

	if (rawStoreResult.type === 'custom-variable') {
		return {
			referencedVariableIds: variableNameResult.variableIds,
			computedValue: {
				type: 'custom-variable',
				variableName,
				createIfNotExists: rawStoreResult.createIfNotExists,
			},
			clockSensitive: variableNameResult.clockSensitive,
		}
	}

	assertNever(rawStoreResult)
	return { referencedVariableIds: null, computedValue: undefined, clockSensitive: false }
}

/**
 * A manager to handle various expression not contained in entity options.  It
 * tracks entities that possess these additional expressions, parses the
 * expressions, and invalidates the parsed results and reevaluates them when the
 * variables used within them change.
 */
export class EntityPoolSpecialExpressionManager implements VariableDependencyListener<null> {
	readonly #controlId: SomeControlId
	readonly #createVariablesAndExpressionParser: CreateVariablesAndExpressionParser
	readonly #renderClock: RenderClock
	/**
	 * Only subscribed while some entity is clock-sensitive: most controls have none, and a tick for each of them
	 * at 10hz adds up to a noticeable idle load on a slow machine with many buttons.
	 */
	#unsubscribeRenderClock: (() => void) | null = null
	#destroyed = false

	private readonly specialExpressions: {
		readonly [Expression in SpecialExpression]: {
			readonly entities: Map<string, EntityWrapper>
			readonly computeNewValueFn: ComputeSpecialExpressionValueFn<Expression>
			readonly updateFn: UpdateSpecialExpressionValuesFn<Expression>
			readonly logger: Logger
		}
	}
	/** The entity maps of every special expression, so hot paths can walk them without allocating */
	readonly #allEntityMaps: ReadonlyArray<Map<string, EntityWrapper>>
	/** Every variable referenced by the tracked entities, so we are told when one changes */
	readonly #variables: VariableDependency<null>

	constructor(
		controlId: SomeControlId,
		createVariablesAndExpressionParser: CreateVariablesAndExpressionParser,
		updateFns: {
			[Expression in SpecialExpression]: UpdateSpecialExpressionValuesFn<Expression>
		},
		renderClock: RenderClock,
		variableDependencies: VariableDependencyRegistry
	) {
		this.#controlId = controlId
		this.#variables = variableDependencies.create(this, controlId, null)
		this.#createVariablesAndExpressionParser = createVariablesAndExpressionParser
		this.#renderClock = renderClock

		this.specialExpressions = {
			isInverted: {
				entities: new Map(),
				computeNewValueFn: ComputeIsInverted,
				updateFn: updateFns.isInverted,
				logger: LogController.createLogger(`Controls/${controlId}/EntityPoolSpecialExpressionManager/isInverted`),
			},
			storeResult: {
				entities: new Map(),
				computeNewValueFn: ComputeStoreResult,
				updateFn: updateFns.storeResult,
				logger: LogController.createLogger(`Controls/${controlId}/EntityPoolSpecialExpressionManager/storeResult`),
			},
		}
		this.#allEntityMaps = Object.values(this.specialExpressions).map((specialExpression) => specialExpression.entities)
	}

	readonly #debounceProcessPending = debounceFn(
		() => {
			if (this.#destroyed) return

			const parser = this.#createVariablesAndExpressionParser(null)

			for (const [type, specialExpression] of Object.entries(this.specialExpressions)) {
				// Skip a special expression when no entities track it.
				const entities = specialExpression.entities
				if (entities.size === 0) continue

				const { computeNewValueFn, updateFn, logger } = specialExpression

				const updatedValues = new Map<string, NewSpecialExpressionValue<any>>()

				for (const [entityId, wrapper] of entities) {
					// Resolve the entity, and make sure it still exists
					const entity = wrapper.entity.deref()
					if (!entity) {
						entities.delete(entityId)
						continue
					}

					// Check whether referenced variables have already been computed
					if (wrapper.referencedVariableIds) continue

					const { referencedVariableIds, computedValue, clockSensitive } = computeNewValueFn(entity, parser, logger)
					if (!referencedVariableIds || referencedVariableIds.size === 0) {
						if (!clockSensitive) {
							// Do not track a special expression that refers to no variables and is not clock-sensitive.
							logger.silly(`Stopped tracking ${entity.id}/${type} as it refers to no variables`)
							entities.delete(entity.id)
						} else {
							// Keep the entity in the map because it depends on the render clock
							wrapper.referencedVariableIds = referencedVariableIds || new Set()
						}
					} else {
						wrapper.referencedVariableIds = referencedVariableIds
					}
					wrapper.dependsOnRenderClock = clockSensitive

					updatedValues.set(entity.id, {
						entityId: entity.id,
						controlId: this.#controlId,
						value: computedValue,
					})
				}

				// Propagate the updates if needed
				if (updatedValues.size > 0) {
					updateFn(updatedValues)
				}
			}

			if (!this.#unsubscribeRenderClock && this.#hasClockSensitiveEntity()) {
				this.#unsubscribeRenderClock = this.#renderClock.subscribe(() => this.onRenderClockTick())
			}

			this.#updateVariables()
		},
		{
			before: false,
			after: true,
			maxWait: 50,
			wait: 10,
		}
	)

	/**
	 * Destroy the entity manager, clearing all entities and aborting any pending processing.
	 * Cleanup is not performed, it is assumed that the module is no longer running.
	 */
	destroy(): void {
		this.#destroyed = true
		this.#debounceProcessPending.cancel()
		this.#unsubscribeRenderClock?.()
		this.#unsubscribeRenderClock = null
		this.#variables.dispose()
		for (const entities of this.#allEntityMaps) {
			entities.clear()
		}
	}

	/**
	 * Register the variables referenced by every tracked entity. An entity awaiting re-processing has none; it
	 * reads the latest values when it is processed, so it doesn't need to hear about changes until then.
	 */
	#updateVariables(): void {
		const allVariableIds = new Set<string>()
		for (const entities of this.#allEntityMaps) {
			for (const wrapper of entities.values()) {
				if (!wrapper.referencedVariableIds) continue
				for (const id of wrapper.referencedVariableIds) allVariableIds.add(id)
			}
		}

		this.#variables.set(allVariableIds)
	}

	/**
	 * Track a special expression in an entity.  This ensures that the special
	 * expression's new value is computed whenever the special expression, or the
	 * value of any variables it depends upon, change.
	 */
	trackEntity(entity: ControlEntityInstance, expression: SpecialExpression): void {
		const { entities, logger } = this.specialExpressions[expression]

		// This may replace an existing entity, if so it needs to restart the process
		entities.set(entity.id, {
			entity: new WeakRef(entity),
			referencedVariableIds: null,
			dependsOnRenderClock: false,
		})

		logger.silly(`Queued entity ${entity.id}/${expression} for processing`)

		this.#debounceProcessPending()
	}

	/**
	 * Stop tracking any special expressions in an entity.  This aborts pending
	 * processing of those special expressions to compute their new values.
	 */
	forgetEntity(entityId: string): void {
		for (const entities of this.#allEntityMaps) {
			entities.delete(entityId)
		}

		// Processing ends by registering what the remaining entities read, so this stops tracking what the
		// forgotten one did. Debounced, so a burst of removals rescans the entities once
		this.#debounceProcessPending()
	}

	/**
	 * Inform the entity manager that the render clock has ticked.
	 * This will cause any clock-sensitive entities to be re-parsed.
	 */
	onRenderClockTick(): void {
		if (this.#destroyed) return

		let anyInvalidated = false
		for (const entities of this.#allEntityMaps) {
			for (const wrapper of entities.values()) {
				if (!wrapper.dependsOnRenderClock) continue

				// Clock-sensitive entities always need recomputation on tick
				wrapper.referencedVariableIds = null
				anyInvalidated = true
			}
		}

		if (anyInvalidated) {
			this.#debounceProcessPending()
		} else {
			// Nothing depends on the clock anymore (eg the entity was removed or changed), so stop ticking.
			// Processing subscribes again if an entity becomes clock-sensitive
			this.#unsubscribeRenderClock?.()
			this.#unsubscribeRenderClock = null
		}
	}

	#hasClockSensitiveEntity(): boolean {
		for (const entities of this.#allEntityMaps) {
			for (const wrapper of entities.values()) {
				if (wrapper.dependsOnRenderClock) return true
			}
		}
		return false
	}

	/**
	 * Inform the entity manager that some variables have changed.
	 * This will cause any entities that reference those variables to be re-parsed and sent to the module.
	 */
	onVariableDependenciesChanged(
		_hits: ReadonlyArray<VariableDependency<null>>,
		variableIds: ReadonlySet<string>
	): void {
		if (this.#destroyed) return

		let anyInvalidated = false
		for (const entities of this.#allEntityMaps) {
			for (const wrapper of entities.values()) {
				// Check if already queued for processing
				const referencedVariableIds = wrapper.referencedVariableIds
				if (!referencedVariableIds) continue

				if (variableIds.isDisjointFrom(referencedVariableIds)) {
					// No variables changed that we care about, nothing to do
					continue
				}

				// The entity needs re-processing
				wrapper.referencedVariableIds = null
				anyInvalidated = true
			}
		}

		if (anyInvalidated) this.#debounceProcessPending()
	}
}
