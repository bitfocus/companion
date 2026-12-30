import { useLocalStorage } from '~/Hooks/useLocalStorage.js'
import type { PresetPlacementMode } from './PresetDragItem.js'

/**
 * Whether newly dropped presets are placed as live references or one-off copies.
 * Persisted in localStorage per module, as whether linking suits depends on its presets, and shared (in-tab) between
 * the Presets panel toggle and the draggable icons.
 * Defaults to 'reference'.
 * @param scope The module whose presets are being placed, or the connection id for presets which have no module
 */
export function usePresetPlacementMode(scope: string): [PresetPlacementMode, (mode: PresetPlacementMode) => void] {
	const [mode, setMode] = useLocalStorage<PresetPlacementMode>(`presets.placementMode.${scope}`, 'reference')
	return [mode, setMode]
}
