import type { ControlLocationString } from '@companion-app/shared/Model/Common.js'
import type { SomeButtonGraphicsDrawElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import type { VariableValues } from '@companion-app/shared/Model/Variables.js'
import type { CompositeElementIdString } from '../Instance/Definitions.js'
import type { ElementReferences } from './ConvertGraphicsElements/Helper.js'

/**
 * Result of converting a single graphics element for drawing
 */
export interface ElementConversionCacheEntry {
	/** The converted draw element, or null if the element was disabled and filtered out */
	readonly drawElement: SomeButtonGraphicsDrawElement | null
	/** Per-element references (variables used, clock sensitivity) accumulated during conversion */
	readonly references: ElementReferences

	/** Composite element information if this element is a composite */
	readonly compositeElement: {
		/** Composite element types referenced during evaluation (for composite elements only) */
		readonly elementId: CompositeElementIdString

		/** Property overrides applied to child elements */
		readonly childPropOverrides: VariableValues
		/** Prefix applied to child element IDs */
		readonly childIdPrefix: string
		/** Whether the draw element is a placeholder (missing definition or cycle), with no children to convert */
		readonly isPlaceholder: boolean
	} | null

	/**
	 * The location string (e.g. '1/0/0') directly referenced by this element (if it is a reference element).
	 *
	 * This intentionally stores only the **direct** reference target, not the full transitive closure.
	 * Transitive invalidation is handled by the event-driven chain: when C changes, B redraws and emits
	 * `button_drawn`, which A observes and uses to re-fetch B's now-updated render via `getRenderAtLocation`.
	 * Storing transitive locations here would cause A to evict its cache and call `getRenderAtLocation(B)`
	 * before B has had a chance to re-render, embedding stale B content and triggering a redundant
	 * extra redraw.
	 */
	readonly referencedLocation?: ControlLocationString | null
}

/**
 * Per-control cache for element conversion results.
 * Maintains a cache of converted draw elements with their dependency tracking,
 * and supports queued invalidation for thread-safe operation.
 */
export class ElementConversionCache {
	/** Cache of converted elements by element ID */
	readonly #cache = new Map<string, ElementConversionCacheEntry>()

	/** Queue of element IDs to invalidate before next conversion */
	readonly #invalidationQueue = new Set<string>()

	/** Composite element types that should trigger invalidation of elements using them */
	readonly #compositeTypesToInvalidate = new Set<CompositeElementIdString>()

	/** Variables that changed and should trigger invalidation of elements using them */
	readonly #changedVariables = new Set<string>()

	/**
	 * The type of each composite element drawn, by its id, whether or not it is cached itself (one which animates isn't),
	 * so that the children cached under it can be found when its type changes
	 */
	readonly #compositeUses = new Map<string, CompositeElementIdString>()

	/**
	 * Get a cached element entry
	 * @param elementId The element ID to look up
	 * @returns The cached entry, or undefined if not cached
	 */
	get(elementId: string): ElementConversionCacheEntry | undefined {
		return this.#cache.get(elementId)
	}

	/**
	 * Cache a converted element
	 * @param elementId The element ID
	 * @param entry The conversion result to cache
	 */
	set(elementId: string, entry: ElementConversionCacheEntry): void {
		this.#cache.set(elementId, entry)
	}

	/**
	 * Note a composite element which has been drawn, so that its children can be invalidated with it
	 * @param elementId The id of the element
	 * @param compositeTypeId The composite element type it draws
	 */
	noteCompositeUse(elementId: string, compositeTypeId: CompositeElementIdString): void {
		this.#compositeUses.set(elementId, compositeTypeId)
	}

	/**
	 * Delete a cached element
	 * @param elementId The element ID to delete
	 */
	delete(elementId: string): void {
		this.#cache.delete(elementId)
	}

	/**
	 * Queue an element for invalidation. Thread-safe - the actual invalidation
	 * will be applied before the next conversion starts.
	 * @param elementId The element ID to invalidate
	 */
	queueInvalidate(elementId: string): void {
		this.#invalidationQueue.add(elementId)
	}

	/**
	 * Queue a composite element type for invalidation. All elements using this
	 * composite type will be invalidated before the next conversion.
	 * @param compositeTypeId The composite element type ID
	 */
	queueInvalidateCompositeType(compositeTypeIds: Iterable<CompositeElementIdString>): void {
		for (const id of compositeTypeIds) {
			this.#compositeTypesToInvalidate.add(id)
		}
	}

	/**
	 * Queue all reference elements pointing to a given location for invalidation.
	 * @param locationStr The location string (e.g. '1/0/0') whose referencing elements should be invalidated
	 */
	queueInvalidateReferencedLocation(locationStr: ControlLocationString): void {
		for (const [elementId, entry] of this.#cache) {
			if ((entry.referencedLocation ?? null) === locationStr) {
				this.#invalidationQueue.add(elementId)
			}
		}
	}

	/**
	 * Queue variables for invalidation. All elements using any of these
	 * variables will be invalidated before the next conversion.
	 * @param changedVariables Set of variable names that have changed
	 */
	queueInvalidateVariables(changedVariables: Iterable<string>): void {
		for (const variable of changedVariables) {
			this.#changedVariables.add(variable)
		}
	}

	/**
	 * Apply all queued invalidations. Call this at the start of a conversion
	 * operation to ensure thread-safe invalidation.
	 */
	applyQueuedInvalidations(): void {
		// Apply direct invalidations
		for (const elementId of this.#invalidationQueue) {
			this.#cache.delete(elementId)
		}
		this.#invalidationQueue.clear()

		// Apply composite type invalidations
		if (this.#compositeTypesToInvalidate.size > 0) {
			const compositeIds: string[] = []
			for (const [elementId, entry] of this.#cache) {
				if (entry.compositeElement && this.#compositeTypesToInvalidate.has(entry.compositeElement.elementId)) {
					compositeIds.push(elementId)
				}
			}
			// Those which aren't cached themselves, such as one which animates, can still have cached children
			for (const [elementId, compositeTypeId] of this.#compositeUses) {
				if (this.#compositeTypesToInvalidate.has(compositeTypeId)) compositeIds.push(elementId)
			}
			// The children of a composite are cached under its id, followed by `-` or `/` (see childIdPrefix), and are
			// drawn from its old definition, so must go too
			for (const elementId of this.#cache.keys()) {
				if (compositeIds.some((id) => elementId === id || isChildIdOf(elementId, id))) {
					this.#cache.delete(elementId)
				}
			}
			this.#compositeTypesToInvalidate.clear()
		}

		// Apply variable-based invalidations
		if (this.#changedVariables.size > 0) {
			for (const [elementId, entry] of this.#cache) {
				// Check if any of the element's used variables are in the changed set
				if (!entry.references.usedVariables.isDisjointFrom(this.#changedVariables)) {
					this.#cache.delete(elementId)
					continue
				}
			}
			this.#changedVariables.clear()
		}
	}

	/**
	 * Purge elements that are no longer in the active element list.
	 * Call this after conversion to clean up removed elements while
	 * keeping disabled elements cached.
	 * @param activeElementIds Set of element IDs that are currently in the element tree
	 */
	purgeUnusedElements(activeElementIds: ReadonlySet<string>): void {
		for (const elementId of this.#cache.keys()) {
			if (!activeElementIds.has(elementId)) {
				this.#cache.delete(elementId)
			}
		}
		for (const elementId of this.#compositeUses.keys()) {
			if (!activeElementIds.has(elementId)) {
				this.#compositeUses.delete(elementId)
			}
		}
	}

	/**
	 * Clear the entire cache. Used when the control is destroyed or
	 * when a full refresh is needed.
	 */
	clear(): void {
		this.#cache.clear()
		this.#compositeUses.clear()
		this.#invalidationQueue.clear()
		this.#compositeTypesToInvalidate.clear()
		this.#changedVariables.clear()
	}
}

/** Whether an element id is that of an element drawn inside a composite element, with its id */
function isChildIdOf(elementId: string, compositeId: string): boolean {
	if (!elementId.startsWith(compositeId)) return false
	const separator = elementId[compositeId.length]
	return separator === '-' || separator === '/'
}
