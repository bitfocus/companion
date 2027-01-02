import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, dialog, type BrowserWindow } from 'electron'

const DEV_SERVER_URL = 'http://localhost:5177'
const DEV_BUILD_DIR = fileURLToPath(new URL('../launcher-ui/build', import.meta.url))

/**
 * Load a page of the launcher-ui package.
 * Packaged builds load it from the resources folder. In development it comes from the launcher-ui vite dev server,
 * falling back to a local `yarn workspace @companion-app/launcher-ui build` when that is not running.
 * @param page - html file name, eg `launcher.html`
 */
export async function loadLauncherUiPage(window: BrowserWindow, page: string): Promise<void> {
	if (app.isPackaged) {
		await loadOrReport(window, pathToFileURL(path.join(process.resourcesPath, 'settings-ui', page)).href, page)
		return
	}

	try {
		await window.loadURL(`${DEV_SERVER_URL}/${page}`)
		return
	} catch (err) {
		// The window was closed while loading, this is not a failure
		if (window.isDestroyed()) return
		console.warn(`launcher-ui dev server not available for ${page}:`, err)
	}

	const builtPage = path.join(DEV_BUILD_DIR, page)
	if (fs.existsSync(builtPage)) {
		await loadOrReport(window, pathToFileURL(builtPage).href, page)
	} else {
		dialog.showErrorBox(
			'Error',
			`Failed to load ${page}. Start the launcher-ui dev server with \`yarn workspace @companion-app/launcher-ui dev\`, or build it once with \`yarn workspace @companion-app/launcher-ui build\`.`
		)
	}
}

async function loadOrReport(window: BrowserWindow, pageUrl: string, page: string): Promise<void> {
	try {
		await window.loadURL(pageUrl)
	} catch (err) {
		// The window was closed while loading, this is not a failure
		if (window.isDestroyed()) return
		console.error(`Failed to load ${page}:`, err)
		dialog.showErrorBox('Error', `Failed to load ${page}.`)
	}
}
