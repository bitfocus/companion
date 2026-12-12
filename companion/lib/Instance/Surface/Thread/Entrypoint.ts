/* eslint-disable n/no-process-exit */
import fs from 'node:fs/promises'
import { importModuleFromPath, IpcWrapper } from 'thread-tools'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import {
	createModuleLogger,
	PluginWrapper,
	registerLoggingSink,
	type SurfaceModuleManifest,
} from '@companion-surface/host'
import { connectDataChannel, exitAfterFlush } from '../../Common/DataChannelClient.js'
import { FramedChannel } from '../../Common/FramedMessageChannel.js'
import type { CheckDeviceInfo, HostToSurfaceModuleEvents, SurfaceModuleToHostEvents } from '../IpcTypes.js'
import { translateSurfaceConfigFields } from './ConfigFields.js'
import { HostContext } from './HostContext.js'
import { convertOpenDeviceResult } from './Util.js'

const moduleEntrypoint = process.env.MODULE_ENTRYPOINT
if (!moduleEntrypoint) throw new Error('Module initialise is missing MODULE_ENTRYPOINT')

const manifestPath = process.env.MODULE_MANIFEST
if (!manifestPath) throw new Error('Module initialise is missing MODULE_MANIFEST')

// check manifest api field against apiVersion
const manifestBlob = await fs.readFile(manifestPath, 'utf-8')
const manifestJson: Partial<SurfaceModuleManifest> = JSON.parse(manifestBlob)

if (!manifestJson.runtime?.apiVersion) throw new Error(`Module manifest 'apiVersion' missing`)

console.log(`Starting up surface module: ${manifestJson.id}`)

const verificationToken = process.env.VERIFICATION_TOKEN
if (typeof verificationToken !== 'string' || !verificationToken)
	throw new Error('Module initialise is missing VERIFICATION_TOKEN')

const dataChannelPath = process.env.MODULE_DATA_CHANNEL
if (!dataChannelPath) throw new Error('Module initialise is missing MODULE_DATA_CHANNEL')

// Everything the host passed us has now been captured, so take it back out of the environment. Module code
// runs in this process and has no business reading these.
delete process.env.MODULE_ENTRYPOINT
delete process.env.MODULE_MANIFEST
delete process.env.VERIFICATION_TOKEN
delete process.env.MODULE_DATA_CHANNEL

const logger = createModuleLogger('Entrypoint')

// The host is listening before it spawns us, so this connects immediately. It is the only socket this
// process will ever have: if it is lost the host will not accept a replacement, so we exit and let the
// host respawn us.
const dataSocket = await connectDataChannel(dataChannelPath)
dataSocket.on('close', () => process.exit())

let plugin: PluginWrapper | null = null
let pluginInitialized = false

// Setup the ipc wrapper, the plugin may not yet exist, but this is better so that we can send log lines out
const ipcWrapper = new IpcWrapper<SurfaceModuleToHostEvents, HostToSurfaceModuleEvents>(
	{
		init: async () => {
			if (pluginInitialized) throw new Error('Already initialized')
			if (!plugin) throw new Error('Plugin not loaded')

			await plugin.init()

			pluginInitialized = true

			// The plugin is only asked for its models during init, so this is the first moment there are
			// any to report. A plugin which drives surfaces it cannot know ahead of time reports none.
			const models = plugin.getSurfaceModels()
			if (models.length > 0) {
				ipcWrapper.sendWithNoCb('setSurfaceModels', {
					models: models.map((model) => ({
						id: model.id,
						name: model.name,
						layout: model.layout,
						appearance: model.appearance,
					})),
				})
			}

			logger.info('Module initialized successfully')
		},
		destroy: async () => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			pluginInitialized = false

			await plugin.destroy()

			// Ensure the process exits after responding to the message
			setTimeout(() => process.exit(0), 100)
		},

		openHidDevice: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			const info = await plugin.openHidDevice(msg.device, msg.resolvedSurfaceId)
			if (!info) return { info: null }

			// Return with the resolved surface ID
			return {
				info: convertOpenDeviceResult({
					...info,
					surfaceId: msg.resolvedSurfaceId,
				}),
			}
		},
		checkHidDevices: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			const devices: CheckDeviceInfo[] = []
			for (const device of msg.devices) {
				const result = await plugin.checkHidDevice(device)
				if (result) {
					devices.push({
						devicePath: device.path,
						surfaceId: result.surfaceId,
						surfaceIdIsNotUnique: result.surfaceIdIsNotUnique,
						description: result.description,
					})
				}
			}
			return { devices }
		},
		scanDevices: async () => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			const devices = await plugin.scanForDevices()
			return { devices }
		},
		openScannedDevice: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			const info = await plugin.openScannedDevice(msg.device, msg.resolvedSurfaceId)
			if (!info) return { info: null }

			// Return with the resolved surface ID
			return {
				info: convertOpenDeviceResult({
					...info,
					surfaceId: msg.resolvedSurfaceId,
				}),
			}
		},
		closeSurface: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.closeDevice(msg.surfaceId)
		},
		readySurface: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.readySurface(msg.surfaceId, msg.initialConfig)
		},
		updateConfig: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.updateConfig(msg.surfaceId, msg.newConfig)
		},

		setBrightness: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.setBrightness(msg.surfaceId, msg.brightness)
		},
		controlEvent: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.controlEvent(msg.surfaceId, msg.connectionId, msg.controlId, msg.event)
		},
		drawControls: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.draw(
				msg.surfaceId,
				msg.drawProps.map((d) => ({
					// Convert base64 back into a buffer. TODO: could this be done lazily/by the plugin on demand?
					...d,
					image: d.image ? Buffer.from(d.image, 'base64') : undefined,
					leds: d.leds ? Buffer.from(d.leds, 'base64') : undefined,
				}))
			)
		},
		blankSurface: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.blankSurface(msg.surfaceId)
		},
		setLocked: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.showLockedStatus(msg.surfaceId, msg.locked, msg.characterCount, msg.rotation)
		},
		setOutputVariable: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.onVariableValue(msg.surfaceId, msg.name, msg.value)
		},

		setupRemoteConnections: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.setupRemoteConnections(msg.connectionInfos)
		},
		stopRemoteConnections: async (msg) => {
			if (!plugin || !pluginInitialized) throw new Error('Not initialized')

			await plugin.stopRemoteConnections(msg.connectionIds)
		},
	},
	(msg) => {
		channel.send(msg)
	},
	5000
)
// Framed message transport over the data channel socket, paired with the host side.
// The 'ipc' channel is retained only for the disconnect signal below.
const channel = new FramedChannel(dataSocket, (msg) => ipcWrapper.receivedMessage(msg as any))

// Safety net: if the parent dies/crashes without sending 'destroy', the IPC channel
// closes. Since we now ignore signals, this is the only thing that reaps us — attempt a
// best-effort surface reset, then exit. Hard-bounded so a hung destroy still exits.
let disconnecting = false
process.on('disconnect', () => {
	if (disconnecting) return
	disconnecting = true
	const forceExit = setTimeout(() => process.exit(1), 2000)
	forceExit.unref?.()
	Promise.resolve()
		.then(async () => {
			if (plugin && pluginInitialized) await plugin.destroy()
		})
		.catch(() => {})
		.finally(() => process.exit(1))
})

registerLoggingSink((source, level, message) => {
	ipcWrapper.sendWithNoCb('log-message', {
		time: Date.now(),
		source,
		level,
		message,
	})
})

const moduleImport = await importModuleFromPath(moduleEntrypoint)

const isSurfaceModule = (obj: any) => {
	if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return false
	return typeof obj.init === 'function' && typeof obj.destroy === 'function'
}

const moduleConstructor = isSurfaceModule(moduleImport) ? moduleImport : moduleImport.default
if (!isSurfaceModule(moduleConstructor))
	throw new Error(`Module entrypoint did not return a valid constructor function`)

// Now load the plugin
plugin = new PluginWrapper(new HostContext(ipcWrapper), moduleConstructor)

const pluginFeatures = plugin.getPluginFeatures()
ipcWrapper
	.sendWithCb('register', {
		verificationToken,

		// Report features
		supportsDetection: pluginFeatures.supportsDetection,
		supportsHid: pluginFeatures.supportsHid,
		supportsScan: pluginFeatures.supportsScan,
		supportsOutbound: pluginFeatures.supportsOutbound
			? {
					configFields: translateSurfaceConfigFields(pluginFeatures.supportsOutbound.configFields),
					configMatchesExpression: pluginFeatures.supportsOutbound.configMatchesExpression ?? null,
				}
			: null,
	})
	.then(async () => {
		logger.info(`Module-host accepted registration`)
	})
	.catch((err: unknown) => {
		logger.error(`Module registration failed: ${stringifyError(err)}`)

		// Kill the process, once the error above has reached the host
		exitAfterFlush(channel, 11)
	})
