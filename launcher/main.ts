import type { Stats } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getCurrentScope, init } from '@sentry/electron/main'
import chokidar from 'chokidar'
import debounceFn from 'debounce-fn'
import electron, { app, BrowserWindow, dialog, ipcMain } from 'electron'
import Store from 'electron-store'
import fileStreamRotator from 'file-stream-rotator'
import fs from 'fs-extra'
import { nanoid } from 'nanoid'
import { parse as parsePlist } from 'plist'
import semver from 'semver'
import stripAnsi from 'strip-ansi'
import systeminformation from 'systeminformation'
import { RespawnMonitor } from 'thread-tools'
import {
	LAUNCHER_STATUS_LABELS,
	type LauncherAppInfo,
	type LauncherVersionWarning,
} from '@companion-app/shared/Model/LauncherAppInfo.js'
import { ConfigReleaseDirs } from '@companion-app/shared/Paths.js'
import { loadLauncherUiPage } from './launcher-ui.ts'
import { getSettingsWindow, showSettings } from './settings.ts'

// Show a warning in the launcher window
let version_warning: LauncherVersionWarning | null = null

// Electron works on older versions of macos than nodejs, we should give a proper warning if we know companion will get stuck in a crash loop
if (process.platform === 'darwin') {
	try {
		const minimumVersion = '13.5'
		const supportedVersions = new semver.Range(`>=${minimumVersion}`)

		const versionInfo: any = parsePlist(fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8'))
		const productVersion = semver.coerce(versionInfo.ProductVersion)

		if (productVersion && !supportedVersions.test(productVersion)) {
			electron.dialog.showErrorBox(
				'Unsupported macOS',
				`Companion is not supported on macOS ${productVersion}, you must be running at least ${minimumVersion}`
			)
			app.quit()
		}

		const futureMinimumVersion = '13.5'
		const futureSupportedVersions = new semver.Range(`>=${futureMinimumVersion}`)

		if (productVersion && !futureSupportedVersions.test(productVersion)) {
			version_warning = { platform: 'macos', minimumVersion: futureMinimumVersion }
		}
	} catch (_e) {
		// We can't figure out if its compatible, so assume it is
	}
}

// Ensure there isn't another instance of companion running already
const lock = app.requestSingleInstanceLock()
if (!lock) {
	electron.dialog.showErrorBox(
		'Multiple instances',
		'Another instance is already running. Please close the other instance first.'
	)
	app.quit()
} else {
	let configDir = path.join(app.getPath('appData'), '/companion/')
	if (process.env.COMPANION_CONFIG_BASEDIR !== undefined) {
		configDir = process.env.COMPANION_CONFIG_BASEDIR
	}

	// Remove the old log file
	try {
		const oldLogFile = path.join(configDir, 'companion.log')
		if (fs.existsSync(oldLogFile)) {
			fs.removeSync(oldLogFile)
		}
	} catch (_e) {
		// Ignore
	}

	// Setup a simple logging method
	const logsDir = path.join(configDir, 'logs')
	const logStream = fileStreamRotator.getStream({
		filename: path.join(logsDir, 'companion-%DATE%'),
		extension: '.log',
		frequency: 'daily',
		date_format: 'YYYY-MM-DD',
		size: '100m',
		max_logs: '7d',
		audit_file: path.join(logsDir, 'audit.json'),
		end_stream: true,
	})
	logStream.on('error', (e) => {
		console.log('Error writing log:', e)
	})

	/**
	 * @param line - the main log string.
	 *
	 * Side-effect: logs `${new Date().toISOString()} ${prefix}: ${line}` to logStream and console
	 */
	function customLog(line: string, prefix?: string): void {
		line = stripAnsi(line.trim())
		if (prefix) line = `${new Date().toISOString()} ${prefix}: ${line}`

		logStream.write(line + '\n')
		console.log(line)
	}

	// Use stored value
	let machineId = nanoid()
	const machineIdPath = path.join(configDir, 'machid')
	if (fs.pathExistsSync(machineIdPath)) {
		try {
			machineId = fs.readFileSync(machineIdPath).toString().trim() || machineId
		} catch (e) {
			console.warn(`Error reading machid file: ${e}`)
		}
	} else {
		try {
			fs.writeFileSync(machineIdPath, machineId)
		} catch (e) {
			console.warn(`Error writing machid file: ${e}`)
		}
	}

	const configDefaults = {
		http_port: 8000,
		bind_ip: '127.0.0.1',
		start_minimised: false,

		enable_developer: false,
		dev_modules_path: '',
		log_level: 'info',

		enable_syslog: false,
		syslog_host: '127.0.0.1',
		syslog_port: 514,
		syslog_use_tcp: false,
		syslog_local_hostname: '',

		// Dangerous features - disabled by default, see the docs before enabling
		enable_shell_command_support: false,
		enable_restricted_modules: false,
		trusted_proxies: '',
	}

	try {
		const oldConfigPath = path.join(configDir, 'config')
		if (fs.pathExistsSync(oldConfigPath)) {
			// Pre 3.0 config file exists, lets import the values
			const contentsBuf = fs.readFileSync(oldConfigPath)
			if (contentsBuf) {
				Object.assign(configDefaults, JSON.parse(contentsBuf.toString()))
			}
			fs.unlinkSync(oldConfigPath)
		}
	} catch (_e) {
		// Ignore the failure, its not worth trying to handle
	}

	const thisDbFolderName = ConfigReleaseDirs[ConfigReleaseDirs.length - 1]
	const thisDbPath = path.join(configDir, thisDbFolderName, 'db.sqlite')

	const uiConfig = new Store({
		cwd: configDir,
		clearInvalidConfig: true,
		defaults: configDefaults,
	})

	let sentryDsn: string | undefined
	try {
		sentryDsn = fs
			.readFileSync(new URL('../SENTRY', import.meta.url))
			.toString()
			.trim()
	} catch (_e) {
		console.log('Sentry DSN not located')
	}

	let companionRootPath = process.resourcesPath
	if (!app.isPackaged) {
		// Run the backend from its TypeScript source, like `yarn dev`
		companionRootPath = fileURLToPath(new URL('../companion', import.meta.url))
	}

	let appInfo: LauncherAppInfo = {
		// The version number of the build was set to match the BUILD file
		appVersion: app.getVersion(),

		appStatus: 'starting',
		appMessage: null,
		appLaunch: null,
	}

	if (app.isPackaged && sentryDsn && sentryDsn.substring(0, 8) == 'https://') {
		console.log('Configuring sentry error reporting')
		init({
			dsn: sentryDsn,
			release: `companion@${appInfo.appVersion}`,
			// Keep the v7 privacy defaults: no auto user info, cookies or http bodies
			dataCollection: {
				userInfo: false,
				cookies: false,
				httpBodies: [],
			},
			beforeSend(event) {
				// if (event.exception) {
				// 	showReportDialog()
				// }
				return event
			},
		})

		try {
			const scope = getCurrentScope()
			scope.setUser({ id: machineId })
			scope.setExtra('build', appInfo.appVersion)
		} catch (e) {
			console.log('Error setting up sentry info: ', e)
		}
	} else {
		console.log('Sentry error reporting is disabled')
	}

	function sendAppInfo() {
		const loginSettings = app.getLoginItemSettings()
		const configData = {
			...uiConfig.store,
			run_at_login: loginSettings.openAtLogin,
		}

		// Send to main launcher window
		if (window) {
			window.webContents.send('info', configData, appInfo, process.platform, version_warning)
		}

		// Send to settings window
		const settingsWindow = getSettingsWindow()
		if (settingsWindow) {
			settingsWindow.webContents.send('info', configData, appInfo, process.platform, os.hostname())
		}

		updateTrayMenu()
	}

	let child: RespawnMonitor | undefined

	function rebindHttp() {
		const ip = uiConfig.get('bind_ip')
		const port = uiConfig.get('http_port')

		if (child && child.child) {
			child.child.send({
				messageType: 'http-rebind',
				ip,
				port,
			})
		}
	}

	let window: BrowserWindow | null = null
	let tray: electron.Tray | null = null

	const cachedDebounces: Record<string, ReturnType<typeof debounceFn>> = {}
	const pendingChangedFiles = new Map<string, Set<string>>()

	const triggerRestart = debounceFn(
		() => {
			customLog('trigger companion restart', 'Application')

			child?.stop(() => child?.start())
		},
		{
			wait: 1000,
			before: false,
			after: true,
		}
	)

	let restartCounter = 0

	const ignoredDirNames = new Set([
		'node_modules',
		'.git',
		'.yarn',
		'.cache',
		'.turbo',
		'.github',
		'.vscode',
		'.idea',
		'coverage',
		'.nyc_output',
	])
	const watchedFileExtensions = ['.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.json']

	function isIgnoredPath(filePath: string, stats: Stats | undefined): boolean {
		if (filePath.split(/[\\/]/).some((segment) => ignoredDirNames.has(segment))) {
			return true
		}

		const looksLikeFile = stats?.isFile() ?? path.extname(filePath) !== ''
		if (looksLikeFile) {
			return !watchedFileExtensions.some((ext) => filePath.endsWith(ext))
		}

		return false
	}

	let watcher: ReturnType<typeof chokidar.watch> | null = null
	let pendingWatcher = false
	function restartWatcher() {
		if (pendingWatcher) return

		void Promise.resolve().then(async () => {
			try {
				pendingWatcher = true
				try {
					// Stop the existing watcher
					await watcher?.close()
				} catch (e) {
					customLog(`Failed to stop watcher: ${e}`, 'Application')
				}

				// Check developer mode is enabled
				if (!uiConfig.get('enable_developer')) return

				const newPath0 = uiConfig.get('dev_modules_path')
				if (newPath0 && (await fs.pathExists(newPath0))) {
					// Watch for changes in the modules
					const devModulesPath = path.resolve(newPath0)
					watcher = chokidar.watch('.', {
						ignoreInitial: true,
						cwd: devModulesPath,
						ignored: isIgnoredPath,
					})

					watcher.on('error', (error) => {
						customLog(`Watcher error: ${error}`, 'Application')
					})

					watcher.on('all', (event, filename) => {
						const moduleDirName = filename.split(path.sep)[0]

						let changedFiles = pendingChangedFiles.get(moduleDirName)
						if (!changedFiles) {
							changedFiles = new Set()
							pendingChangedFiles.set(moduleDirName, changedFiles)
						}
						changedFiles.add(path.join(devModulesPath, filename))

						let fn = cachedDebounces[moduleDirName]
						if (!fn) {
							// Debounce, to avoid spamming when many files change
							fn = debounceFn(
								() => {
									const changedFiles = Array.from(pendingChangedFiles.get(moduleDirName) ?? [])
									pendingChangedFiles.delete(moduleDirName)

									console.log('Sending reload for module:', moduleDirName)
									if (child?.child) {
										child.child.send({
											messageType: 'reload-extra-module',
											fullpath: path.join(devModulesPath, moduleDirName),
											changedFiles,
										})
									}
								},
								{
									after: true,
									before: false,
									wait: 100,
								}
							)
							cachedDebounces[moduleDirName] = fn
						}
						fn()
					})
				}
			} catch (e) {
				customLog(`Failed to restart watcher: ${e}`, 'Application')
			} finally {
				pendingWatcher = false
			}
		})
	}
	restartWatcher()

	let hasShownArchWarning = false
	function createWindow() {
		const thisWindow = (window = new BrowserWindow({
			show: false,
			width: 400,
			height: 600,
			//minHeight: 600,
			minWidth: 440,
			// maxHeight: 380,
			frame: false,
			minimizable: false,
			maximizable: false,

			resizable: false,
			icon: fileURLToPath(new URL('./assets/icon.png', import.meta.url)),
			webPreferences: {
				nodeIntegration: true,
				contextIsolation: true,
				preload: fileURLToPath(new URL('./window-preload.mjs', import.meta.url)),
			},
		}))

		// Show a warning to users running x64 on Apple Silicon
		if (
			!hasShownArchWarning &&
			process.arch === 'x64' &&
			process.platform === 'darwin' &&
			os.cpus().find((cpu) => cpu.model.startsWith('Apple M'))
		) {
			hasShownArchWarning = true
			const thisHasShownArchWarning = path.join(configDir, thisDbFolderName, 'hasShownArchWarning')
			if (!fs.existsSync(thisHasShownArchWarning)) {
				electron.dialog
					.showMessageBox({
						type: 'warning',
						title: 'Apple Silicon Warning',
						message:
							'You are running the Intel build of Companion on an Apple Silicon Mac.\n' +
							'This is not recommended, please download the Apple Silicon version from the Companion website',
						buttons: ['OK'],
					})
					.catch(() => null)

				try {
					fs.writeFileSync(thisHasShownArchWarning, '1')
				} catch (e) {
					console.warn(`Error writing arch warning file: ${e}`)
				}
			}
		}

		// window.webContents.openDevTools({
		// 	mode:'detach'
		// })

		void loadLauncherUiPage(thisWindow, 'launcher.html')

		window.on('closed', () => {
			window = null
			updateTrayMenu()
		})

		// The tray menu's show/hide item follows the window
		window.on('show', updateTrayMenu)
		window.on('hide', updateTrayMenu)

		window.on('ready-to-show', () => {
			showWindow()
		})

		window.on('close', (e) => {
			e.preventDefault()

			performQuit()
		})
	}

	/** Register the listeners which outlive the window, as it is recreated each time it is shown */
	function registerListeners() {
		app.on('second-instance', (_event, _commandLine, _workingDirectory, _additionalData) => {
			// Someone tried to run a second instance, we should focus our window.
			showWindow()
		})

		let width = 0
		ipcMain.on('setHeight', (e, height) => {
			// console.log('height', height)
			if (!window) return

			// Cache the width, otherwise it can keep on growing unexpectedly on some machines
			if (width === 0) {
				const oldSize = window.getSize()
				width = oldSize[0]
			}

			window.setBounds({ width: width, height: height })
		})

		ipcMain.on('info', () => {
			sendAppInfo()
		})

		ipcMain.on('launcher-close', () => {
			if (child) {
				if (watcher) watcher.close().catch(() => console.error('Failed to stop'))

				child.shouldRestart = false
				if (child.child) {
					child.child.send({
						messageType: 'exit',
					})
				}
			}
		})

		ipcMain.on('launcher-minimize', () => {
			// Not close(), as that would run the close handler and quit Companion
			window?.destroy()
		})

		ipcMain.on('launcher-open-gui', () => {
			launchUI()
		})

		ipcMain.on('launcher-copy-url', () => {
			if (appInfo.appLaunch)
				electron.clipboard.writeText(appInfo.appLaunch).catch((e) => console.error('Failed to copy url:', e))
		})

		ipcMain.on('launcher-set-bind-ip', (e, msg) => {
			if (!msg) return

			console.log('changed bind ip:', msg)
			uiConfig.set('bind_ip', msg)
			sendAppInfo()

			rebindHttp()
		})

		ipcMain.on('launcher-set-http-port', (e, msg) => {
			const newPort = Number(msg)
			if (isNaN(newPort) || newPort < 1024 || newPort > 65535) {
				// Resend the unchanged config, so the launcher drops the rejected value
				sendAppInfo()
				electron.dialog
					.showMessageBox(window!, {
						type: 'warning',
						message: 'Port must be between 1024 and 65535',
					})
					.catch(() => null)
				return
			}

			console.log('changed bind port:', newPort)
			uiConfig.set('http_port', newPort)
			sendAppInfo()

			rebindHttp()
		})

		ipcMain.on('launcher-set-start-minimised', (e, msg) => {
			console.log('changed start minimized:', msg)
			uiConfig.set('start_minimised', msg)
			sendAppInfo()
		})

		ipcMain.on('launcher-set-run-at-login', (e, msg) => {
			console.log('changed run at login:', msg)

			app.setLoginItemSettings({
				openAtLogin: !!msg,
			})
			sendAppInfo()
		})

		ipcMain.on('launcher-advanced-settings', (_e, _msg) => {
			console.log('open advanced settings')

			showSettings(window)
		})

		ipcMain.on('pick-developer-modules-path', () => {
			console.log('pick dev modules path')
			electron.dialog
				.showOpenDialog((getSettingsWindow() || window)!, {
					properties: ['openDirectory'],
				})
				.then((r) => {
					if (!r.canceled && r.filePaths.length > 0) {
						uiConfig.set('dev_modules_path', r.filePaths[0])

						sendAppInfo()
						triggerRestart()
						restartWatcher()
					}
				})
				.catch((e) => console.error('Failed to pick dev modules path:', e))
		})

		ipcMain.on('network-interfaces:get', () => {
			systeminformation
				.networkInterfaces()
				.then((list) => {
					const interfaces = [
						{ id: '0.0.0.0', label: 'All interfaces: IPv4 only' },
						{ id: '::', label: 'All interfaces: IPv4 and IPv6' },
						{ id: '127.0.0.1', label: 'localhost: 127.0.0.1' },
					]

					if (Array.isArray(list)) {
						for (const obj of list) {
							if (obj.ip4 && !obj.internal) {
								let label = `${obj.iface}: ${obj.ip4}`
								if (obj.type && obj.type !== 'unknown') label += ` (${obj.type})`

								interfaces.push({
									id: obj.ip4,
									label: label,
								})
							}
						}
					}

					// Send to main launcher window only
					if (window) {
						window.webContents.send('network-interfaces:get', interfaces)
					}
				})
				.catch((e) => console.error('Failed to list network interfaces:', e))
		})

		ipcMain.on('save-config', (e, configData) => {
			console.log('Saving config:', configData)

			let doRestartApp = false
			let doRestartWatcher = false

			try {
				// Update the configuration
				if (configData.enable_developer !== undefined) {
					uiConfig.set('enable_developer', configData.enable_developer)

					doRestartWatcher = true
					doRestartApp = true
				}
				if (configData.dev_modules_path !== undefined) {
					uiConfig.set('dev_modules_path', configData.dev_modules_path)

					doRestartWatcher = true
					if (uiConfig.get('enable_developer')) doRestartApp = true
				}
				if (configData.log_level !== undefined) {
					uiConfig.set('log_level', configData.log_level)
					doRestartApp = true
				}

				if (configData.enable_syslog !== undefined) {
					uiConfig.set('enable_syslog', configData.enable_syslog)
					doRestartApp = true
				}

				if (configData.syslog_host !== undefined) {
					uiConfig.set('syslog_host', configData.syslog_host)
					if (uiConfig.get('enable_syslog')) doRestartApp = true
				}

				if (configData.syslog_port !== undefined) {
					uiConfig.set('syslog_port', configData.syslog_port)
					if (uiConfig.get('enable_syslog')) doRestartApp = true
				}

				if (configData.syslog_use_tcp !== undefined) {
					uiConfig.set('syslog_use_tcp', configData.syslog_use_tcp)
					if (uiConfig.get('enable_syslog')) doRestartApp = true
				}

				if (configData.syslog_local_hostname !== undefined) {
					uiConfig.set('syslog_local_hostname', configData.syslog_local_hostname)
					if (uiConfig.get('enable_syslog')) doRestartApp = true
				}

				if (configData.enable_shell_command_support !== undefined) {
					uiConfig.set('enable_shell_command_support', configData.enable_shell_command_support)
					doRestartApp = true
				}

				if (configData.enable_restricted_modules !== undefined) {
					uiConfig.set('enable_restricted_modules', configData.enable_restricted_modules)
					doRestartApp = true
				}

				if (configData.trusted_proxies !== undefined) {
					uiConfig.set('trusted_proxies', configData.trusted_proxies)
					doRestartApp = true
				}

				// Refresh config info to all windows
				sendAppInfo()

				if (doRestartApp) {
					// This isn't a usual restart, so pretend it didn't happen
					restartCounter = 0

					triggerRestart()
				}

				if (doRestartWatcher) restartWatcher()
			} catch (error) {
				console.error('Error saving config:', error)
				sendAppInfo()
			}
		})
	}

	function createTray() {
		tray = new electron.Tray(
			process.platform == 'darwin'
				? fileURLToPath(new URL('./assets/trayTemplate.png', import.meta.url))
				: fileURLToPath(new URL('./assets/icon.png', import.meta.url))
		)
		tray.setIgnoreDoubleClickEvents(true)
		if (process.platform !== 'darwin') {
			tray.on('click', toggleWindow)
		}

		updateTrayMenu()
	}

	/** Rebuild the tray (macOS menu bar) menu, which shows the current status and window state */
	function updateTrayMenu() {
		if (!tray) return

		tray.setContextMenu(
			electron.Menu.buildFromTemplate([
				{
					label: `Companion ${appInfo.appVersion} — ${LAUNCHER_STATUS_LABELS[appInfo.appStatus]}`,
					enabled: false,
				},
				{ type: 'separator' },
				{
					label: 'Launch GUI',
					enabled: appInfo.appStatus === 'running',
					click: launchUI,
				},
				{
					label: window?.isVisible() ? 'Hide Launcher' : 'Show Launcher',
					click: toggleWindow,
				},
				{ type: 'separator' },
				{
					label: 'Scan USB Devices',
					click: scanUsb,
				},
				{
					label: 'Show Config Folder',
					click: showConfigFolder,
				},
				{
					label: 'Advanced Settings…',
					click: () => showSettings(window),
				},
				{ type: 'separator' },
				{
					label: 'Quit Companion…',
					click: promptToQuit,
				},
			])
		)
	}

	function launchUI() {
		if (appInfo.appLaunch && appInfo.appLaunch.match(/http/)) {
			electron.shell.openExternal(appInfo.appLaunch).catch((_e) => {
				// Ignore
			})
		}
	}

	function promptToQuit() {
		electron.dialog
			.showMessageBox({
				type: 'question',
				title: 'Companion',
				message: 'Are you sure you want to quit Companion?',
				detail: 'This will stop all running connections and close the application.',
				buttons: ['Yes', 'No'],
				defaultId: 1,
			})
			.then((v) => {
				if (v.response === 0) {
					performQuit()
				}
			})
			.catch(() => null)
	}

	function performQuit() {
		if (watcher) watcher.close().catch(() => console.error('Failed to stop'))

		if (child) {
			child.shouldRestart = false
			if (child.child) {
				child.child.send({
					messageType: 'exit',
				})
			}
		}
	}

	function scanUsb() {
		if (child && child.child) {
			child.child.send({
				messageType: 'scan-usb',
			})
		}
	}

	function showConfigFolder() {
		try {
			electron.shell.showItemInFolder(thisDbPath)
		} catch (_e) {
			electron.dialog.showErrorBox('File Error', 'Could not open config directory.')
		}
	}

	function toggleWindow() {
		if (window?.isVisible()) {
			// Destroy rather than hide, as a hidden window keeps waking the cpu
			window.destroy()
		} else {
			showWindow()
		}
	}

	function showWindow() {
		if (!window) {
			// It will be shown once it is ready
			createWindow()
			return
		}
		window.show()
		window.focus()
	}

	app
		.whenReady()
		.then(async () => {
			// Check for a more recently modified db
			const dirs = fs.readdirSync(configDir)
			let mostRecentDir: [number, string] | null = null
			for (const dirname of dirs) {
				try {
					const dbStat = fs.statSync(path.join(configDir, dirname, 'db.sqlite'))
					if (dirname.match('^v(.*)') && dbStat && dbStat.isFile()) {
						if (!mostRecentDir || mostRecentDir[0] < dbStat.mtimeMs) {
							mostRecentDir = [dbStat.mtimeMs, dirname]
						}
					}
				} catch (_e) {
					// Not worth considering
				}
			}

			if (mostRecentDir && mostRecentDir[1] !== thisDbFolderName) {
				let selected
				// Check for a new db file
				if (fs.existsSync(thisDbPath)) {
					selected = electron.dialog.showMessageBoxSync({
						title: 'Config version mismatch',
						message:
							`Another version of Companion (${mostRecentDir[1]}) has been run more recently.\n` +
							`Any config changes you have made to that version will not be loaded, but will return when you next open the other version.\n\n` +
							`Do you wish to continue?`,
						type: 'question',
						buttons: ['Continue', 'Exit'],
						defaultId: 0,
					})
				} else {
					if (!ConfigReleaseDirs.includes(mostRecentDir[1])) {
						// Figure out what version the upgrade will be from
						let importFrom = null
						for (let i = ConfigReleaseDirs.length - 2; i--; i > 0) {
							const dirname = ConfigReleaseDirs[i]
							if (
								dirname &&
								(fs.existsSync(path.join(configDir, dirname, 'db')) ||
									fs.existsSync(path.join(configDir, dirname, 'db.sqlite')))
							) {
								importFrom = dirname
								break
							}
						}
						if (!importFrom && fs.existsSync(path.join(configDir, 'db'))) {
							importFrom = 'v2.4'
						}
						const importNote = importFrom
							? `This will import the configuration from ${importFrom}`
							: `This will create an empty configuration`

						// It looks like a newer version has been opened
						selected = electron.dialog.showMessageBoxSync({
							title: 'Config version mismatch',
							message:
								`Another version of Companion (${mostRecentDir[1]}) has been run more recently.\n` +
								`Any config changes you have made to that version will not be loaded, but will return when you next open the other version.\n\n` +
								`Do you wish to continue? ${importNote}`,
							type: 'question',
							buttons: ['Continue', 'Exit'],
							defaultId: 0,
						})
					}
				}

				if (selected == 1) {
					app.exit(1)
				} else if (fs.existsSync(thisDbPath)) {
					// Mark the current config as most recently modified
					try {
						fs.utimesSync(thisDbPath, new Date(), new Date())
					} catch (_e) {
						// Ignore
					}
				}
			}

			createTray()
			registerListeners()
			if (!uiConfig.get('start_minimised')) createWindow()

			electron.powerMonitor.on('suspend', () => {
				if (child && child.child) {
					child.child.send({
						messageType: 'power-status',
						status: 'suspend',
					})
				}
			})

			electron.powerMonitor.on('resume', () => {
				if (child && child.child) {
					child.child.send({
						messageType: 'power-status',
						status: 'resume',
					})
				}
			})

			electron.powerMonitor.on('on-ac', () => {
				if (child && child.child) {
					child.child.send({
						messageType: 'power-status',
						status: 'ac',
					})
				}
			})

			electron.powerMonitor.on('on-battery', () => {
				if (child && child.child) {
					child.child.send({
						messageType: 'power-status',
						status: 'battery',
					})
				}
			})

			let isLocked = false
			electron.powerMonitor.on('lock-screen', () => {
				isLocked = true
				if (child && child.child) {
					child.child.send({
						messageType: 'lock-screen',
						status: true,
					})
				}
			})
			electron.powerMonitor.on('unlock-screen', () => {
				isLocked = false
				if (child && child.child) {
					child.child.send({
						messageType: 'lock-screen',
						status: false,
					})
				}
			})

			let crashTimeout: NodeJS.Timeout | null = null

			// Find the node binary
			const nodejsBasePath = app.isPackaged
				? path.join(companionRootPath, 'node-runtimes', 'node26')
				: path.join(
						companionRootPath,
						'../.cache/node-runtime',
						`${process.platform}-${process.arch}-${fs.readJsonSync(path.join(companionRootPath, '../assets/nodejs-versions.json')).node26}`
					)
			const nodeBinPath = [
				path.join(nodejsBasePath, 'bin/node'),
				path.join(nodejsBasePath, 'node'),
				path.join(nodejsBasePath, 'node.exe'),
			]
			let nodeBin = null
			for (const p of nodeBinPath) {
				if (fs.pathExistsSync(p)) {
					nodeBin = p
					break
				}
			}
			if (!app.isPackaged && !nodeBin) nodeBin = 'node'

			if (!nodeBin) {
				dialog.showErrorBox('Unable to start', 'Failed to find binary to run')
				app.exit(11)
			}

			let disableAdminPassword = false
			const args = process.argv

			args.forEach((value) => {
				if (value == '--disable-admin-password') {
					disableAdminPassword = true
				}
			})

			let disableSystemCa = false

			child = new RespawnMonitor(
				// @ts-expect-error - This isn't losing nullable types
				() =>
					[
						// Build a new command string for each start
						nodeBin,
						disableSystemCa ? undefined : '--use-system-ca',
						...(app.isPackaged ? [path.join(companionRootPath, 'main.js')] : ['--import', 'tsx', 'lib/main.ts']),
						`--machine-id=${machineId}`,
						`--config-dir=${configDir}`,
						`--admin-port=${uiConfig.get('http_port')}`,
						`--admin-address=${uiConfig.get('bind_ip')}`,
						`--log-level=${uiConfig.get('log_level')}`,
						uiConfig.get('enable_developer') ? `--extra-module-path=${uiConfig.get('dev_modules_path')}` : undefined,
						disableAdminPassword || process.env.DISABLE_ADMIN_PASSWORD ? `--disable-admin-password` : undefined,
						uiConfig.get('enable_syslog') ? '--syslog-enable' : undefined,
						uiConfig.get('enable_syslog') ? `--syslog-host=${uiConfig.get('syslog_host')}` : undefined,
						uiConfig.get('enable_syslog') ? `--syslog-port=${uiConfig.get('syslog_port')}` : undefined,
						uiConfig.get('enable_syslog') && uiConfig.get('syslog_use_tcp') ? `--syslog-tcp` : undefined,
						uiConfig.get('enable_syslog') && uiConfig.get('syslog_local_hostname')
							? `--syslog-localhost="${uiConfig.get('syslog_local_hostname')}"`
							: undefined,
						uiConfig.get('enable_shell_command_support') ? '--enable-shell-command-support' : undefined,
						uiConfig.get('enable_restricted_modules') ? '--enable-restricted-modules' : undefined,
						uiConfig.get('trusted_proxies') ? `--trusted-proxies=${uiConfig.get('trusted_proxies')}` : undefined,
					].filter((v) => !!v),
				{
					name: `Companion process`,
					env: {
						...process.env,
						COMPANION_IPC_PARENT: 1,
						COMPANION_SKIP_SYSTEM_CA: disableSystemCa ? '1' : undefined,
						// Resolve @companion-app/shared to its .ts sources, also in child node processes
						NODE_OPTIONS: app.isPackaged
							? process.env.NODE_OPTIONS
							: `${process.env.NODE_OPTIONS ?? ''} --conditions=companion:source`.trim(),
					},
					maxRestarts: -1,
					sleep: 1000,
					kill: 5000,
					cwd: companionRootPath,
					stdio: [null, null, null, 'ipc'],
				}
			)
			child.on('start', () => {
				customLog(`Companion process started`, 'Application')

				if (isLocked) {
					child?.child?.send({
						messageType: 'lock-screen',
						status: isLocked,
					})
				}
			})
			child.on('stop', () => {
				customLog(`Companion process stopped`, 'Application')

				appInfo = {
					...appInfo,

					appStatus: 'starting',
					appMessage: null,
					appLaunch: null,
				}
				sendAppInfo()

				if (!child || !child.shouldRestart) {
					if (watcher) watcher.close().catch(() => console.error('Failed to stop'))

					app.exit()
				} else {
					child.start()
				}
			})

			child.on('spawn', () => {
				if (crashTimeout) clearTimeout(crashTimeout)
				crashTimeout = setTimeout(() => {
					crashTimeout = null
					customLog('Companion looks to be stable', 'Application')
					restartCounter = 0
				}, 30000)
			})

			child.on('exit', (code) => {
				customLog(`Companion exited with code: ${code}`, 'Application')

				if (code === 0) return

				restartCounter++
				if (crashTimeout) clearTimeout(crashTimeout)
				crashTimeout = null

				customLog(`Restart Count: ${restartCounter}`, 'Application')
				if (restartCounter > 3) {
					child?.stop()
					dialog.showErrorBox('Unable to start', 'Companion is unable to start')
					app.exit(1)
				}
			})

			child.on('stdout', (data) => {
				customLog(data.toString())
			})
			child.on('stderr', (data) => {
				const str = data.toString()
				if (!disableSystemCa && str.includes('OpenSSL configuration error')) {
					disableSystemCa = true
					customLog(
						'Detected OpenSSL configuration error, disabling --use-system-ca for future restarts',
						'Application'
					)
				}
				customLog(str)
			})
			child.on('warn', (data) => {
				customLog(data.toString())
			})
			child.on('message', (data: any) => {
				console.log('Received IPC message', data)
				if (data.messageType === 'fatal-error') {
					electron.dialog.showErrorBox(data.title, data.body)
					app.exit(1)
				} else if (data.messageType === 'show-error') {
					electron.dialog.showErrorBox(data.title, data.body)
				} else if (data.messageType === 'http-bind-status') {
					delete data.messageType
					appInfo = {
						...appInfo,
						...data,
					}

					sendAppInfo()
				} else if (data.messageType === 'exit') {
					if (watcher) watcher.close().catch(() => customLog('Failed to stop', 'Application'))

					if (data.restart) {
						// Do nothing, autorestart will kick in
						if (child) child.shouldRestart = true
					} else {
						// Exit
						if (child) child.shouldRestart = false
					}
				}
			})
			child.start()
		})
		.catch((e) => {
			electron.dialog.showErrorBox(
				'Startup error',
				`Companion encountered an error while starting: ${e?.message ?? e?.toString?.() ?? e}`
			)
			app.quit()
		})

	// Stop Companion cleanly when quitting without a window, eg Cmd+Q on macOS
	app.on('before-quit', (e) => {
		if (!child?.child) return
		e.preventDefault()
		performQuit()
	})

	app.on('window-all-closed', () => {
		// Keep running in the tray
	})

	app.on('activate', () => {
		if (window === null) {
			createWindow()
		}
	})
}
