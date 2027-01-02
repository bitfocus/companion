import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import type { SomeButtonGraphicsElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import type { ElementInsertPosition } from '../../lib/Controls/ControlTypes/Button/ElementTreeEditor.js'
import { CreateElementOfType } from '../../lib/Controls/ControlTypes/Button/LayerDefaults.js'
import { LayeredButtonStyleEditor } from '../../lib/Controls/ControlTypes/Button/LayeredButtonStyleEditor.js'
import type { UserErrorKind } from '../../lib/Resources/UserError.js'
import { VariableDependencyRegistry } from '../../lib/Variables/DependencyRegistry.js'

// The element conversion is heavy and irrelevant to the editing operations under test
vi.mock('../../lib/Graphics/ConvertGraphicsElements.js', () => ({
	ConvertSomeButtonGraphicsElementForDrawing: vi.fn(),
}))

const CONTROL_ID = CreateBankControlId('1-0-0')

function canvasElement(): SomeButtonGraphicsElement {
	return {
		id: 'canvas',
		name: 'Canvas',
		type: 'canvas',
		usage: 'automatic',
		decoration: { isExpression: false, value: 'default' },
		showStatusIcons: { isExpression: false, value: 'default' },
	} as unknown as SomeButtonGraphicsElement
}

describe('LayeredButtonStyleEditor pinned properties', () => {
	let editor: LayeredButtonStyleEditor
	let commitChange: ReturnType<typeof vi.fn>

	function elementById(id: string): any {
		return editor.drawElements.find((element) => element.id === id)
	}

	let getCompositeElementDefinition: ReturnType<typeof vi.fn>

	beforeEach(() => {
		const events = new EventEmitter()
		getCompositeElementDefinition = vi.fn(() => undefined)
		const deps: any = {
			events,
			variableDependencies: new VariableDependencyRegistry(),
			pageStore: { getLocationOfControlId: vi.fn(() => undefined) },
			variableValues: { createVariablesAndExpressionParser: vi.fn(() => ({})) },
			getPageVariableEntities: vi.fn(() => ({})),
			instance: { definitions: { getCompositeElementDefinition } },
			graphics: { renderPixelBuffers: vi.fn(), getCachedRender: vi.fn(() => undefined) },
		}

		commitChange = vi.fn()
		const host: any = {
			getButtonStateProps: () => ({}),
			entities: null,
			commitChange,
			emitElementChanged: vi.fn(),
		}

		editor = new LayeredButtonStyleEditor(deps, CONTROL_ID, host)

		const text = { ...CreateElementOfType('text'), id: 'text0' }
		const box = { ...CreateElementOfType('box'), id: 'box0' }
		const group = {
			...CreateElementOfType('group'),
			id: 'group0',
			children: [{ ...CreateElementOfType('text'), id: 'inner' }],
		}
		editor.loadElements([canvasElement(), box, group, text] as SomeButtonGraphicsElement[])
	})

	it('gives a newly created element the defaults for its type', () => {
		expect(elementById('text0').pinnedProperties).toEqual([
			'text',
			'fontsize',
			'fontsizeAllowShrink',
			'color',
			'halign',
			'valign',
		])
		expect(elementById('box0').pinnedProperties).toEqual(['color'])
	})

	it('adds a plain element with the defaults for its type', () => {
		const id = editor.tree.addElement('circle', null)
		expect(elementById(id).type).toBe('circle')
		expect(elementById(id).pinnedProperties).toEqual(['color'])
	})

	it('adds a composite element with the composite defaults and its option fields', () => {
		getCompositeElementDefinition.mockReturnValue({
			name: 'My Composite',
			options: [{ id: 'speed', default: 5 }, { id: 'label' }],
		})

		const id = editor.tree.addElement('conn1;widget', null)

		expect(getCompositeElementDefinition).toHaveBeenCalledWith('conn1', 'widget')
		const element = elementById(id)
		expect(element.type).toBe('composite')
		expect(element.connectionId).toBe('conn1')
		expect(element.elementId).toBe('widget')
		expect(element.pinnedProperties).toEqual([]) // composites have no sensible default to pin
		expect(element.rotation).toEqual({ value: 0, isExpression: false })
		expect(element['opt:speed']).toEqual({ value: 5, isExpression: false })
		expect(element['opt:label']).toEqual({ value: undefined, isExpression: false })
	})

	it('throws when a composite definition is missing', () => {
		expect(() => editor.tree.addElement('conn1;gone', null)).toThrow('Composite element not found')
	})

	describe('placing elements', () => {
		function ids(elements: readonly SomeButtonGraphicsElement[] = editor.drawElements): unknown[] {
			return elements.map((element) =>
				element.type === 'group' ? { [element.id]: ids(element.children) } : element.id
			)
		}

		it('adds an element in a group, before or after a sibling, or at the top', () => {
			const top = editor.tree.insertElement({ type: 'box' }, null, null)
			const first = editor.tree.insertElement({ type: 'text' }, 'group0', { beforeId: 'inner' })
			const second = editor.tree.insertElement({ type: 'text' }, 'group0', { afterId: first })

			expect(ids()).toEqual(['canvas', 'box0', { group0: [first, second, 'inner'] }, 'text0', top])
			expect(commitChange).toHaveBeenCalledWith(true)
		})

		it('adds a composite element', () => {
			getCompositeElementDefinition.mockReturnValue({ name: 'My Composite', options: [] })

			const id = editor.tree.insertElement({ type: 'composite', connectionId: 'conn1', elementId: 'widget' }, null, {
				afterId: 'canvas',
			})

			expect(ids()[1]).toBe(id)
			expect(elementById(id)).toMatchObject({ type: 'composite', connectionId: 'conn1', elementId: 'widget' })
		})

		it('refuses a place which is not in the tree, changing nothing', () => {
			const before = ids()
			const cases: [string | null, ElementInsertPosition, UserErrorKind, string][] = [
				['nope', null, 'not_found', 'Element "nope" not found'],
				['text0', null, 'bad_request', 'Element "text0" is not a group'],
				['group0', { afterId: 'text0' }, 'not_found', 'Element "text0" is not in this group'],
				[null, { beforeId: 'canvas' }, 'bad_request', 'Nothing can be placed below the canvas'],
			]
			for (const [parentId, position, kind, message] of cases) {
				expect(() => editor.tree.insertElement({ type: 'box' }, parentId, position)).toThrow(
					expect.objectContaining({ kind, message })
				)
			}
			expect(() =>
				editor.tree.insertElement({ type: 'composite', connectionId: 'conn1', elementId: 'gone' }, null, null)
			).toThrow(expect.objectContaining({ kind: 'unprocessable' }))
			expect(ids()).toEqual(before)
			expect(commitChange).not.toHaveBeenCalled()
		})

		it('moves an element into a group, and back out of it', () => {
			editor.tree.moveElementTo('text0', 'group0', { beforeId: 'inner' })
			expect(ids()).toEqual(['canvas', 'box0', { group0: ['text0', 'inner'] }])

			editor.tree.moveElementTo('inner', null, { afterId: 'canvas' })
			expect(ids()).toEqual(['canvas', 'inner', 'box0', { group0: ['text0'] }])

			editor.tree.moveElementTo('inner', null, null)
			expect(ids()).toEqual(['canvas', 'box0', { group0: ['text0'] }, 'inner'])
		})

		it('moves an element past its next sibling', () => {
			editor.tree.moveElementTo('box0', null, { afterId: 'group0' })
			expect(ids()).toEqual(['canvas', { group0: ['inner'] }, 'box0', 'text0'])
		})

		it('refuses a move which would break the tree, changing nothing', () => {
			const before = ids()
			const cases: [string, string | null, ElementInsertPosition, string][] = [
				['nope', null, null, 'Element "nope" not found'],
				['canvas', null, null, 'The canvas can not be moved'],
				['group0', 'group0', null, 'An element can not be moved into itself'],
				['box0', null, { afterId: 'box0' }, 'An element can not be placed next to itself'],
				['box0', null, { beforeId: 'canvas' }, 'Nothing can be placed below the canvas'],
				['box0', 'group0', { afterId: 'text0' }, 'Element "text0" is not in this group'],
			]
			for (const [id, parentId, position, message] of cases) {
				expect(() => editor.tree.moveElementTo(id, parentId, position)).toThrow(message)
			}
			expect(ids()).toEqual(before)
			expect(commitChange).not.toHaveBeenCalled()
		})

		it('refuses to move a group into a group inside it', () => {
			editor.tree.insertElement({ type: 'group' }, 'group0', null)
			const innerGroup = (elementById('group0').children as SomeButtonGraphicsElement[])[1].id

			expect(() => editor.tree.moveElementTo('group0', innerGroup, null)).toThrow(
				'An element can not be moved into itself'
			)
		})
	})

	it('pins a property that was not pinned', () => {
		expect(editor.tree.setElementPropertyPinned('text0', 'weight', true)).toBe(true)
		expect(elementById('text0').pinnedProperties).toContain('weight')
		expect(commitChange).toHaveBeenCalledWith(false) // pins are editor-only, so nothing to redraw
	})

	it('unpins a pinned property', () => {
		expect(editor.tree.setElementPropertyPinned('text0', 'color', false)).toBe(true)
		expect(elementById('text0').pinnedProperties).not.toContain('color')
	})

	it('reports no change when the property is already in the requested state', () => {
		expect(editor.tree.setElementPropertyPinned('text0', 'color', true)).toBe(false)
		expect(editor.tree.setElementPropertyPinned('text0', 'weight', false)).toBe(false)
		expect(commitChange).not.toHaveBeenCalled()
	})

	it('pins a property of an element nested in a group', () => {
		expect(editor.tree.setElementPropertyPinned('inner', 'weight', true)).toBe(true)
		expect(elementById('group0').children[0].pinnedProperties).toContain('weight')
	})

	it('refuses to pin canvas properties, which are button-level', () => {
		expect(editor.tree.setElementPropertyPinned('canvas', 'decoration', true)).toBe(false)
		expect(elementById('canvas').pinnedProperties).toBeUndefined()
	})

	it('ignores an unknown element', () => {
		expect(editor.tree.setElementPropertyPinned('nope', 'color', true)).toBe(false)
	})

	it('will not let the generic option setters overwrite the pins', () => {
		expect(editor.tree.updateOption('text0', 'pinnedProperties', { isExpression: false, value: [] })).toBe(false)
		expect(elementById('text0').pinnedProperties).toContain('text')
	})
})
