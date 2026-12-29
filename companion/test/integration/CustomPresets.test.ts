import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { CUSTOM_CONNECTION_ID } from '@companion-app/shared/ConnectionId.js'
import { ParseControlId, type CustomPresetControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { CustomPresetUse } from '@companion-app/shared/Model/CustomPresetModel.js'
import { exprExpr, exprVal } from '@companion-app/shared/Model/Options.js'
import type { SomeButtonGraphicsDrawElement } from '@companion-app/shared/Model/StyleLayersModel.js'
import { ControlButtonPresetReference } from '../../lib/Controls/ControlTypes/Button/PresetReference.js'
import { ControlCustomPreset } from '../../lib/Controls/ControlTypes/CustomPreset.js'
import { createTestApp, type TestApp } from './TestApp.js'

// Booting the application takes a few seconds, so the default timeouts are too tight
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

describe('custom presets', () => {
	let app: TestApp
	beforeEach(async () => {
		app = await createTestApp({ configDir: null, extraModulePath: null })
	})
	afterEach(async () => {
		await app.close()
	})

	/** Create a custom preset with the given text, and wait for it to be offered as a preset */
	async function createCustomPreset(text: string): Promise<{ controlId: CustomPresetControlId; presetId: string }> {
		const controlId = await app.trpc().controls.customPresets.create({ name: 'My preset' })
		await setText(controlId, text)

		const parsedId = ParseControlId(controlId)
		if (parsedId?.type !== 'custom-preset') throw new Error('Expected a custom preset')

		await vi.waitFor(() => {
			expect(getPresetText(parsedId.customPresetId)).toBe(text)
		})

		return { controlId, presetId: parsedId.customPresetId }
	}

	async function setText(controlId: CustomPresetControlId, text: string): Promise<void> {
		await app.trpc().controls.styles.updateOption({ controlId, elementId: 'text0', key: 'text', value: exprVal(text) })
	}

	/** The text of the preset offered for a custom preset */
	function getPresetText(presetId: string): unknown {
		const model = app.registry.instance.definitions.convertPresetToControlModel(CUSTOM_CONNECTION_ID, presetId, null)
		const text = model?.style.layers.find((layer) => layer.id === 'text0')
		return text && 'text' in text ? text.text?.value : undefined
	}

	/** The current uses of a custom preset, as the editor sees them */
	async function readUses(controlId: CustomPresetControlId): Promise<CustomPresetUse[]> {
		const iterable = await app.trpc().controls.customPresets.watchUses({ controlId })
		const iterator = iterable[Symbol.asyncIterator]()
		try {
			const { value } = await iterator.next()
			return value as CustomPresetUse[]
		} finally {
			await iterator.return?.()
		}
	}

	/** The type and text of the button placed at a location */
	function getButton(location: ControlLocation): { type: string; text: unknown } | null {
		const controlId = app.registry.page.store.getControlIdAt(location)
		const control = controlId ? app.registry.controls.getControl(controlId) : undefined
		if (!control) return null

		const json = control.toJSON()
		if (!('style' in json)) return { type: json.type, text: undefined }
		const text = json.style.layers.find((layer) => layer.id === 'text0')
		return { type: json.type, text: text && 'text' in text ? text.text?.value : undefined }
	}

	test('a linked custom preset follows changes made to it, and a copy does not', async () => {
		const { controlId, presetId } = await createCustomPreset('First')

		const linkedLocation = { pageNumber: 1, row: 0, column: 0 }
		const copyLocation = { pageNumber: 1, row: 0, column: 1 }
		await app.trpc().controls.importPreset({
			connectionId: CUSTOM_CONNECTION_ID,
			presetId,
			location: linkedLocation,
			variableValues: null,
			mode: 'reference',
		})
		await app.trpc().controls.importPreset({
			connectionId: CUSTOM_CONNECTION_ID,
			presetId,
			location: copyLocation,
			variableValues: null,
			mode: 'copy',
		})

		expect(getButton(linkedLocation)).toEqual({ type: 'preset-reference', text: 'First' })
		expect(getButton(copyLocation)).toEqual({ type: 'button-layered', text: 'First' })

		await setText(controlId, 'Second')

		await vi.waitFor(() => {
			expect(getButton(linkedLocation)).toEqual({ type: 'preset-reference', text: 'Second' })
		})
		expect(getButton(copyLocation)).toEqual({ type: 'button-layered', text: 'First' })
	})

	test('the uses of a custom preset are the buttons linked to it', async () => {
		const { controlId, presetId } = await createCustomPreset('Used')
		expect(await readUses(controlId)).toEqual([])

		const linkedLocation = { pageNumber: 1, row: 0, column: 0 }
		for (const [location, mode] of [
			[linkedLocation, 'reference'],
			[{ pageNumber: 1, row: 0, column: 1 }, 'copy'],
		] as const) {
			await app.trpc().controls.importPreset({
				connectionId: CUSTOM_CONNECTION_ID,
				presetId,
				location,
				variableValues: null,
				mode,
			})
		}

		const linkedId = app.registry.page.store.getControlIdAt(linkedLocation)
		expect(await readUses(controlId)).toEqual([{ controlId: linkedId }])

		// Unlinking it makes it a button of its own
		await app.trpc().controls.convertControl({ location: linkedLocation })
		expect(await readUses(controlId)).toEqual([])
	})

	test('a linked button keeps its step when its custom preset is edited', async () => {
		const { controlId, presetId } = await createCustomPreset('Before')
		await app.trpc().controls.steps.add({ controlId })

		const location = { pageNumber: 1, row: 0, column: 0 }
		await vi.waitFor(() => {
			expect(
				Object.keys(
					app.registry.instance.definitions.convertPresetToControlModel(CUSTOM_CONNECTION_ID, presetId, null)?.steps ??
						{}
				)
			).toHaveLength(2)
		})
		await app.trpc().controls.importPreset({
			connectionId: CUSTOM_CONNECTION_ID,
			presetId,
			location,
			variableValues: null,
			mode: 'reference',
		})
		const linkedId = app.registry.page.store.getControlIdAt(location)
		const stepOf = () => app.registry.controls.getControl(linkedId!)?.toRuntimeJSON()

		// A press and release moves it on to its second step
		app.pressButton(location, true)
		app.pressButton(location, false)
		const pressedStep = stepOf()
		expect(pressedStep).not.toEqual({ current_step_id: '0' })

		await setText(controlId, 'After')
		await vi.waitFor(() => expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'After' }))
		expect(stepOf()).toEqual(pressedStep)
	})

	describe('a persisted local variable of a linked button', () => {
		const location = { pageNumber: 1, row: 0, column: 0 }

		/** A custom preset with a persisted `count` starting at 0, with a button linked to it which has set it to 7 */
		async function placeWithCount(): Promise<{ controlId: CustomPresetControlId; presetId: string; countId: string }> {
			const preset = await createCustomPreset('Count')
			const countId = app.addLocalVariable(preset.controlId, 'count', 'user_value', {
				startup_value: exprVal(0),
				persist_value: exprVal(true),
			})
			await setText(preset.controlId, 'Count ready')
			await vi.waitFor(() => expect(getPresetText(preset.presetId)).toBe('Count ready'))

			await app.trpc().controls.importPreset({
				connectionId: CUSTOM_CONNECTION_ID,
				presetId: preset.presetId,
				location,
				variableValues: null,
				mode: 'reference',
			})
			const entity = getCountEntity()
			getLinkedControl().entities.entitySetVariableValue('local-variables', entity.id, 7)
			expect(countOf()).toBe(7)

			return { ...preset, countId }
		}

		function getLinkedControl() {
			const controlId = app.registry.page.store.getControlIdAt(location)
			const control = controlId ? app.registry.controls.getControl(controlId) : undefined
			if (!(control instanceof ControlButtonPresetReference)) throw new Error('Expected a linked button')
			return control
		}
		function getCountEntity() {
			const entity = getLinkedControl()
				.entities.getLocalVariableEntities()
				.find((e) => e.rawLocalVariableName === 'count')
			if (!entity) throw new Error('Expected a count variable')
			return entity
		}
		const countOf = () => getCountEntity().getUserValue()

		async function setPresetStartupValue(
			{ controlId, countId }: { controlId: CustomPresetControlId; countId: string },
			value: number
		): Promise<void> {
			await app.trpc().controls.entities.setOption({
				controlId,
				entityLocation: 'local-variables',
				entityId: countId,
				key: 'startup_value',
				value: exprVal(value),
			})
		}

		test('keeps its value when the custom preset is edited', async () => {
			const { controlId } = await placeWithCount()

			await setText(controlId, 'Edited')
			await vi.waitFor(() => expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'Edited' }))
			expect(countOf()).toBe(7)
		})

		test('takes a new startup value in the first edit after it is placed', async () => {
			const preset = await placeWithCount()

			await setPresetStartupValue(preset, 3)
			await vi.waitFor(() => expect(countOf()).toBe(3))
		})

		test('takes a new startup value in the first edit after a restart', async () => {
			const preset = await placeWithCount()

			const { configDir } = app
			await app.close()
			app = await createTestApp({ configDir, extraModulePath: null })
			await vi.waitFor(() => expect(getPresetText(preset.presetId)).toBe('Count ready'))
			expect(countOf()).toBe(7)

			await setPresetStartupValue(preset, 3)
			await vi.waitFor(() => expect(countOf()).toBe(3))
		})
	})

	test('custom presets, and the buttons linked to them, survive a restart', async () => {
		const { controlId, presetId } = await createCustomPreset('Saved')

		const location = { pageNumber: 1, row: 0, column: 0 }
		await app.trpc().controls.importPreset({
			connectionId: CUSTOM_CONNECTION_ID,
			presetId,
			location,
			variableValues: null,
			mode: 'reference',
		})

		const { configDir } = app
		await app.close()
		app = await createTestApp({ configDir, extraModulePath: null })

		await vi.waitFor(() => expect(getPresetText(presetId)).toBe('Saved'))
		expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'Saved' })

		// It still follows the custom preset
		await setText(controlId, 'Changed')
		await vi.waitFor(() => expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'Changed' }))
	})

	test('each button linked to a custom preset gives its inputs its own values', async () => {
		const { controlId, presetId } = await createCustomPreset('Camera')
		const cameraInput = { type: 'number', id: 'camera', label: 'Camera', default: 1, min: 1, max: 8 } as const
		await app.trpc().controls.buildingBlockInputs.add({ controlId, field: cameraInput })
		await app.trpc().controls.styles.updateOption({
			controlId,
			elementId: 'text0',
			key: 'text',
			value: exprExpr('`CAM ${$(options:camera)}`'),
		})

		// The custom preset itself is previewed with the default of the input
		const presetParser = app.registry.controls.createVariablesAndExpressionParser(controlId)
		expect(presetParser.executeExpression('$(options:camera)', undefined)).toMatchObject({ ok: true, value: 1 })

		// Placed buttons have a local variable for the input, and a linked one can set it
		await vi.waitFor(() => {
			expect(getPresetText(presetId)).toBe('`CAM ${$(local:camera)}`')
			expect(
				app.registry.instance.definitions.convertPresetToReferenceControlModel(CUSTOM_CONNECTION_ID, presetId, null)
					?.localVariableInputs
			).toEqual({ camera: cameraInput })
		})
		const locations = [
			{ pageNumber: 1, row: 0, column: 0 },
			{ pageNumber: 1, row: 0, column: 1 },
		]
		for (const location of locations) {
			await app.trpc().controls.importPreset({
				connectionId: CUSTOM_CONNECTION_ID,
				presetId,
				location,
				variableValues: null,
				mode: 'reference',
			})
		}
		await app.trpc().controls.setPresetReferenceVariable({ location: locations[1], variableName: 'camera', value: 2 })

		const cameraOf = (location: ControlLocation, name = 'camera') => {
			const control = app.registry.controls.getControl(app.registry.page.store.getControlIdAt(location)!)
			if (!control?.supportsEntities) throw new Error('Expected a button')
			return control.entities
				.getLocalVariableEntities()
				.find((entity) => entity.rawLocalVariableName === name)
				?.getUserValue()
		}
		expect(cameraOf(locations[0])).toBe(1)
		expect(cameraOf(locations[1])).toBe(2)

		// Renaming the input keeps the value each button gave it
		await app.trpc().controls.buildingBlockInputs.update({
			controlId,
			inputId: 'camera',
			field: { ...cameraInput, id: 'cam' },
		})
		await vi.waitFor(() => expect(getPresetText(presetId)).toBe('`CAM ${$(local:cam)}`'))
		await vi.waitFor(() => {
			expect(cameraOf(locations[0], 'cam')).toBe(1)
			expect(cameraOf(locations[1], 'cam')).toBe(2)
		})
	})

	test("a custom preset's step follows a change to an input its step expression uses", async () => {
		const { controlId } = await createCustomPreset('Steps')
		const stepInput = { type: 'number', id: 'step', label: 'Step', default: 1, min: 1, max: 2 } as const
		await app.trpc().controls.buildingBlockInputs.add({ controlId, field: stepInput })
		await app.trpc().controls.steps.add({ controlId })
		await app.trpc().controls.setOptionsField({
			controlId,
			change: { controlType: 'custom-preset', key: 'stepProgression', value: 'expression' },
		})
		await app.trpc().controls.setOptionsField({
			controlId,
			change: { controlType: 'custom-preset', key: 'stepExpression', value: '$(options:step)' },
		})

		const control = app.registry.controls.getControl(controlId)
		if (!(control instanceof ControlCustomPreset)) throw new Error('Expected a custom preset')
		const entities = control.entities
		await vi.waitFor(() => expect(entities.getActiveStepIndex()).toBe(0))

		await app.trpc().controls.buildingBlockInputs.update({
			controlId,
			inputId: 'step',
			field: { ...stepInput, default: 2 },
		})
		await vi.waitFor(() => expect(entities.getActiveStepIndex()).toBe(1))
	})

	test("a custom preset is previewed with the value of an expression input's default, and follows what it uses", async () => {
		// As a placed button works it out, in the local variable the input becomes
		app.createCustomVariable('preview_base', 1)
		const { controlId } = await createCustomPreset('Steps')
		await app.trpc().controls.buildingBlockInputs.add({
			controlId,
			field: { type: 'expression', id: 'step', label: 'Step', default: '$(custom:preview_base) + 1' },
		})
		await app.trpc().controls.steps.add({ controlId })
		await app.trpc().controls.steps.add({ controlId })
		await app.trpc().controls.setOptionsField({
			controlId,
			change: { controlType: 'custom-preset', key: 'stepProgression', value: 'expression' },
		})
		await app.trpc().controls.setOptionsField({
			controlId,
			change: { controlType: 'custom-preset', key: 'stepExpression', value: '$(options:step)' },
		})

		const control = app.registry.controls.getControl(controlId)
		if (!(control instanceof ControlCustomPreset)) throw new Error('Expected a custom preset')
		const entities = control.entities
		await vi.waitFor(() => expect(entities.getActiveStepIndex()).toBe(1))

		app.registry.variables.custom.setValue('preview_base', 2)
		await vi.waitFor(() => expect(entities.getActiveStepIndex()).toBe(2))
	})

	test('a custom preset is drawn in its preview with the defaults of its inputs', async () => {
		app.createCustomVariable('drawn_base', 1)
		const { controlId } = await createCustomPreset('Drawn')
		const inputs = app.trpc().controls.buildingBlockInputs
		await inputs.add({
			controlId,
			field: { type: 'number', id: 'camera', label: 'Camera', default: 4, min: 1, max: 8 },
		})
		await inputs.add({
			controlId,
			field: { type: 'expression', id: 'next', label: 'Next', default: '$(custom:drawn_base) + 1' },
		})
		await setText(controlId, 'CAM $(options:camera) NEXT $(options:next)')

		const control = app.registry.controls.getControl(controlId)
		if (!(control instanceof ControlCustomPreset)) throw new Error('Expected a custom preset')
		const drawnText = async () => {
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
		await vi.waitFor(async () => expect(await drawnText()).toEqual(['CAM 4 NEXT 2']))

		app.registry.variables.custom.setValue('drawn_base', 2)
		await vi.waitFor(async () => expect(await drawnText()).toEqual(['CAM 4 NEXT 3']))
	})

	test('an input and a local variable of a custom preset cannot have the same name', async () => {
		// On a placed button, each input is a local variable with its id, so they would clash
		const { controlId } = await createCustomPreset('Clash')
		const inputs = app.trpc().controls.buildingBlockInputs
		const localVariableId = app.addLocalVariable(controlId, 'camera', 'user_value', { startup_value: exprVal(9) })

		const cameraInput = { type: 'number', id: 'camera', label: 'Camera', default: 1, min: 1, max: 8 } as const
		expect(await inputs.add({ controlId, field: cameraInput })).toBe(false)

		expect(await inputs.add({ controlId, field: { ...cameraInput, id: 'cam' } })).toBe(true)
		expect(await inputs.update({ controlId, inputId: 'cam', field: cameraInput })).toBe(false)

		const setVariableName = async (name: string) =>
			app.trpc().controls.entities.setVariableName({
				controlId,
				entityLocation: 'local-variables',
				entityId: localVariableId,
				name,
			})
		expect(await setVariableName('cam')).toBe(false)
		expect(await setVariableName('other')).toBe(true)

		// Once the name is free, the input can have it
		expect(await inputs.update({ controlId, inputId: 'cam', field: cameraInput })).toBe(true)

		// Static text holds no value, so is never a local variable, and can share a name with one
		const noteInput = { type: 'static-text', id: 'other', label: 'Note', value: 'Just a note' } as const
		expect(await inputs.add({ controlId, field: noteInput })).toBe(true)
		const secondLocalVariableId = app.addLocalVariable(controlId, 'second', 'user_value', {
			startup_value: exprVal(1),
		})
		const nameSecond = async (name: string) =>
			app.trpc().controls.entities.setVariableName({
				controlId,
				entityLocation: 'local-variables',
				entityId: secondLocalVariableId,
				name,
			})
		expect(await nameSecond('other')).toBe(true)
		expect(await nameSecond('camera')).toBe(false)

		// It can't then become an input which holds a value, while keeping that name
		const otherInput = { type: 'number', id: 'other', label: 'Other', default: 1, min: 1, max: 8 } as const
		expect(await inputs.update({ controlId, inputId: 'other', field: otherInput })).toBe(false)
	})

	test('renaming an input follows it in the default of another input', async () => {
		const { controlId } = await createCustomPreset('Defaults')
		const inputs = app.trpc().controls.buildingBlockInputs
		const cameraInput = { type: 'number', id: 'camera', label: 'Camera', default: 1, min: 1, max: 8 } as const
		await inputs.add({ controlId, field: cameraInput })
		await inputs.add({
			controlId,
			field: { type: 'expression', id: 'next', label: 'Next', default: '$(options:camera) + 1' },
		})

		await inputs.update({ controlId, inputId: 'camera', field: { ...cameraInput, id: 'channel' } })

		const control = app.registry.controls.getControl(controlId)
		if (!(control instanceof ControlCustomPreset)) throw new Error('Expected a custom preset')
		expect(control.buildingBlockInputs.fields.find((field) => field.id === 'next')).toMatchObject({
			default: '$(options:channel) + 1',
		})
	})

	test('a linked custom preset keeps how it looks when the custom preset is deleted', async () => {
		const { controlId, presetId } = await createCustomPreset('Kept')

		const location = { pageNumber: 1, row: 0, column: 0 }
		await app.trpc().controls.importPreset({
			connectionId: CUSTOM_CONNECTION_ID,
			presetId,
			location,
			variableValues: null,
			mode: 'reference',
		})

		await app.trpc().controls.customPresets.delete({ controlId })

		await vi.waitFor(() => {
			expect(getPresetText(presetId)).toBeUndefined()
		})
		expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'Kept' })
	})

	test('a button can be saved as a custom preset', async () => {
		const location = { pageNumber: 1, row: 2, column: 2 }
		const buttonId = app.createButton(location)
		await app.trpc().controls.styles.updateOption({
			controlId: buttonId,
			elementId: 'text0',
			key: 'text',
			value: exprVal('From button'),
		})

		const controlId = await app.trpc().controls.customPresets.createFromButton({ location, name: 'Saved', link: false })
		if (!controlId) throw new Error('Expected a custom preset')
		const parsedId = ParseControlId(controlId)
		if (parsedId?.type !== 'custom-preset') throw new Error('Expected a custom preset')

		await vi.waitFor(() => {
			expect(getPresetText(parsedId.customPresetId)).toBe('From button')
		})

		expect(app.registry.controls.getControl(controlId)?.toJSON()).toMatchObject({
			type: 'custom-preset',
			options: { name: 'Saved' },
		})
		expect(getButton(location)).toEqual({ type: 'button-layered', text: 'From button' })
	})

	test('a button can be made a custom preset, and is then linked to it', async () => {
		const location = { pageNumber: 1, row: 2, column: 2 }
		const buttonId = app.createButton(location)
		await app.trpc().controls.styles.updateOption({
			controlId: buttonId,
			elementId: 'text0',
			key: 'text',
			value: exprVal('From button'),
		})

		const controlId = await app.trpc().controls.customPresets.createFromButton({ location, name: 'Made', link: true })
		if (!controlId) throw new Error('Expected a custom preset')

		expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'From button' })
		expect(await readUses(controlId)).toEqual([{ controlId: app.registry.page.store.getControlIdAt(location) }])

		await setText(controlId, 'Edited')

		await vi.waitFor(() => {
			expect(getButton(location)).toEqual({ type: 'preset-reference', text: 'Edited' })
		})
	})
})
