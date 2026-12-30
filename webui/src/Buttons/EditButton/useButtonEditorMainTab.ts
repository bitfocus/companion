import { useCallback, useEffect, useMemo } from 'react'
import { GetStepIds } from '@companion-app/shared/Controls.js'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import { useLocalStorage } from '~/Hooks/useLocalStorage.js'

export interface ButtonEditorExtraTabs {
	id: string
	name: string
	position: 'start' | 'end'
	/** A count to show on the tab, such as how many inputs there are */
	count?: number
}

export interface ButtonEditorMainTab {
	id: string
	name: string
	count?: number
}

/** Where the editor is within a button, which the buttons page keeps in its URL */
export interface ButtonEditorPosition {
	/** The tab asked for, or null for the one last used */
	tab: string | null
	/** The action step asked for, or null for the first */
	stepId: string | null
	setPosition: (tab: string, stepId: string | null) => void
	/** Show an action step, if the Actions tab of this button is still the one shown */
	setStepId: (stepId: string | null) => void
}

export interface ButtonEditorMainTabState {
	tabs: ButtonEditorMainTab[]
	activeTab: string
	setActiveTab: (tab: string) => void
}

/** The editor's top level tabs: Actions plus the extra tabs */
export function useButtonEditorTabs(
	steps: NormalButtonSteps,
	extraTabs: ButtonEditorExtraTabs[]
): ButtonEditorMainTab[] {
	const stepCount = GetStepIds(steps).length

	return useMemo(() => {
		return [
			...extraTabs
				.filter((tab) => tab.position === 'start')
				.map((tab) => ({ id: tab.id, name: tab.name, count: tab.count })),
			{ id: 'actions', name: 'Actions', count: stepCount > 1 ? stepCount : undefined },
			...extraTabs
				.filter((tab) => tab.position === 'end')
				.map((tab) => ({ id: tab.id, name: tab.name, count: tab.count })),
		]
	}, [stepCount, extraTabs])
}

/** The editor's top level tabs, with the selected one remembered by the browser */
export function useButtonEditorMainTab(
	steps: NormalButtonSteps,
	extraTabs: ButtonEditorExtraTabs[],
	position: ButtonEditorPosition
): ButtonEditorMainTabState {
	const tabs = useButtonEditorTabs(steps, extraTabs)

	// The tab last chosen, for when the URL doesn't say
	const [rememberedTab, setRememberedTab] = useLocalStorage('buttonEditor.activeMainTab', 'actions')

	const isTab = (id: string | null) => tabs.some((t) => t.id === id)
	const activeTab =
		position.tab !== null && isTab(position.tab) ? position.tab : isTab(rememberedTab) ? rememberedTab : 'actions'

	// Write down the tab actually shown, whether none was asked for or it isn't one this button has
	const { tab: positionTab, stepId, setPosition } = position
	useEffect(() => {
		if (positionTab !== activeTab) setPosition(activeTab, stepId)
	}, [positionTab, activeTab, stepId, setPosition])

	const setActiveTab = useCallback(
		(tab: string) => {
			setRememberedTab(tab)
			setPosition(tab, null)
		},
		[setRememberedTab, setPosition]
	)

	return { tabs, activeTab, setActiveTab }
}

/** The tabs a regular (layered) button has besides Actions */
export const LayeredButtonExtraTabs: ButtonEditorExtraTabs[] = [
	{ id: 'style', name: 'Style', position: 'end' },
	{ id: 'feedbacks', name: 'Feedbacks', position: 'end' },
	{ id: 'variables', name: 'Local Variables', position: 'end' },
	{ id: 'options', name: 'Options', position: 'end' },
]
