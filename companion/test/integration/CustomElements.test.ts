import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import { ParseControlId, type CustomElementControlId } from '@companion-app/shared/ControlId.js'
import { MAX_CUSTOM_ELEMENT_DEPTH, type CustomElementUse } from '@companion-app/shared/Model/CustomElementModel.js'
import { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import { exprExpr, exprVal } from '@companion-app/shared/Model/Options.js'
import type {
	SomeButtonGraphicsDrawElement,
	SomeButtonGraphicsElement,
} from '@companion-app/shared/Model/StyleLayersModel.js'
import {
	ButtonGraphicsDecorationType,
	ButtonGraphicsElementUsage,
	type ResolvedButtonGraphicsDecoration,
} from '@companion-app/shared/Model/StyleModel.js'
import type { ControlButtonLayered } from '../../lib/Controls/ControlTypes/Button/Layered.js'
import { ControlCustomElement } from '../../lib/Controls/ControlTypes/CustomElement.js'
import { createMockTrpcContext } from '../Util.js'
import { createTestApp, type TestApp } from './TestApp.js'

/** The id of an added element, which is false if the control was not found */
function expectElementId(id: string | false): string {
	if (!id) throw new Error('Failed to add the element')
	return id
}

// Booting the application takes a few seconds, so the default timeouts are too tight
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

describe('custom elements', () => {
	let app: TestApp
	beforeEach(async () => {
		app = await createTestApp({ configDir: null, extraModulePath: null })
	})
	afterEach(async () => {
		await app?.close()
	})

	/** Create a custom element which draws its `label` input as text */
	async function createLabelCustomElement(): Promise<{ controlId: CustomElementControlId; elementId: string }> {
		const controlId = await app.trpc().controls.customElements.create({ name: 'Label' })
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'textinput', id: 'label', label: 'Label', default: 'Default' },
		})
		const textId = expectElementId(
			await app.trpc().controls.styles.addElement({ controlId, type: 'text', afterElementId: null })
		)
		await app.trpc().controls.styles.updateOption({
			controlId,
			elementId: textId,
			key: 'text',
			value: exprExpr('$(options:label)'),
		})

		const parsedId = ParseControlId(controlId)
		if (parsedId?.type !== 'custom-element') throw new Error('Expected a custom element')
		await vi.waitFor(() => {
			expect(
				app.registry.instance.definitions.getCompositeElementDefinition(CUSTOM_CONNECTION_ID, parsedId.customElementId)
			).toBeTruthy()
		})

		return { controlId, elementId: parsedId.customElementId }
	}

	/** Give a button a composite element which uses a custom element */
	async function addUse(controlId: string, customElementId: string): Promise<string> {
		return expectElementId(
			await app.trpc().controls.styles.addElement({
				controlId,
				type: `${CUSTOM_CONNECTION_ID};${customElementId}`,
				afterElementId: null,
			})
		)
	}

	/** The current uses of a custom element, as the editor sees them */
	async function readUses(controlId: CustomElementControlId): Promise<CustomElementUse[]> {
		const iterable = await app.trpc().controls.customElements.watchUses({ controlId })
		const iterator = iterable[Symbol.asyncIterator]()
		try {
			const { value } = await iterator.next()
			return value as CustomElementUse[]
		} finally {
			await iterator.return?.()
		}
	}

	/** Every text drawn by a button */
	async function getDrawnTexts(controlId: string): Promise<string[]> {
		const control = app.registry.controls.getControl(controlId as any) as ControlButtonLayered
		const style = await control.drawing.getDrawStyle()

		const texts: string[] = []
		const visit = (elements: SomeButtonGraphicsDrawElement[]) => {
			for (const element of elements) {
				if (element.type === 'text') texts.push(element.text)
				if (element.type === 'group') visit(element.children)
			}
		}
		visit(style.elements)
		return texts
	}

	test('is offered as a composite element, which a button draws with its own inputs', async () => {
		const { elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		const useId = await addUse(button, elementId)

		// A new use starts with the default of the input
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Default'))

		await app.trpc().controls.styles.updateOption({
			controlId: button,
			elementId: useId,
			key: 'opt:label',
			value: exprVal('Hello'),
		})
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Hello'))
	})

	test('a button redraws when the custom element changes', async () => {
		const { controlId, elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		await addUse(button, elementId)
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Default'))

		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		const textId = customElement.layeredStyleGetElements()[0].id
		await app.trpc().controls.styles.updateOption({
			controlId,
			elementId: textId,
			key: 'text',
			value: exprExpr('`Changed ${$(options:label)}`'),
		})

		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Changed Default'))
	})

	test('deleting it draws its uses as missing, and recreating it does not bring them back', async () => {
		const { controlId, elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		await addUse(button, elementId)
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Default'))

		await app.trpc().controls.customElements.delete({ controlId })

		await vi.waitFor(async () => {
			const texts = await getDrawnTexts(button)
			expect(texts).toContain('Missing\nElement')
			expect(texts).not.toContain('Default')
		})
		await vi.waitFor(() => {
			expect(
				app.registry.instance.definitions.getCompositeElementDefinition(CUSTOM_CONNECTION_ID, elementId)
			).toBeFalsy()
		})

		// A new one has a new id, so the old use stays missing
		await createLabelCustomElement()
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Missing\nElement'))
	})

	test('its editor previews the defaults of its inputs as a button draws them', async () => {
		const { controlId, elementId } = await createLabelCustomElement()
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'expression', id: 'calc', label: 'Calc', default: '2 + 3' },
		})
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'colorpicker', id: 'color', label: 'Color', default: '#cc0000', enableAlpha: false },
		})

		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		const textId = customElement.layeredStyleGetElements()[0].id
		await app.trpc().controls.styles.updateOption({
			controlId,
			elementId: textId,
			key: 'text',
			value: exprExpr('`${$(options:label)} ${$(options:calc)}`'),
		})

		expect(customElement.layeredStyleCustomElementInputValues().values).toEqual({
			'options:label': 'Default',
			'options:calc': 5,
			'options:color': '#cc0000',
		})
		expect(customElement.layeredStyleCustomElementInputValues().clockCycleMs).toBe(0)

		// A default which reads the clock makes the preview follow it
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'expression', id: 'wave', label: 'Wave', default: 'oscillate(1000)' },
		})
		expect(customElement.layeredStyleCustomElementInputValues().clockCycleMs).toBe(1000)

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		await addUse(button, elementId)
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Default 5'))
	})

	test('its editor preview has text drawn for the room it shows, with or without a top bar', async () => {
		// A custom element has no canvas, so the decoration is whatever the preview draws, not that of the buttons
		app.registry.userconfig.setKey('buttons_decoration', ButtonGraphicsDecorationType.Border)

		const text: SomeButtonGraphicsDrawElement = {
			id: 'text',
			usage: ButtonGraphicsElementUsage.Automatic,
			enabled: true,
			opacity: 1,
			contentHash: '',
			type: 'text',
			x: 0,
			y: 0,
			width: 1,
			height: 1,
			rotation: 0,
			text: 'Label',
			fontsize: 20,
			fontsizeAllowShrink: true,
			font: 'companion-sans',
			weight: 'normal',
			styles: [],
			color: 0xffffff,
			outlineColor: 0,
			halign: 'center',
			valign: 'center',
		}
		const canvas = { width: 92, height: 92, paddingX: 10, paddingY: 10 }
		const renderedAt = async (defaultDecoration: ResolvedButtonGraphicsDecoration) =>
			(await app.registry.graphics.renderElementRaster([text], 'text', { ...canvas, defaultDecoration }))?.renderedAt
				.bounds

		// It fills the whole button, or what the top bar leaves of it
		expect(await renderedAt(ButtonGraphicsDecorationType.None)).toEqual({ x: 10, y: 10, width: 72, height: 72 })
		expect(await renderedAt(ButtonGraphicsDecorationType.TopBar)).toEqual({ x: 10, y: 24, width: 72, height: 58 })
	})

	test('renaming a connection renames its variables in the defaults of the inputs, and publishes them', async () => {
		const { controlId, elementId } = await createLabelCustomElement()
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'expression', id: 'level', label: 'Level', default: '$(old:level) * 2' },
		})

		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		customElement.renameVariables('old', 'new')

		expect(customElement.buildingBlockInputs.fields.find((field) => field.id === 'level')).toMatchObject({
			default: '$(new:level) * 2',
		})
		await vi.waitFor(() => {
			const definition = app.registry.instance.definitions.getCompositeElementDefinition(
				CUSTOM_CONNECTION_ID,
				elementId
			)
			expect(definition?.options.find((option) => option.id === 'level')).toMatchObject({
				default: '$(new:level) * 2',
			})
		})
	})

	test('its elements see its inputs, the global variables and those of the button, but not its local variables', async () => {
		const { controlId, elementId } = await createLabelCustomElement()
		app.createCustomVariable('shared', 'Shared')

		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		const textId = customElement.layeredStyleGetElements()[0].id
		await app.trpc().controls.styles.updateOption({
			controlId,
			elementId: textId,
			key: 'text',
			value: exprExpr('`${$(options:label)}|${$(this:page)}|${$(custom:shared)}|${$(local:mine)}`'),
		})

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		const localId = await app.trpc().controls.entities.add({
			controlId: button,
			entityLocation: 'local-variables',
			ownerId: null,
			connectionId: 'internal',
			entityType: EntityModelType.Feedback,
			entityDefinition: 'expression_value',
		})
		if (!localId) throw new Error('Failed to add the local variable')
		await app.trpc().controls.entities.setVariableName({
			controlId: button,
			entityLocation: 'local-variables',
			entityId: localId,
			name: 'mine',
		})
		await app.trpc().controls.entities.setOption({
			controlId: button,
			entityLocation: 'local-variables',
			entityId: localId,
			key: 'expression',
			value: exprVal("'Local'"),
		})

		// The button itself sees its local variable
		const buttonTextId = expectElementId(
			await app.trpc().controls.styles.addElement({ controlId: button, type: 'text', afterElementId: null })
		)
		await app.trpc().controls.styles.updateOption({
			controlId: button,
			elementId: buttonTextId,
			key: 'text',
			value: exprExpr('$(local:mine)'),
		})
		await addUse(button, elementId)

		await vi.waitFor(async () =>
			expect(await getDrawnTexts(button)).toEqual(expect.arrayContaining(['Local', 'Default|1|Shared|$NA']))
		)

		// A change to a global variable redraws it
		app.setCustomVariableValue('shared', 'Changed')
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Default|1|Changed|$NA'))
	})

	test('renaming or removing an input updates the uses', async () => {
		const { controlId, elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		const useId = await addUse(button, elementId)
		await app.trpc().controls.styles.updateOption({
			controlId: button,
			elementId: useId,
			key: 'opt:label',
			value: exprVal('Kept'),
		})
		await app.trpc().controls.styles.setElementPropertyPinned({
			controlId: button,
			elementId: useId,
			property: 'opt:label',
			pinned: true,
		})

		await app.trpc().controls.buildingBlockInputs.update({
			controlId,
			inputId: 'label',
			field: { type: 'textinput', id: 'title', label: 'Title', default: 'Default' },
		})

		// The use keeps its value under the new id, and the custom element's own reference follows it
		const buttonControl = app.registry.controls.getControl(button) as ControlButtonLayered
		const use = buttonControl.drawing.tree.getElementById(useId) as Record<string, unknown>
		expect(use['opt:label']).toBeUndefined()
		expect(use['opt:title']).toEqual(exprVal('Kept'))
		expect(use.pinnedProperties).toEqual(['opt:title'])

		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		expect(customElement.layeredStyleGetElements()[0]).toMatchObject({ text: exprExpr('$(options:title)') })
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Kept'))

		await app.trpc().controls.buildingBlockInputs.remove({ controlId, inputId: 'title' })
		expect(buttonControl.drawing.tree.getElementById(useId)).not.toHaveProperty('opt:title')
		expect(buttonControl.drawing.tree.getElementById(useId)).toMatchObject({ pinnedProperties: [] })
	})

	test("renaming or removing an input updates the feedback overrides of a use's input", async () => {
		app.createCustomVariable('muted', true)
		const { controlId, elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		const useId = await addUse(button, elementId)
		const feedbackId = app.addInternalFeedback(button, 'check_expression', { expression: exprVal('$(custom:muted)') })
		await app.trpc().controls.entities.replaceStyleOverride({
			controlId: button,
			entityLocation: 'feedbacks',
			entityId: feedbackId,
			override: { overrideId: 'muted', elementId: useId, elementProperty: 'opt:label', override: exprVal('Muted') },
		})
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Muted'))

		await app.trpc().controls.buildingBlockInputs.update({
			controlId,
			inputId: 'label',
			field: { type: 'textinput', id: 'title', label: 'Title', default: 'Default' },
		})

		// The override follows the input to its new id, so still applies
		const buttonControl = app.registry.controls.getControl(button) as ControlButtonLayered
		const feedback = buttonControl.entities.getAllEntities().find((entity) => entity.id === feedbackId)
		expect(feedback?.styleOverrides).toEqual([
			{ overrideId: 'muted', elementId: useId, elementProperty: 'opt:title', override: exprVal('Muted') },
		])
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Muted'))

		// And goes with it when it is removed, so that a new input with the same id isn't overridden
		await app.trpc().controls.buildingBlockInputs.remove({ controlId, inputId: 'title' })
		expect(feedback?.styleOverrides).toEqual([])
	})

	test('lists its uses, including in other custom elements', async () => {
		const { controlId, elementId } = await createLabelCustomElement()

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		const buttonUseId = await addUse(button, elementId)

		const outerId = await app.trpc().controls.customElements.create({ name: 'Outer' })
		const outerUseId = await addUse(outerId, elementId)

		expect(await readUses(controlId)).toEqual(
			expect.arrayContaining([
				{ controlId: button, elementId: buttonUseId, disabled: false },
				{ controlId: outerId, elementId: outerUseId, disabled: false },
			])
		)

		await app.trpc().controls.styles.removeElement({ controlId: button, elementId: buttonUseId })
		expect(await readUses(controlId)).toEqual([{ controlId: outerId, elementId: outerUseId, disabled: false }])
	})

	test("a custom element can't use itself, and a loop through others is reported on its uses", async () => {
		const { controlId: innerId, elementId: innerElementId } = await createLabelCustomElement()
		await app.trpc().controls.setOptionsField({
			controlId: innerId,
			change: { controlType: 'custom-element', key: 'name', value: 'Inner' },
		})

		await expect(addUse(innerId, innerElementId)).rejects.toThrow()

		const outerId = await app.trpc().controls.customElements.create({ name: 'Outer' })
		await addUse(outerId, innerElementId)
		const outerParsed = ParseControlId(outerId)
		if (outerParsed?.type !== 'custom-element') throw new Error('Expected a custom element')

		// The uses are analysed once the definitions are published, for the ui to not offer one which would loop
		await vi.waitFor(() =>
			expect(
				app.registry.controls
					.getAllCustomElements()
					.find((c) => c.controlId === outerId)
					?.toClientJSON()
			).toMatchObject({ usedCustomElementIds: [innerElementId] })
		)

		// As for custom actions and feedbacks, a loop through another is only kept out by the ui, and is drawn as ∞
		await addUse(innerId, outerParsed.customElementId)
		await vi.waitFor(() => {
			expect(
				app.registry.instance.definitions.getCompositeElementDefinition(CUSTOM_CONNECTION_ID, innerElementId)?.warning
			).toBe('It uses itself through "Outer". That use is drawn as ∞.')
		})

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		await addUse(button, innerElementId)
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('\u221e'))
	})

	const TOO_DEEP_WARNING = `Its uses of other custom elements are nested more than ${MAX_CUSTOM_ELEMENT_DEPTH} deep. The deepest are drawn as a placeholder.`

	/** The warning on the uses of a custom element, once its definition has been published */
	function getWarning(elementId: string): string | null | undefined {
		return app.registry.instance.definitions.getCompositeElementDefinition(CUSTOM_CONNECTION_ID, elementId)?.warning
	}

	/**
	 * Create a chain of custom elements, each using the one before, starting with one using the label
	 * @returns Each of the chain, from the one using the label to the outermost, with the id of its use of the one before
	 */
	async function createChain(
		labelElementId: string,
		length: number
	): Promise<{ controlId: CustomElementControlId; elementId: string; useId: string }[]> {
		const chain: { controlId: CustomElementControlId; elementId: string; useId: string }[] = []
		let innerElementId = labelElementId
		for (let i = 1; i <= length; i++) {
			const controlId = await app.trpc().controls.customElements.create({ name: `Level ${i}` })
			const useId = await addUse(controlId, innerElementId)
			const parsedId = ParseControlId(controlId)
			if (parsedId?.type !== 'custom-element') throw new Error('Expected a custom element')
			const elementId = parsedId.customElementId
			chain.push({ controlId, elementId, useId })

			// It must be published before the next can use it
			await vi.waitFor(() => {
				expect(
					app.registry.instance.definitions.getCompositeElementDefinition(CUSTOM_CONNECTION_ID, elementId)
				).toBeTruthy()
			})
			innerElementId = elementId
		}
		return chain
	}

	test('a custom element nested too deeply is drawn as a placeholder, and reported on its uses', async () => {
		// One longer than the limit, with the label
		const { elementId: labelElementId } = await createLabelCustomElement()
		const chain = await createChain(labelElementId, MAX_CUSTOM_ELEMENT_DEPTH)
		const outermost = chain[chain.length - 1].elementId

		await vi.waitFor(() => expect(getWarning(outermost)).toBe(TOO_DEEP_WARNING))

		const button = app.createButton({ pageNumber: 1, row: 1, column: 1 })
		await addUse(button, outermost)
		await vi.waitFor(async () => expect(await getDrawnTexts(button)).toContain('Nested\nToo Deep'))
		expect(await getDrawnTexts(button)).not.toContain('Default')
	})

	test('a use which is never drawn is not reported as nested too deeply', async () => {
		const { elementId: labelElementId } = await createLabelCustomElement()
		const chain = await createChain(labelElementId, MAX_CUSTOM_ELEMENT_DEPTH)
		const outermost = chain[chain.length - 1].elementId
		await vi.waitFor(() => expect(getWarning(outermost)).toBe(TOO_DEEP_WARNING))

		await app.trpc().controls.styles.updateOption({
			controlId: chain[0].controlId,
			elementId: chain[0].useId,
			key: 'enabled',
			value: exprVal(false),
		})
		await vi.waitFor(() => expect(getWarning(outermost)).toBeNull())
	})

	test('a loop too long to come back round is reported as nested too deeply, not as drawn as ∞', async () => {
		// A loop of one more than the limit, which reaches the limit before it comes back round
		const { controlId: labelId, elementId: labelElementId } = await createLabelCustomElement()
		const chain = await createChain(labelElementId, MAX_CUSTOM_ELEMENT_DEPTH)
		await addUse(labelId, chain[chain.length - 1].elementId)

		await vi.waitFor(() => expect(getWarning(labelElementId)).toBe(TOO_DEEP_WARNING))
	})

	test('never has a canvas, and has no fixed first element', async () => {
		const { controlId } = await createLabelCustomElement()

		const boxId = expectElementId(
			await app.trpc().controls.styles.addElement({ controlId, type: 'box', afterElementId: null })
		)
		const customElement = app.registry.controls.getControl(controlId) as ControlCustomElement
		const textId = customElement.layeredStyleGetElements()[0].id

		// The box can be moved beneath the text, which a button's canvas would refuse
		expect(
			await app.trpc().controls.styles.moveElement({ controlId, elementId: boxId, parentElementId: null, newIndex: 0 })
		).toBe(true)
		expect(customElement.layeredStyleGetElements().map((element: SomeButtonGraphicsElement) => element.id)).toEqual([
			boxId,
			textId,
		])

		await expect(
			app.trpc().controls.styles.addElement({ controlId, type: 'canvas', afterElementId: null })
		).rejects.toThrow()
	})

	test('is exported and imported', async () => {
		const { controlId, elementId } = await createLabelCustomElement()
		const before = structuredClone((app.registry.controls.getControl(controlId) as ControlCustomElement).toJSON())

		// The format must be explicit - the default is gzipped
		const res = await app.http.get('/int/export/full?format=json').expect(200)
		const exported = JSON.parse(res.text || res.body.toString())
		expect(exported.customElements.items[elementId]).toEqual(before)

		await app.trpc().controls.customElements.delete({ controlId })
		expect(app.registry.controls.getAllCustomElements()).toHaveLength(0)

		// The pending import normally arrives via a multipart upload; it lives on the trpc context
		const ctx = createMockTrpcContext()
		ctx.pendingImport = { object: exported, timeout: null }
		await app.trpc(ctx).importExport.importFull({
			config: {
				buttons: 'unchanged',
				surfaces: { known: 'unchanged', instances: 'unchanged', remote: 'unchanged' },
				triggers: 'unchanged',
				customVariables: 'unchanged',
				expressionVariables: 'unchanged',
				customActions: 'unchanged',
				customFeedbacks: 'unchanged',
				customElements: 'reset-and-import',
				customPresets: 'unchanged',
				connections: 'unchanged',
				userconfig: 'unchanged',
				imageLibrary: 'unchanged',
			},
		})

		await vi.waitFor(() => {
			const imported = app.registry.controls.getControl(controlId)
			expect(imported).toBeInstanceOf(ControlCustomElement)
			expect((imported as ControlCustomElement).toJSON()).toEqual(before)
		})
	})
})
