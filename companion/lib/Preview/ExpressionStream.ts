import EventEmitter from 'node:events'
import isEqual from 'fast-deep-equal'
import type { JsonValue } from 'type-fest'
import z from 'zod'
import { ParseControlId, zodSomeControlId, type SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ExecuteExpressionResult, ExpressionStreamResult } from '@companion-app/shared/ExpressionResult.js'
import { ExpressionOrJsonValueSchema, type ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { stringifyVariableValue, type VariableValues } from '@companion-app/shared/Model/Variables.js'
import { assertNever } from '@companion-app/shared/Util.js'
import type { ControlsController } from '../Controls/Controller.js'
import type { RenderClock } from '../Controls/RenderClock.js'
import LogController from '../Log/Controller.js'
import type { IPageStore } from '../Page/Store.js'
import { publicProcedure, router, toIterable } from '../UI/TRPC.js'
import type { LocalVariablesController } from '../Variables/LocalVariablesController.js'
import type { VariablesAndExpressionParser } from '../Variables/VariablesAndExpressionParser.js'

const contextResolutionSchema = z
	.discriminatedUnion('type', [
		z.object({
			type: z.literal('localVariable'),
			locationValue: ExpressionOrJsonValueSchema,
			nameValue: ExpressionOrJsonValueSchema,
		}),
		z.object({
			type: z.literal('pageVariable'),
			pageValue: ExpressionOrJsonValueSchema,
			nameValue: ExpressionOrJsonValueSchema,
		}),
		z.object({ type: z.literal('customVariable'), nameValue: ExpressionOrJsonValueSchema }),
	])
	.optional()

type ContextResolutionInput = NonNullable<z.infer<typeof contextResolutionSchema>>

export class PreviewExpressionStream {
	readonly #logger = LogController.createLogger('Variables/ExpressionStream')

	readonly #controlsController: ControlsController
	readonly #pageStore: IPageStore
	readonly #localVariables: LocalVariablesController

	readonly #sessions = new Map<string, ExpressionStreamSession>()

	readonly #unsubscribeRenderClock: () => void

	constructor(
		controlsController: ControlsController,
		pageStore: IPageStore,
		localVariables: LocalVariablesController,
		renderClock: RenderClock
	) {
		this.#controlsController = controlsController
		this.#pageStore = pageStore
		this.#localVariables = localVariables
		this.#unsubscribeRenderClock = renderClock.subscribe(() => this.#onRenderClockTick())
	}

	destroy(): void {
		this.#unsubscribeRenderClock()
	}

	createTrpcRouter() {
		const self = this
		return router({
			watchExpression: publicProcedure
				.input(
					z.object({
						expression: z.string(),
						controlId: zodSomeControlId.nullable(),
						requiredType: z.string().optional(),
						isVariableString: z.boolean(),
						contextResolution: contextResolutionSchema,
					})
				)
				.subscription(async function* ({ input, signal, ctx }) {
					const contextResolutionKey = input.contextResolution ? JSON.stringify(input.contextResolution) : ''
					const expressionId = `${input.controlId}::${input.expression}::${input.requiredType}::${input.isVariableString ? 'variable' : 'expression'}::${contextResolutionKey}`
					let session = self.#sessions.get(expressionId)

					try {
						if (!session) {
							self.#logger.debug(`Client "${ctx.clientId}" subscribed to new session: ${expressionId}`)

							session = {
								expressionId,
								controlId: input.controlId,
								expression: input.expression,
								requiredType: input.requiredType,
								isVariableString: input.isVariableString,
								contextResolution: input.contextResolution,
								resolvedTargetControlId: undefined,

								latestResult: { ok: true, value: undefined, variableIds: new Set(), clockCycleMs: 0 },
								changes: new EventEmitter(),
							}
							self.#sessions.set(expressionId, session)

							session.latestResult = input.isVariableString
								? self.#parseVariables(session)
								: self.#executeExpression(session)
						} else {
							self.#logger.debug(`Client "${ctx.clientId}" subscribed to existing session: ${expressionId}`)
						}

						const changes = toIterable(session.changes, 'change', signal)

						yield convertExpressionResult(session.latestResult)

						for await (const [change] of changes) {
							yield change
						}
					} finally {
						self.#logger.debug(`Client "${ctx.clientId}" unsubscribed from session: ${expressionId}`)

						// Stop the session if no clients are left
						if (session && session.changes.listenerCount('change') === 0) {
							self.#sessions.delete(expressionId)

							self.#logger.debug(`Session "${expressionId}" has no more clients, terminated`)
						}
					}
				}),
		})
	}

	#onRenderClockTick = (): void => {
		for (const [, session] of this.#sessions) {
			if (session.latestResult.clockCycleMs === 0) continue

			const newValue = session.isVariableString ? this.#parseVariables(session) : this.#executeExpression(session)
			session.latestResult = newValue

			session.changes.emit('change', convertExpressionResult(newValue))
		}
	}

	onVariablesChanged = (changed: ReadonlySet<string>, controlIdFilter: ReadonlySet<SomeControlId> | null): void => {
		for (const [expressionId, session] of this.#sessions) {
			// Always re-evaluate when the scoped change hits the resolved target control's local variables
			const isTargetControlChange =
				controlIdFilter !== null &&
				(session.contextResolution?.type === 'localVariable' || session.contextResolution?.type === 'pageVariable') &&
				session.resolvedTargetControlId != null &&
				controlIdFilter.has(session.resolvedTargetControlId)

			if (!isTargetControlChange) {
				if (controlIdFilter && (session.controlId == null || !controlIdFilter.has(session.controlId))) continue
				if (session.latestResult.variableIds.isDisjointFrom(changed)) continue
			}

			// There is some overlap (or target control changed), re-evaluate the expression
			// Future: this doesn't need to be done immediately, debounce it?
			this.#reevaluateSession(expressionId, session)
		}
	}

	/**
	 * A control was created/moved/removed at a grid location.
	 * This is what makes localVariable contexts react to their target location being (re)populated
	 * or vacated — those changes don't touch any tracked variableIds, so onVariablesChanged cannot
	 * catch them. It also keeps sessions for a moved control fresh ($(this:page) etc).
	 */
	onControlIdsLocationChanged = (controlIds: SomeControlId[]): void => {
		const changedControlIds = new Set(controlIds)

		for (const [expressionId, session] of this.#sessions) {
			// The session's own control moving changes what this:* variables resolve to
			const ownControlMoved = !!session.controlId && changedControlIds.has(session.controlId)

			// A localVariable/pageVariable context must re-resolve unless it is pinned to an unaffected control.
			const targetMayHaveChanged =
				(session.contextResolution?.type === 'localVariable' || session.contextResolution?.type === 'pageVariable') &&
				(session.resolvedTargetControlId === undefined || changedControlIds.has(session.resolvedTargetControlId))

			if (!ownControlMoved && !targetMayHaveChanged) continue

			this.#reevaluateSession(expressionId, session)
		}
	}

	#reevaluateSession(expressionId: string, session: ExpressionStreamSession): void {
		this.#logger.silly(
			`Re-evaluating expression: ${expressionId} for ${session.changes.listenerCount('change')} clients`
		)

		const newValue = session.isVariableString ? this.#parseVariables(session) : this.#executeExpression(session)
		const previousResult = session.latestResult
		session.latestResult = newValue

		// Skip the emit when the client-visible result is unchanged
		if (isResultEqual(previousResult, newValue)) return

		session.changes.emit('change', convertExpressionResult(newValue))
	}

	/**
	 * The page number of the previewed control, used to resolve the "This page" (0) choice of a
	 * pageVariable context.
	 */
	#thisPageNumberFor(controlId: SomeControlId | null): number | null {
		if (!controlId) return null
		const parsed = ParseControlId(controlId)
		if (parsed?.type === 'page') return this.#pageStore.getPageNumber(parsed.pageId)
		return this.#pageStore.getLocationOfControlId(controlId)?.pageNumber ?? null
	}

	#resolveFieldToString(
		fieldValue: ExpressionOrValue<JsonValue | undefined>,
		parser: VariablesAndExpressionParser
	): { value: string | undefined; variableIds: ReadonlySet<string> } {
		try {
			const parsed = parser.parseEntityOption(fieldValue, { allowExpression: true, parseVariables: true })
			return {
				value: parsed.ok ? (stringifyVariableValue(parsed.value) ?? undefined) : undefined,
				variableIds: parsed.variableIds,
			}
		} catch {
			return { value: undefined, variableIds: new Set() }
		}
	}

	#resolveContextOverrides(
		contextResolution: ContextResolutionInput,
		session: ExpressionStreamSession
	): { overrides: VariableValues | null; extraVariableIds: ReadonlySet<string> } {
		const parser = this.#controlsController.createVariablesAndExpressionParser(session.controlId, null)

		if (contextResolution.type === 'localVariable') {
			const locationRes = this.#resolveFieldToString(contextResolution.locationValue, parser)
			const nameRes = this.#resolveFieldToString(contextResolution.nameValue, parser)
			const extraVariableIds = locationRes.variableIds.union(nameRes.variableIds)

			if (!locationRes.value || !nameRes.value) {
				// Field resolution failed: the field inputs are tracked in extraVariableIds, so any
				// change to them retriggers through the normal variableIds overlap check
				session.resolvedTargetControlId = undefined
				return { overrides: null, extraVariableIds }
			}

			// Map the location to a control.
			const localVariable = this.#localVariables.localVariableFor(locationRes.value, nameRes.value, {
				controlId: session.controlId,
				location: undefined,
				frame: null,
			})
			if (!localVariable) {
				// No control at the resolved location
				session.resolvedTargetControlId = undefined
				return { overrides: null, extraVariableIds }
			}

			// Store the target controlId so onVariablesChanged can trigger re-evaluation
			session.resolvedTargetControlId = localVariable.controlId

			return { overrides: this.#localVariables.getLocalVariableContextFor(localVariable), extraVariableIds }
		} else if (contextResolution.type === 'pageVariable') {
			const pageRes = this.#resolveFieldToString(contextResolution.pageValue, parser)
			const nameRes = this.#resolveFieldToString(contextResolution.nameValue, parser)
			const extraVariableIds = pageRes.variableIds.union(nameRes.variableIds)

			if (!pageRes.value || !nameRes.value) {
				// Field resolution failed: the field inputs are tracked in extraVariableIds, so any
				// change to them retriggers through the normal variableIds overlap check
				session.resolvedTargetControlId = undefined
				return { overrides: null, extraVariableIds }
			}

			// The picker's "This page" choice (0) resolves against the page of the control being previewed.
			const pageVariable = this.#localVariables.pageVariableFor(
				pageRes.value,
				nameRes.value,
				this.#thisPageNumberFor(session.controlId)
			)
			if (!pageVariable) {
				// No page for the resolved page number
				session.resolvedTargetControlId = undefined
				return { overrides: null, extraVariableIds }
			}

			// Store the target controlId so onVariablesChanged can trigger re-evaluation
			session.resolvedTargetControlId = pageVariable.controlId

			return { overrides: this.#localVariables.getLocalVariableContextFor(pageVariable), extraVariableIds }
		} else if (contextResolution.type === 'customVariable') {
			const nameRes = this.#resolveFieldToString(contextResolution.nameValue, parser)

			if (!nameRes.value) return { overrides: null, extraVariableIds: nameRes.variableIds }

			const customVariableId = `custom:${nameRes.value}`
			const extraVariableIds = new Set(nameRes.variableIds)
			extraVariableIds.add(customVariableId)

			// Read the current value of the custom variable (preserves numeric type)
			const valueResult = parser.executeExpression(`$(${customVariableId})`, undefined)
			return {
				overrides: { 'this:current': valueResult.ok ? valueResult.value : undefined },
				extraVariableIds,
			}
		} else {
			assertNever(contextResolution)
			return { overrides: null, extraVariableIds: new Set() }
		}
	}

	#withContextTracking = (
		result: ExecuteExpressionResult,
		extraVariableIds: ReadonlySet<string>
	): ExecuteExpressionResult => {
		if (extraVariableIds.size === 0) return result
		return { ...result, variableIds: result.variableIds.union(extraVariableIds) }
	}

	#executeExpression = (session: ExpressionStreamSession): ExecuteExpressionResult => {
		let overrides: VariableValues | null = null
		let extraVariableIds: ReadonlySet<string> = new Set()

		if (session.contextResolution) {
			const resolved = this.#resolveContextOverrides(session.contextResolution, session)
			overrides = resolved.overrides
			extraVariableIds = resolved.extraVariableIds
		}

		const parser = this.#controlsController.createVariablesAndExpressionParser(session.controlId, overrides)

		return this.#withContextTracking(
			parser.executeExpression(session.expression, session.requiredType),
			extraVariableIds
		)
	}

	#parseVariables = (session: ExpressionStreamSession): ExecuteExpressionResult => {
		let overrides: VariableValues | null = null
		let extraVariableIds: ReadonlySet<string> = new Set()

		if (session.contextResolution) {
			const resolved = this.#resolveContextOverrides(session.contextResolution, session)
			overrides = resolved.overrides
			extraVariableIds = resolved.extraVariableIds
		}

		const parser = this.#controlsController.createVariablesAndExpressionParser(session.controlId, overrides)

		const res = parser.parseVariables(session.expression)
		return this.#withContextTracking(
			{ ok: true, value: res.text, variableIds: res.variableIds, clockCycleMs: res.clockCycleMs },
			extraVariableIds
		)
	}
}

interface ExpressionStreamSession {
	readonly expressionId: string
	readonly controlId: SomeControlId | null
	readonly expression: string
	readonly requiredType: string | undefined
	readonly isVariableString: boolean
	readonly contextResolution: ContextResolutionInput | undefined
	resolvedTargetControlId: SomeControlId | undefined

	latestResult: ExecuteExpressionResult

	readonly changes: EventEmitter<{ change: [ExpressionStreamResult] }>
}

function convertExpressionResult(result: ExecuteExpressionResult): ExpressionStreamResult {
	if (result.ok) {
		return { ok: true, value: result.value }
	} else {
		return { ok: false, error: result.error }
	}
}

/** Compare the client-visible portion of two results (variableIds are intentionally ignored) */
function isResultEqual(a: ExecuteExpressionResult, b: ExecuteExpressionResult): boolean {
	if (a.ok && b.ok) return isEqual(a.value, b.value)
	if (!a.ok && !b.ok) return a.error === b.error
	return false
}
