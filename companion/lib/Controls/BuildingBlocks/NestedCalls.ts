/**
 * What a building block (eg a custom action) ends up calling or using, through the others of its kind it calls
 */
export interface NestedCallAnalysis {
	/** The ids of every one it calls, directly or through others */
	readonly calledIds: ReadonlySet<string>
	/** The ids along a path of calls which comes back to it, starting with it, or null if there is none */
	readonly loop: string[] | null
	/** Whether a chain of calls from it nests more than the maximum depth */
	readonly tooDeep: boolean
}

/**
 * Work out what each of a kind of building block ends up calling (or using), through the others it calls, to find
 * the calls which loop back into it, and those nested more than a maximum depth
 * @param directCalls The ids of the others each calls directly, by its id
 * @param maxDepth The most which can be nested in a chain of calls, counting the first
 */
export function analyseNestedCalls(
	directCalls: ReadonlyMap<string, ReadonlySet<string>>,
	maxDepth: number
): Map<string, NestedCallAnalysis> {
	const result = new Map<string, NestedCallAnalysis>()
	// Shared by every one, as calls which branch and join again lead to the same ones many times
	const knownChains = new Map<string, number>()

	for (const id of directCalls.keys()) {
		result.set(id, {
			calledIds: findCalledIds(directCalls, id),
			loop: findLoop(directCalls, id),
			tooDeep: longestChain(directCalls, maxDepth, id, new Set(), knownChains).length > maxDepth,
		})
	}

	return result
}

function findCalledIds(directCalls: ReadonlyMap<string, ReadonlySet<string>>, id: string): Set<string> {
	const found = new Set<string>()
	const pending = [...(directCalls.get(id) ?? [])]
	while (pending.length > 0) {
		const next = pending.pop()!
		if (found.has(next)) continue
		found.add(next)
		pending.push(...(directCalls.get(next) ?? []))
	}
	return found
}

/** The shortest path of calls from one back to itself */
function findLoop(directCalls: ReadonlyMap<string, ReadonlySet<string>>, id: string): string[] | null {
	const previous = new Map<string, string>()
	const queue = [id]
	while (queue.length > 0) {
		const current = queue.shift()!
		for (const next of directCalls.get(current) ?? []) {
			if (next === id) {
				const path = [id]
				for (let step: string | undefined = current; step !== id && step !== undefined; step = previous.get(step)) {
					path.splice(1, 0, step)
				}
				path.push(id)
				return path
			}
			if (previous.has(next)) continue
			previous.set(next, current)
			queue.push(next)
		}
	}
	return null
}

/**
 * The number in the longest chain of calls from one, not following a loop
 * @param maxDepth The depth beyond which the chain is too deep, so needn't be searched further
 * @param inChain Those already in the chain leading to this one
 * @param knownChains The longest chain from those where it doesn't depend on the chain leading to them
 * @returns The length, and whether it depends on the chain leading to it, as it met one already in it
 */
function longestChain(
	directCalls: ReadonlyMap<string, ReadonlySet<string>>,
	maxDepth: number,
	id: string,
	inChain: Set<string>,
	knownChains: Map<string, number>
): { length: number; dependsOnChain: boolean } {
	if (inChain.has(id)) return { length: 0, dependsOnChain: true }
	// The chain leading here is already as deep as can be, so this one is too many. Going no further keeps a graph full
	// of loops from being searched along every path
	if (inChain.size >= maxDepth) return { length: 1, dependsOnChain: true }

	const known = knownChains.get(id)
	if (known !== undefined) return { length: known, dependsOnChain: false }

	inChain.add(id)
	let longest = 0
	let dependsOnChain = false
	let stoppedEarly = false
	for (const next of directCalls.get(id) ?? []) {
		const chain = longestChain(directCalls, maxDepth, next, inChain, knownChains)
		longest = Math.max(longest, chain.length)
		dependsOnChain ||= chain.dependsOnChain
		// Stop once it is clear the chain through here is too deep, as the number of chains through loops can grow quickly
		if (inChain.size + longest > maxDepth) {
			stoppedEarly = true
			break
		}
	}
	inChain.delete(id)

	// Without meeting the chain leading to it, it isn't part of a loop, so its longest chain is the same however it is
	// reached. One cut short has only been partly searched, so isn't known in full
	if (!dependsOnChain && !stoppedEarly) knownChains.set(id, longest + 1)

	return { length: longest + 1, dependsOnChain: dependsOnChain || stoppedEarly }
}
