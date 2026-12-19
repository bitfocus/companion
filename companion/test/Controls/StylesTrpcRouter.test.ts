import { initTRPC } from '@trpc/server'
import { describe, expect, it, vi } from 'vitest'
import { exprVal } from '@companion-app/shared/Model/Options.js'
import { ButtonGraphicsElementUsage } from '@companion-app/shared/Model/StyleModel.js'
import { createStylesTrpcRouter } from '../../lib/Controls/StylesTrpcRouter.js'
import type { TrpcContext } from '../../lib/UI/TRPC.js'
import { createMockTrpcContext } from '../Util.js'

const t = initTRPC.context<TrpcContext>().create()

function setup() {
	const elementTree = {
		addElement: vi.fn(() => 'new-element'),
		duplicateElement: vi.fn(() => 'copy'),
		removeElement: vi.fn(() => true),
		moveElement: vi.fn(() => true),
		setElementName: vi.fn(() => true),
		setElementUsage: vi.fn(() => true),
		setElementPropertyPinned: vi.fn(() => true),
		updateOption: vi.fn(() => true),
		updateOptions: vi.fn(() => true),
	}

	const controlsMap = new Map<string, any>([
		['editable', { supportsLayeredStyle: true, elementTree }],
		// A preset, which is drawn from its definition
		['preset', { supportsLayeredStyle: true, elementTree: null }],
		['no-style', { supportsLayeredStyle: false }],
	])

	const caller = t.createCallerFactory(createStylesTrpcRouter(controlsMap))(createMockTrpcContext())
	return { caller, elementTree }
}

describe('StylesTrpcRouter', () => {
	it('passes each edit to the element tree of the control', async () => {
		const { caller, elementTree } = setup()
		const controlId = 'editable'

		expect(await caller.addElement({ controlId, type: 'text', afterElementId: 'a' })).toBe('new-element')
		expect(elementTree.addElement).toHaveBeenCalledWith('text', 'a')

		expect(await caller.duplicateElement({ controlId, elementId: 'a' })).toBe('copy')
		expect(elementTree.duplicateElement).toHaveBeenCalledWith('a')

		expect(await caller.removeElement({ controlId, elementId: 'a' })).toBe(true)
		expect(elementTree.removeElement).toHaveBeenCalledWith('a')

		expect(await caller.moveElement({ controlId, elementId: 'a', parentElementId: 'g', newIndex: 2 })).toBe(true)
		expect(elementTree.moveElement).toHaveBeenCalledWith('a', 'g', 2)

		expect(await caller.setElementName({ controlId, elementId: 'a', name: 'Name' })).toBe(true)
		expect(elementTree.setElementName).toHaveBeenCalledWith('a', 'Name')

		expect(await caller.setElementUsage({ controlId, elementId: 'a', usage: ButtonGraphicsElementUsage.Text })).toBe(
			true
		)
		expect(elementTree.setElementUsage).toHaveBeenCalledWith('a', ButtonGraphicsElementUsage.Text)

		expect(await caller.setElementPropertyPinned({ controlId, elementId: 'a', property: 'x', pinned: true })).toBe(true)
		expect(elementTree.setElementPropertyPinned).toHaveBeenCalledWith('a', 'x', true)

		expect(await caller.updateOption({ controlId, elementId: 'a', key: 'x', value: exprVal(1) })).toBe(true)
		expect(elementTree.updateOption).toHaveBeenCalledWith('a', 'x', exprVal(1))

		expect(await caller.updateOptions({ controlId, elementId: 'a', values: { x: exprVal(1) } })).toBe(true)
		expect(elementTree.updateOptions).toHaveBeenCalledWith('a', { x: exprVal(1) })
	})

	it('gives false for a control which does not exist', async () => {
		const { caller } = setup()

		expect(await caller.addElement({ controlId: 'missing', type: 'text', afterElementId: null })).toBe(false)
		expect(await caller.removeElement({ controlId: 'missing', elementId: 'a' })).toBe(false)
	})

	it('refuses to edit a control without a layered style', async () => {
		const { caller } = setup()

		await expect(caller.removeElement({ controlId: 'no-style', elementId: 'a' })).rejects.toThrow(
			'does not support layer styles'
		)
	})

	it('refuses to edit a control whose elements cannot be edited, such as a preset', async () => {
		const { caller } = setup()

		await expect(caller.addElement({ controlId: 'preset', type: 'text', afterElementId: null })).rejects.toThrow(
			"can't be edited"
		)
		await expect(
			caller.updateOption({ controlId: 'preset', elementId: 'a', key: 'x', value: exprVal(1) })
		).rejects.toThrow("can't be edited")
	})
})
