/* eslint-disable react-refresh/only-export-components */
import { Tabs } from '@base-ui/react/tabs'
import './TabArea.css'
import classNames from 'classnames'
import { useEffect, useRef } from 'react'

// ─── Root ─────────────────────────────────────────────────────────────────────

export interface TabAreaRootProps extends Omit<Tabs.Root.Props, 'className'> {
	className?: string
	/**
	 * `underline` is a full-width tab bar with the active tab underlined, for switching a whole page or modal.
	 * `pills` is a compact row of text pills with no bar, for switching between views inside an edit panel.
	 * `compact` is small bordered tabs on a muted strip, with tighter panels, for a narrow side panel.
	 */
	variant: 'underline' | 'pills' | 'compact'
}

function TabAreaRoot({ className, variant, ...props }: TabAreaRootProps): React.JSX.Element {
	return (
		<Tabs.Root
			className={classNames(
				'tab-area',
				{ 'tab-area-pills': variant === 'pills', 'tab-area-compact': variant === 'compact' },
				className
			)}
			{...props}
		/>
	)
}

// ─── List ─────────────────────────────────────────────────────────────────────

export interface TabAreaListProps extends Omit<Tabs.List.Props, 'className'> {
	className?: string
}

function TabAreaList({ className, ...props }: TabAreaListProps): React.JSX.Element {
	const ref = useRef<HTMLDivElement>(null)

	// Check and watch for overflowing, to manually show the scrollbar
	// This shouldn't be necessary, but safari doesn't show it reliably if on auto
	// https://github.com/bitfocus/companion/issues/4103
	useEffect(() => {
		const el = ref.current
		if (!el) return

		const checkOverflow = () => {
			el.classList.toggle('tab-bar--overflowing', el.scrollWidth > el.clientWidth)
		}

		const ro = new ResizeObserver(checkOverflow)
		ro.observe(el)
		for (const child of el.children) ro.observe(child)

		// Re-observe added tabs and re-check when tabs are added/removed
		const mo = new MutationObserver((mutations) => {
			for (const m of mutations) for (const node of m.addedNodes) if (node instanceof Element) ro.observe(node)
			checkOverflow()
		})
		mo.observe(el, { childList: true })

		checkOverflow()

		return () => {
			ro.disconnect()
			mo.disconnect()
		}
	}, [])

	return <Tabs.List ref={ref} className={classNames('tab-bar scroll-edge-fade', className)} {...props} />
}

// ─── Tab ──────────────────────────────────────────────────────────────────────

export interface TabAreaTabProps extends Omit<Tabs.Tab.Props, 'className'> {
	className?: string
}

function TabAreaTab({ className, ...props }: TabAreaTabProps): React.JSX.Element {
	return <Tabs.Tab className={classNames('tab-bar__tab', className)} {...props} />
}

// ─── Indicator ────────────────────────────────────────────────────────────────

export interface TabAreaIndicatorProps extends Omit<Tabs.Indicator.Props, 'className'> {
	className?: string
}

function TabAreaIndicator({ className, ...props }: TabAreaIndicatorProps): React.JSX.Element {
	return <Tabs.Indicator className={classNames('tab-bar__indicator', className)} {...props} />
}

// ─── Panel ────────────────────────────────────────────────────────────────────

export interface TabAreaPanelProps extends Omit<Tabs.Panel.Props, 'className'> {
	className?: string
}

function TabAreaPanel({ className, ...props }: TabAreaPanelProps): React.JSX.Element {
	return <Tabs.Panel className={classNames('tab-panel', className)} {...props} />
}

// ─── Namespace export ─────────────────────────────────────────────────────────

export const TabArea = {
	Root: TabAreaRoot,
	List: TabAreaList,
	Tab: TabAreaTab,
	Indicator: TabAreaIndicator,
	Panel: TabAreaPanel,
}
