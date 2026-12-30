import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import type {
	EntityModelType,
	FeedbackValue,
	RawStoreResultCustomVariable,
	RawStoreResultLocalVariable,
	RawStoreResultPageVariable,
} from '@companion-app/shared/Model/EntityModel.js'
import type { ExpressionValueType } from '@companion-app/shared/Model/Options.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import type { EntityDefinition } from '../../Instance/Definitions.js'
import type { InstanceProcessManager } from '../../Instance/ProcessManager.js'
import type { InternalController } from '../../Internal/Controller.js'
import type {
	ExpressionParserOptions,
	VariablesAndExpressionParser,
} from '../../Variables/VariablesAndExpressionParser.js'
import type { CustomActionInstancesForEntity } from '../CustomActions/CustomActionInstanceManager.js'
import type { CustomFeedbackInstancesForEntity } from '../CustomFeedbacks/CustomFeedbackInstanceManager.js'
import type { ControlEntityInstance } from './EntityInstance.js'
import type { ControlEntityList } from './EntityList.js'
import type { EntityPoolSpecialExpressionManager } from './EntitySpecialExpressionManager.js'

export type { FeedbackExecutionContext } from '../../Internal/Types.js'

/** Where to add an entity in its list: right after or before another of the list, or null for the end */
export type EntityInsertPosition = { afterId: string } | { beforeId: string } | null

export interface InstanceDefinitionsForEntity {
	/** An entity only knows its type at runtime, so gets either kind of definition */
	getEntityDefinition(
		entityType: EntityModelType,
		connectionId: string,
		definitionId: string
	): EntityDefinition | undefined
}

export type ProcessManagerForEntity = Pick<
	InstanceProcessManager,
	'connectionEntityUpdate' | 'connectionEntityDelete' | 'connectionEntityLearnOptions'
>

export type InternalControllerForEntity = Pick<
	InternalController,
	'entityUpdate' | 'entityDelete' | 'entityUpgrade' | 'executeLogicFeedback' | 'evaluateFeedbackValue'
>

/**
 * Where the entities of a list get their variables from. The entities of a control use the variables of that control,
 * but a list can provide a different scope for its entities, such as a run of a custom action
 */
export interface EntityScope {
	/** Tracks the expressions of the entities which are not part of their options, such as isInverted */
	readonly specialExpressionManager: EntityPoolSpecialExpressionManager
	/**
	 * The control ids of the custom actions and feedbacks the entities are running inside, outermost first.
	 * Empty for the entities of an ordinary control
	 */
	readonly customActionChain: ReadonlyArray<string>
	/** Builds the copy of a custom action held by an action which calls it */
	readonly customActionInstances: CustomActionInstancesForEntity
	/** Builds the copy of a custom feedback held by a feedback which uses it */
	readonly customFeedbackInstances: CustomFeedbackInstancesForEntity
	/**
	 * Whether the entities are copies which exist only while running, such as of a custom action. They are rebuilt
	 * from what they copy when it changes, so are never upgraded or saved themselves
	 */
	readonly isTransient: boolean
	/**
	 * Some local variables among the entities have changed value. A control reports its own local variables itself, so
	 * only a copy, whose values are its own, needs to do anything
	 * @param names The names of the variables, with their `local:` prefix
	 */
	localVariablesChanged(names: ReadonlySet<string>): void
	/** Create a parser for the options of the entities */
	createVariablesAndExpressionParser(
		overrideVariableValues: VariableValues | null,
		options?: ExpressionParserOptions
	): VariablesAndExpressionParser
}

/**
 * How entities being loaded get their ids: `false` keeps their own, `true` gives each a new random id, as for a
 * duplicate, or a function gives each an id derived from its own, as for a copy which must be matched to the original
 */
export type NewEntityIds = boolean | ((id: string) => string)

/**
 * A copy of something held by an entity, such as of a custom action, which exists only while it is needed. Its lists
 * are included with the entities of the one holding it, which subscribes them in order once it holds it
 */
export interface TransientCopy {
	readonly lists: ReadonlyArray<ControlEntityList>
	/**
	 * The feedback or isInverted values of some entities of the copy have changed. Nothing else is told, as the lists
	 * are not part of those of the control
	 * @param changed The entities which changed
	 */
	valuesChanged(changed: ControlEntityInstance[]): void
}

export interface NewFeedbackValue {
	entityId: string
	controlId: SomeControlId

	value: FeedbackValue
}

type StoreResultInLocalVariable = {
	type: RawStoreResultLocalVariable['type']
	location: ExpressionValueType<RawStoreResultLocalVariable['location']>
	variableName: ExpressionValueType<RawStoreResultLocalVariable['variableName']>
}

type StoreResultInPageVariable = {
	type: RawStoreResultPageVariable['type']
	page: ExpressionValueType<RawStoreResultPageVariable['page']>
	variableName: ExpressionValueType<RawStoreResultPageVariable['variableName']>
}

type StoreResultInCustomVariable = {
	type: RawStoreResultCustomVariable['type']
	variableName: ExpressionValueType<RawStoreResultCustomVariable['variableName']>
	createIfNotExists: RawStoreResultCustomVariable['createIfNotExists']
}

export type StoreResult = StoreResultInLocalVariable | StoreResultInPageVariable | StoreResultInCustomVariable
