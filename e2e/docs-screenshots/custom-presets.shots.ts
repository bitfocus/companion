import type { Page } from '@playwright/test'
import { expect, gotoApp, test } from '../support/fixtures.js'
import { clickWithCursor, gridClip, shoot, shootPanel, unionClip, withViewport } from './shoot.js'

// docs/user-guide/3_config/program/building-blocks/custom-presets.md
test.use({ scenario: 'companion/test/docs-scenarios/BuildingBlocks.ts' })
// Wide, so that the edit panels don't wrap their content too much, and short, as the preview of a button grows with the
// height of its editor. It sizes itself when the editor opens, so the window is this size from the start
test.use({ viewport: { width: 1920, height: 1100 } })

const IMAGES = '3_config/program/building-blocks/images/custom-presets'

const panel = (page: Page) => page.locator('.secondary-panel')

/** Capture the edit panel of the custom preset, at a size which shows its preview and properties side by side */
async function shootEditPanel(page: Page, name: string): Promise<void> {
	await withViewport(page, { width: 1800, height: 1100 }, async () => {
		await shootPanel(panel(page), name, false)
	})
}

test.describe.configure({ mode: 'serial' })

test('custom presets', async ({ page }) => {
	await gotoApp(page, '/custom-presets')
	// The collection starts collapsed
	await page.locator('.primary-panel').getByText('Studio', { exact: true }).click()
	await page.getByText('Record', { exact: true }).click()

	// The style of the button, as for any other button
	await panel(page).getByRole('tab', { name: 'Style', exact: true }).click()
	// With the text selected, to show its properties
	await page.locator('.button-layer-elementlist').getByTitle('Text', { exact: true }).first().click()
	await expect(page.getByText('Element Name')).toBeVisible()
	await shoot(page, panel(page), `${IMAGES}/editor-style`)

	await panel(page).getByRole('tab', { name: 'Uses', exact: true }).click()
	await expect(panel(page).getByText('1/3/0')).toBeVisible()
	await shootEditPanel(page, `${IMAGES}/uses`)
})

test('the inputs of a custom preset', async ({ page }) => {
	await gotoApp(page, '/custom-presets')
	await page.locator('.primary-panel').getByText('Studio', { exact: true }).click()
	await page.getByText('Camera', { exact: true }).click()
	await panel(page)
		.getByRole('tab', { name: /^Inputs/ })
		.click()
	await expect(panel(page).getByText('Use as $(inputs:camera)')).toBeVisible()
	await shootEditPanel(page, `${IMAGES}/inputs`)
})

test('placing a custom preset', async ({ page }) => {
	await gotoApp(page, '/buttons')
	await page.getByRole('tab', { name: 'Presets' }).click()
	await expect(panel(page).getByText('Custom', { exact: true })).toBeVisible()
	await shootPanel(panel(page), `${IMAGES}/presets-list`, false)

	await panel(page).getByText('Custom', { exact: true }).click()
	await panel(page).getByRole('button', { name: 'Studio', exact: true }).click()
	await expect(panel(page).getByTitle('Talkback', { exact: true })).toBeVisible()
	await shootPanel(panel(page), `${IMAGES}/presets-custom`, false)
})

test('buttons placed from a custom preset', async ({ page }) => {
	// Zoomed in, as the example is only a few buttons, and wide enough for them to fit at that size
	await page.addInitScript(() => window.localStorage.setItem('grid-zoom-scale:grid', '200'))
	await withViewport(page, { width: 2200, height: 1000 }, async () => {
		await gotoApp(page, '/buttons')
		await shoot(page, await gridClip(page, '1/3/0', '1/3/2'), `${IMAGES}/buttons`)
	})
})

test('a linked custom preset', async ({ page }) => {
	await gotoApp(page, '/buttons')
	await page.getByTitle('1/3/0', { exact: true }).click()
	await expect(panel(page).getByText('Custom preset:')).toBeVisible()
	await shootPanel(panel(page), `${IMAGES}/linked-button`, false)
})

test('the inputs of a linked custom preset', async ({ page }) => {
	await gotoApp(page, '/buttons')
	await page.getByTitle('1/3/3', { exact: true }).click()
	await expect(panel(page).getByText('Preset variables')).toBeVisible()
	await shootPanel(panel(page), `${IMAGES}/linked-inputs`, false)
})

test('saving a button as a custom preset', async ({ page }) => {
	await gotoApp(page, '/buttons')
	await page.getByTitle('1/0/0', { exact: true }).click()
	await expect(
		panel(page).getByRole('button', { name: 'Make this button a custom preset, and link the button to it' })
	).toBeVisible()
	// With its menu open, to show the other way too
	await clickWithCursor(panel(page).getByRole('button', { name: 'More ways to make a custom preset' }), 'left')
	const menu = page.getByRole('menu').or(page.getByRole('dialog')).first()
	await expect(menu.getByText('Save a copy as preset')).toBeVisible()
	await expect(menu).toHaveCSS('opacity', '1')
	await shoot(
		page,
		await unionClip(page, [panel(page).locator('.edit-button-summary'), menu]),
		`${IMAGES}/save-as-preset`
	)
})
