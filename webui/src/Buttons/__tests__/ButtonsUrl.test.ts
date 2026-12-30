import { describe, expect, it } from 'vitest'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import {
	buildButtonsSplat,
	buttonEditorRoute,
	parseButtonsSplat,
	type ButtonsPanel,
	type ButtonsUrlState,
} from '../ButtonsUrl.js'

const button = CreateBankControlId('abc123')

describe('every panel survives the trip through the URL', () => {
	const panels: Array<[string, ButtonsPanel]> = [
		['3', { kind: 'default' }],
		['3/pages', { kind: 'pages' }],
		['3/variables', { kind: 'page-variables' }],
		['3/presets', { kind: 'presets', source: null }],
		['3/presets/connection/conn1', { kind: 'presets', source: { kind: 'connection', connectionId: 'conn1' } }],
		['3/presets/link/peer1', { kind: 'presets', source: { kind: 'installation', peerId: 'peer1' } }],
		['3/edit/abc123', { kind: 'edit', controlId: button, tab: null, stepId: null }],
		['3/edit/abc123/style', { kind: 'edit', controlId: button, tab: 'style', stepId: null }],
		['3/edit/abc123/actions', { kind: 'edit', controlId: button, tab: 'actions', stepId: null }],
		['3/edit/abc123/actions/2', { kind: 'edit', controlId: button, tab: 'actions', stepId: '2' }],
		['3/create/2/1/4', { kind: 'create', location: { pageNumber: 2, row: 1, column: 4 } }],
		['3/create/1/-1/-2', { kind: 'create', location: { pageNumber: 1, row: -1, column: -2 } }],
	]

	it.each(panels)('%s', (splat, panel) => {
		expect(parseButtonsSplat(splat)).toEqual({ pageNumber: 3, panel })
		expect(buildButtonsSplat(3, panel)).toBe(splat)
	})
})

describe('a URL which is old, mistyped or out of date still shows something', () => {
	// Every URL the buttons page has ever written belongs here, so that a bookmark keeps working
	const urls: Array<[string, ButtonsUrlState]> = [
		// Before anything but the page was in the URL
		['2', { pageNumber: 2, panel: { kind: 'default' } }],
		['', { pageNumber: null, panel: { kind: 'default' } }],
		['nonsense', { pageNumber: null, panel: { kind: 'default' } }],
		['0', { pageNumber: null, panel: { kind: 'default' } }],
		['2/', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/somewhere-new', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/edit', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/create/1/2', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/create/0/1/2', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/create/a/b/c', { pageNumber: 2, panel: { kind: 'default' } }],
		['2/presets/somewhere/x', { pageNumber: 2, panel: { kind: 'presets', source: null } }],
		['2/presets/connection', { pageNumber: 2, panel: { kind: 'presets', source: null } }],
		// A step belongs only to the actions tab
		[
			'2/edit/abc123/style/2',
			{ pageNumber: 2, panel: { kind: 'edit', controlId: button, tab: 'style', stepId: null } },
		],
	]

	it.each(urls)('%j', (splat, state) => {
		expect(parseButtonsSplat(splat)).toEqual(state)
	})
})

describe('a link to a button', () => {
	it('opens its editor on its page', () => {
		expect(buttonEditorRoute(button, { pageNumber: 4, row: 0, column: 1 }, 'feedbacks')).toEqual({
			to: '/buttons/$',
			params: { _splat: '4/edit/abc123/feedbacks' },
		})
	})

	it('opens an empty cell for making one, when there is no button there', () => {
		expect(buttonEditorRoute(undefined, { pageNumber: 4, row: 0, column: 1 }, 'feedbacks')).toEqual({
			to: '/buttons/$',
			params: { _splat: '4/create/4/0/1' },
		})
	})
})
