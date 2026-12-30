import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import {
	faBorderAll,
	faClipboardList,
	faClock,
	faCog,
	faCogs,
	faCubes,
	faCubesStacked,
	faDollarSign,
	faFileImport,
	faFloppyDisk,
	faGamepad,
	faGlobe,
	faImages,
	faLink,
	faNetworkWired,
	faPlug,
	faPuzzlePiece,
	faSatelliteDish,
	faServer,
	faShapes,
	faSquareRootVariable,
	faSwatchbook,
	faTh,
	faVideoCamera,
	faWarning,
} from '@fortawesome/free-solid-svg-icons'
import type { FileRouteTypes } from '~/routeTree.gen'

/** Any destination the router knows about — so a nav entry cannot point at a route that isn't there. */
export type NavPath = FileRouteTypes['to']

export interface NavPage {
	/** Stable id, also the `activeTab` value for a section's tab strip. */
	id: string
	label: string
	/** Shorter label for tight places (the sidebar sub-menu), where the section name is already shown. */
	shortLabel?: string
	path: NavPath
	icon: IconDefinition
	/** Extra paths that should also mark this page active (child routes of the same tab). */
	alsoMatches?: readonly string[]
}

export interface NavSection {
	id: string
	label: string
	icon: IconDefinition
	pages: readonly NavPage[]
}

/**
 * The one description of the app's navigation. The sidebar's sub-menus, each section's tab strip and
 * the command palette all read this, so a new page is added in exactly one place.
 */
export const SETTINGS_SECTION: NavSection = {
	id: 'settings',
	label: 'Settings',
	icon: faCog,
	pages: [
		{ id: 'general', label: 'General', path: '/settings/general', icon: faCog },
		{ id: 'buttons', label: 'Buttons', path: '/settings/buttons', icon: faTh },
		{ id: 'surfaces', label: 'Surfaces', path: '/settings/surfaces', icon: faGamepad },
		{ id: 'protocols', label: 'Protocols', path: '/settings/protocols', icon: faNetworkWired },
		{ id: 'backups', label: 'Backups', path: '/settings/backups', icon: faFloppyDisk },
		{ id: 'advanced', label: 'Advanced', path: '/settings/advanced', icon: faWarning },
	],
}

export const VARIABLES_SECTION: NavSection = {
	id: 'variables',
	label: 'Variables',
	icon: faDollarSign,
	pages: [
		{
			id: 'connections',
			label: 'Connection Variables',
			shortLabel: 'Connection',
			path: '/variables',
			icon: faNetworkWired,
		},
		{ id: 'custom', label: 'Custom Variables', shortLabel: 'Custom', path: '/variables/custom', icon: faDollarSign },
		{
			id: 'expression',
			label: 'Expression Variables',
			shortLabel: 'Expressions',
			path: '/variables/expression',
			icon: faSquareRootVariable,
		},
	],
}

export const BUILDING_BLOCKS_SECTION: NavSection = {
	id: 'building-blocks',
	label: 'Building Blocks',
	icon: faCubes,
	pages: [
		{ id: 'actions', label: 'Custom Actions', shortLabel: 'Actions', path: '/custom-actions', icon: faCubes },
		{
			id: 'feedbacks',
			label: 'Custom Feedbacks',
			shortLabel: 'Feedbacks',
			path: '/custom-feedbacks',
			icon: faCubesStacked,
		},
		{
			id: 'elements',
			label: 'Custom Elements',
			shortLabel: 'Elements',
			path: '/custom-elements',
			icon: faShapes,
		},
		{
			id: 'presets',
			label: 'Custom Presets',
			shortLabel: 'Presets',
			path: '/custom-presets',
			icon: faSwatchbook,
		},
	],
}

export const SURFACES_SECTION: NavSection = {
	id: 'surfaces',
	label: 'Surfaces',
	icon: faGamepad,
	pages: [
		{ id: 'configured', label: 'Surfaces & Groups', path: '/surfaces', icon: faGamepad },
		{ id: 'integrations', label: 'Integrations', path: '/surfaces/integrations', icon: faCogs },
		{
			id: 'remote',
			label: 'Remote & Discover',
			path: '/surfaces/remote',
			icon: faGlobe,
			alsoMatches: ['/surfaces/discover'],
		},
		{ id: 'satellites', label: 'Satellites', path: '/surfaces/satellites', icon: faSatelliteDish },
	],
}

export const LINK_SECTION: NavSection = {
	id: 'link',
	label: 'Link',
	icon: faLink,
	pages: [
		{ id: 'installations', label: 'Installations', path: '/link', icon: faServer },
		{ id: 'transports', label: 'Transports', path: '/link/transports', icon: faNetworkWired },
	],
}

/** Top-level destinations that are not part of a section. */
export const TOP_LEVEL_PAGES: readonly NavPage[] = [
	{ id: 'buttons', label: 'Buttons', path: '/buttons', icon: faBorderAll },
	{ id: 'triggers', label: 'Triggers', path: '/triggers', icon: faClock },
	{ id: 'action-recorder', label: 'Action Recorder', path: '/action-recorder', icon: faVideoCamera },
	{ id: 'connections', label: 'Connections', path: '/connections', icon: faPlug },
	{ id: 'modules', label: 'Modules', path: '/modules', icon: faPuzzlePiece },
	{ id: 'image-library', label: 'Image Library', path: '/image-library', icon: faImages },
	{ id: 'log', label: 'System Log', path: '/log', icon: faClipboardList },
	{ id: 'import-export', label: 'Import / Export', path: '/import-export', icon: faFileImport },
]

export const NAV_SECTIONS: readonly NavSection[] = [
	VARIABLES_SECTION,
	BUILDING_BLOCKS_SECTION,
	SURFACES_SECTION,
	LINK_SECTION,
	SETTINGS_SECTION,
]

/** Every page reachable from the nav, flattened — what the command palette searches. */
export const ALL_NAV_PAGES: readonly NavPage[] = [
	...TOP_LEVEL_PAGES,
	...NAV_SECTIONS.flatMap((section) =>
		section.pages.map((page) => ({ ...page, label: `${section.label}: ${page.label}` }))
	),
]

/**
 * Which page of a section the current location is on, including on that page's child routes, or `null` when the
 * location is outside the section.
 */
export function matchedPageIdForPath(section: NavSection, pathname: string): string | null {
	let best: NavPage | undefined
	let bestLength = -1
	for (const page of section.pages) {
		const paths = [page.path, ...(page.alsoMatches ?? [])]
		for (const path of paths) {
			if (pathname === path || pathname.startsWith(`${path}/`)) {
				// Longest match wins, so `/surfaces/remote` beats the section root `/surfaces`
				if (path.length > bestLength) {
					best = page
					bestLength = path.length
				}
			}
		}
	}
	return best?.id ?? null
}

/** Which page of a section's tab strip to show as selected: the matched page, or the section's first page */
export function activePageIdForPath(section: NavSection, pathname: string): string {
	return matchedPageIdForPath(section, pathname) ?? section.pages[0].id
}

/** Where a location sits in the nav: its section (for a page inside one) and page */
export interface NavLocation {
	section: NavSection | null
	page: NavPage
}

/** Find the nav page a location is on, including that page's child routes, or `null` for one outside the nav */
export function navLocationForPath(pathname: string): NavLocation | null {
	for (const section of NAV_SECTIONS) {
		const pageId = matchedPageIdForPath(section, pathname)
		const page = pageId === null ? undefined : section.pages.find((p) => p.id === pageId)
		if (page) return { section, page }
	}

	let best: NavPage | null = null
	for (const page of TOP_LEVEL_PAGES) {
		if (pathname === page.path || pathname.startsWith(`${page.path}/`)) {
			if (!best || page.path.length > best.path.length) best = page
		}
	}
	return best ? { section: null, page: best } : null
}
