import { CreateBankControlId, type BankControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { assertNever } from '~/Resources/util.js'
import type { PresetsSource } from './Presets/PresetsSource.js'

/** The panel beside the grid, and what it is showing */
/**
 * How a change to the buttons page's URL is kept: `push` for going somewhere (another button, panel or page),
 * which Back returns from, and `replace` for a correction or a detail (the editor's tab), which leaves no history
 */
export type ButtonsHistory = 'push' | 'replace'

export type ButtonsPanel =
	/** Nothing chosen: the grid tab on a narrow screen, the pages list on a wide one */
	| { kind: 'default' }
	| { kind: 'pages' }
	| { kind: 'page-variables' }
	| { kind: 'presets'; source: PresetsSource | null }
	| ButtonEditorPanel

/** The editor, on an existing button or on an empty cell */
export type ButtonEditorPanel =
	| {
			kind: 'edit'
			controlId: BankControlId
			/** The editor's tab, or null for the one last used */
			tab: string | null
			/** The action step, or null for the first one. Only kept on the actions tab */
			stepId: string | null
	  }
	| { kind: 'create'; location: ControlLocation }

/** Everything the buttons page keeps in its URL */
export interface ButtonsUrlState {
	/** The page the grid shows, or null when the URL names none it could use */
	pageNumber: number | null
	panel: ButtonsPanel
}

const INTEGER = /^-?\d+$/
const BANK_PREFIX = CreateBankControlId('')

function parseInteger(segment: string | undefined): number | null {
	return segment !== undefined && INTEGER.test(segment) ? Number(segment) : null
}

/**
 * Read what follows `/buttons/`.
 *
 * This and {@link buildButtonsSplat} are the only places which know the state is a path. Anything it
 * can't use falls back to the nearest thing it can, so an old or mistyped bookmark shows less rather
 * than nothing; the page then writes the URL it actually shows.
 */
export function parseButtonsSplat(splat: string): ButtonsUrlState {
	const [pageSegment, panelSegment, ...rest] = splat.split('/')

	const pageNumber = parseInteger(pageSegment)
	return {
		pageNumber: pageNumber !== null && pageNumber > 0 ? pageNumber : null,
		panel: parsePanel(panelSegment, rest),
	}
}

function parsePanel(panelSegment: string | undefined, rest: string[]): ButtonsPanel {
	switch (panelSegment) {
		case 'pages':
			return { kind: 'pages' }
		case 'variables':
			return { kind: 'page-variables' }
		case 'presets':
			return { kind: 'presets', source: parsePresetsSource(rest) }
		case 'edit': {
			const [id, tab, stepId] = rest
			if (!id) return { kind: 'default' }
			return {
				kind: 'edit',
				controlId: CreateBankControlId(id),
				tab: tab || null,
				stepId: tab === 'actions' && stepId ? stepId : null,
			}
		}
		case 'create': {
			const [pageNumber, row, column] = rest.map(parseInteger)
			if (pageNumber == null || pageNumber <= 0 || row == null || column == null) return { kind: 'default' }
			return { kind: 'create', location: { pageNumber, row, column } }
		}
		default:
			return { kind: 'default' }
	}
}

function parsePresetsSource([kind, id]: string[]): PresetsSource | null {
	if (!id) return null
	switch (kind) {
		case 'connection':
			return { kind: 'connection', connectionId: id }
		case 'link':
			return { kind: 'installation', peerId: id }
		default:
			return null
	}
}

/** Write what follows `/buttons/` for a state, the inverse of {@link parseButtonsSplat} */
export function buildButtonsSplat(pageNumber: number, panel: ButtonsPanel): string {
	// The router encodes the splat itself, leaving its slashes alone
	return [pageNumber, ...panelSegments(panel)].join('/')
}

function panelSegments(panel: ButtonsPanel): Array<string | number> {
	switch (panel.kind) {
		case 'default':
			return []
		case 'pages':
			return ['pages']
		case 'page-variables':
			return ['variables']
		case 'presets':
			return ['presets', ...presetsSourceSegments(panel.source)]
		case 'edit': {
			// Without the `bank:` every button's id starts with
			const id = panel.controlId.slice(BANK_PREFIX.length)
			if (!panel.tab) return ['edit', id]
			if (panel.tab === 'actions' && panel.stepId) return ['edit', id, panel.tab, panel.stepId]
			return ['edit', id, panel.tab]
		}
		case 'create':
			return ['create', panel.location.pageNumber, panel.location.row, panel.location.column]
		default:
			assertNever(panel)
			return []
	}
}

function presetsSourceSegments(source: PresetsSource | null): string[] {
	switch (source?.kind) {
		case undefined:
			return []
		case 'connection':
			return ['connection', source.connectionId]
		case 'installation':
			return ['link', source.peerId]
		default:
			assertNever(source)
			return []
	}
}

/** Where a link to the buttons page goes, for `<Link {...}>` or `navigate()` */
export function buttonsRoute(
	pageNumber: number,
	panel: ButtonsPanel
): { to: '/buttons/$'; params: { _splat: string } } {
	return { to: '/buttons/$', params: { _splat: buildButtonsSplat(pageNumber, panel) } }
}

/** The editor for whatever is at a location: the button there, or the empty cell */
export function editorPanelAt(
	controlId: BankControlId | undefined,
	location: ControlLocation,
	tab: string | null,
	stepId: string | null
): ButtonEditorPanel {
	return controlId ? { kind: 'edit', controlId, tab, stepId } : { kind: 'create', location }
}

/** Open the editor for a location, on the page it is on */
export function buttonEditorRoute(
	controlId: BankControlId | undefined,
	location: ControlLocation,
	tab: string | null
): { to: '/buttons/$'; params: { _splat: string } } {
	return buttonsRoute(location.pageNumber, editorPanelAt(controlId, location, tab, null))
}
