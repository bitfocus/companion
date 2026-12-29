import type { Locator } from '@playwright/test'
import {
	clickListPageAdd,
	expect,
	gotoApp,
	reloadApp,
	test,
	watchConsoleErrors,
	type Page,
} from '../support/fixtures.js'
import { createCustomVariable, customVariableRow, navigateToCustomVariables } from '../support/variables.js'

/** The kinds of building block, which share their list page */
const KINDS = [
	{ path: '/custom-actions', nounTitle: 'Custom Action', noun: 'custom action' },
	{ path: '/custom-feedbacks', nounTitle: 'Custom Feedback', noun: 'custom feedback' },
	{ path: '/custom-elements', nounTitle: 'Custom Element', noun: 'custom element' },
	{ path: '/custom-presets', nounTitle: 'Custom Preset', noun: 'custom preset' },
] as const

function listRow(page: Page, name: string): Locator {
	return page.locator('.primary-panel .list-row').filter({ has: page.getByText(name, { exact: true }) })
}

for (const kind of KINDS) {
	test(`a ${kind.noun} can be added, renamed, cloned and deleted`, async ({ page }) => {
		const errors = watchConsoleErrors(page)
		const name = `e2e ${kind.noun}`

		await gotoApp(page, kind.path)
		await clickListPageAdd(page, `Add ${kind.nounTitle}`, `Add your first ${kind.noun}`)

		// The new one is opened in the editor
		const editor = page.locator('.secondary-panel')
		await expect(editor.getByText(`Edit ${kind.nounTitle}`)).toBeVisible()
		await editor.getByRole('textbox', { name: 'Name' }).fill(name)
		await editor.getByRole('textbox', { name: 'Description' }).fill('Made by e2e')
		await expect(listRow(page, name)).toContainText('Made by e2e')

		await listRow(page, name).getByTitle(`Clone ${kind.noun}`).click()
		await expect(listRow(page, `${name} (copy)`)).toBeVisible()

		await listRow(page, `${name} (copy)`).getByTitle(`Delete ${kind.noun}`).click()
		const dialog = page.getByRole('dialog')
		await expect(dialog).toContainText(`Are you sure you wish to delete this ${kind.noun}?`)
		await dialog.getByRole('button', { name: 'Delete' }).click()
		await expect(listRow(page, `${name} (copy)`)).toHaveCount(0)

		await reloadApp(page)
		await expect(listRow(page, name)).toContainText('Made by e2e')
		await expect(listRow(page, `${name} (copy)`)).toHaveCount(0)

		expect(errors).toEqual([])
	})
}

test('a custom action can be test run from the list', async ({ page }) => {
	const errors = watchConsoleErrors(page)
	await createCustomVariable(page, 'test_run_out')

	await gotoApp(page, '/custom-actions')
	await clickListPageAdd(page, 'Add Custom Action', 'Add your first custom action')
	const editor = page.locator('.secondary-panel')
	await editor.getByRole('textbox', { name: 'Name' }).fill('e2e test run')

	// The run sets a custom variable, so that it can be seen to have happened
	const addAction = editor.getByPlaceholder('+ Add action')
	await addAction.click()
	await addAction.fill('custom variable set value')
	await page.getByRole('option', { name: 'internal: Custom Variable: Set value' }).click()
	const actionRow = editor.locator('.entity-row', { hasText: 'Custom Variable: Set value' })
	await actionRow.locator('.dropdown-field-trigger').click()
	await page.getByRole('option', { name: /test_run_out/ }).click()
	await actionRow.getByLabel('Value', { exact: true }).fill('ran')

	await listRow(page, 'e2e test run').getByTitle('Test run, with the default inputs').click()

	// Navigate inside the app, as a page load could cut the run short
	await navigateToCustomVariables(page)
	await expect(customVariableRow(page, 'test_run_out')).toContainText('ran')
	await expect(page.getByText('Test Failed')).toHaveCount(0)

	expect(errors).toEqual([])
})

test('a custom element is built with an input, used on a button, and lists that use', async ({ page }) => {
	const errors = watchConsoleErrors(page)

	await gotoApp(page, '/custom-elements')
	await clickListPageAdd(page, 'Add Custom Element', 'Add your first custom element')
	const editor = page.locator('.secondary-panel')
	await editor.getByRole('textbox', { name: 'Name' }).fill('e2e badge')

	// An input, whose id follows its label
	await editor.getByRole('tab', { name: /^Inputs/ }).click()
	await editor.getByPlaceholder('+ Add input').click()
	await page.getByRole('option', { name: 'Text', exact: true }).click()
	await editor.getByLabel('Label', { exact: true }).fill('Caption')
	await expect(editor.getByText('Use as $(options:caption)')).toBeVisible()

	// A text drawing the input
	await editor.getByRole('tab', { name: /^Elements/ }).click()
	await clickAddElement(page, editor, 'Text')
	await editor.getByRole('textbox', { name: 'Button text string' }).fill('$(options:caption)')

	// Offered to a button, under Custom, with the input among its properties
	await gotoApp(page, '/buttons')
	await page.getByTitle('1/0/1', { exact: true }).click()
	await page.getByRole('button', { name: 'Regular button' }).click()
	await page.getByRole('tab', { name: 'Style' }).click()
	await page.getByTitle('Add element').click()
	const menu = page.locator('.popover2-positioner')
	await menu.getByRole('button', { name: 'Custom', exact: true }).click()
	await menu.getByText('e2e badge', { exact: true }).click()
	await expect(page.getByText('Custom: e2e badge')).toBeVisible()
	await page.getByRole('textbox', { name: 'Caption', exact: true }).fill('Hello')

	await gotoApp(page, '/custom-elements')
	await page.getByText('e2e badge', { exact: true }).click()
	await page.locator('.secondary-panel').getByRole('tab', { name: /^Uses/ }).click()
	await expect(page.locator('.secondary-panel').getByText('1/0/1')).toBeVisible()

	expect(errors).toEqual([])
})

/** Add an element of a type from the Add element menu of a style editor */
async function clickAddElement(page: Page, within: Locator, label: string): Promise<void> {
	await within.getByTitle('Add element').click()
	await page.locator('.popover2-positioner').getByText(label, { exact: true }).click()
}

test('the tabs move between the kinds of building block', async ({ page }) => {
	await gotoApp(page, '/custom-actions')
	const tabs = page.locator('.page-tabs')
	await expect(tabs.locator('.page-tab.active')).toHaveText('Custom Actions')

	await tabs.getByRole('link', { name: 'Custom Feedbacks' }).click()
	await expect(page).toHaveURL(/\/custom-feedbacks$/)
	await expect(tabs.locator('.page-tab.active')).toHaveText('Custom Feedbacks')

	await tabs.getByRole('link', { name: 'Custom Elements' }).click()
	await expect(page).toHaveURL(/\/custom-elements$/)
	await expect(tabs.locator('.page-tab.active')).toHaveText('Custom Elements')

	await tabs.getByRole('link', { name: 'Custom Presets' }).click()
	await expect(page).toHaveURL(/\/custom-presets$/)
	await expect(tabs.locator('.page-tab.active')).toHaveText('Custom Presets')
})
