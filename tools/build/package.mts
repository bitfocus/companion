#!/usr/bin/env zx
import { spawn } from 'child_process'
import { createRequire } from 'module'
import path from 'path'
import electronBuilder from 'electron-builder'
import { $, argv, fs, glob, usePowerShell } from 'zx'
import { fetchBuiltinSurfaceModules } from '../fetch_builtin_modules.mts'
import { fetchNodejs } from '../fetch_nodejs.mts'
import { generateLegalArtifacts } from '../licenses/generate.mts'
import { generateVersionString } from '../lib.mts'
import { DMG_APP_POSITION, DMG_APPLICATIONS_POSITION, DMG_ICON_SIZE } from '../dmg_layout.mts'
import { determinePlatformInfo } from './util.mts'

$.verbose = true

if (process.platform === 'win32') {
	usePowerShell() // to enable powershell
}

/** Sign a Windows binary with the script provided by the bitfocus/actions setup-windows-codesign step */
async function signWindowsFile(script: string, file: string): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const child = spawn(
			'pwsh',
			['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, file, '-Description', 'Bitfocus Companion'],
			{ stdio: 'inherit', timeout: 10 * 60 * 1000 }
		)
		child.on('error', reject)
		child.on('exit', (code, signal) => {
			if (code === 0) resolve()
			else reject(new Error(`Signing ${file} failed: ${code ?? signal}`))
		})
	})
}

// Determine some environment info
const platformInfo = determinePlatformInfo(argv._[0])
if (platformInfo.nodePlatform) process.env.npm_config_platform = platformInfo.nodePlatform
if (platformInfo.nodeArch) {
	process.env.npm_config_arch = platformInfo.nodeArch
	process.env.npm_config_target_arch = platformInfo.nodeArch
}

// Download and cache build of nodejs
const nodeVersions = await fetchNodejs(platformInfo)

const runtimesDir = 'dist/node-runtimes/'
const latestRuntimeDir = path.join(runtimesDir, 'node26')
await fs.remove(runtimesDir)
await fs.mkdirp(runtimesDir)

for (const [name, extractedPath] of nodeVersions) {
	console.log(`packaging version ${name} from ${extractedPath}`)
	await fs.copy(extractedPath, path.join(runtimesDir, name))
}

if (platformInfo.runtimePlatform === 'linux') {
	// Create a symlink for the 'main' runtime, to make script maintenance easier
	await fs.createSymlink(latestRuntimeDir, path.join(runtimesDir, 'main'), 'dir')
}

// Download builtin surface modules
{
	const builtinSurfaceCacheDir = await fetchBuiltinSurfaceModules()
	const builtinSurfacesDir = 'dist/builtin-surfaces/'

	await fs.remove(builtinSurfacesDir)
	await fs.mkdirp(builtinSurfacesDir)
	await fs.copy(builtinSurfaceCacheDir, builtinSurfacesDir)
}

// Install dependencies
$.cwd = 'dist'
// await fs.writeFile(`dist/yarn.lock`, '')
await $`yarn install --no-immutable`
$.cwd = undefined

// Prune out any native binaries for other platforms and architectures. They can never be loaded, and would otherwise
// be signed (which fails for non-Windows files) and shipped
if (platformInfo.runtimePlatform === 'win') {
	// IMAGE_FILE_MACHINE_* values from the PE header
	const machineType = platformInfo.runtimeArch === 'arm64' ? 0xaa64 : 0x8664

	/** The machine type of a Windows (PE) binary, or null if it is not one */
	async function readPeMachineType(file: string): Promise<number | null> {
		const handle = await fs.promises.open(file, 'r')
		try {
			const dosHeader = Buffer.alloc(64)
			const { bytesRead } = await handle.read(dosHeader, 0, 64, 0)
			if (bytesRead < 64 || dosHeader.toString('latin1', 0, 2) !== 'MZ') return null

			const peHeader = Buffer.alloc(6)
			const { bytesRead: peBytesRead } = await handle.read(peHeader, 0, 6, dosHeader.readUInt32LE(0x3c))
			if (peBytesRead < 6 || peHeader.toString('latin1', 0, 4) !== 'PE\0\0') return null

			return peHeader.readUInt16LE(4)
		} finally {
			await handle.close()
		}
	}

	// .so and .dylib (including versioned names, eg libfoo.so.1) are never Windows binaries, so are always removed
	const nativeFiles = await glob(['dist/**/*.{node,dll,so,dylib}', 'dist/**/*.so.*'], { onlyFiles: true, dot: true })
	let removed = 0
	for (const file of nativeFiles) {
		if ((await readPeMachineType(file)) !== machineType) {
			await fs.remove(file)
			removed++
		}
	}
	console.log(`Removed ${removed} of ${nativeFiles.length} native binaries not for ${platformInfo.runtimeArch} windows`)
}

// Cleanup some other 'junk'
await fs.remove('dist/node_modules/.bin')
await fs.remove('dist/node_modules/usb/libusb')
await fs.remove('dist/node_modules/usb/node_modules/node-addon-api')
await fs.remove('dist/node_modules/node-addon-api')

// Prebuilds for the Bare runtime (eg sodium-native), never loaded by node
const bareFiles = await glob('dist/node_modules/**/prebuilds/**/*.bare', { onlyFiles: true })
console.log(`Removing ${bareFiles.length} .bare prebuilds`)
for (const file of bareFiles) {
	await fs.remove(file)
}

// Now that dist/node_modules is installed and pruned, the shipped set is known. This writes dist/LICENSE and
// dist/NOTICE, and fails the build on anything Companion cannot distribute, before electron-builder copies dist in.
await generateLegalArtifacts('dist')

if (!process.env.SKIP_LAUNCH_CHECK) {
	const nodeExePath =
		platformInfo.runtimePlatform === 'win'
			? path.join(latestRuntimeDir, 'node.exe')
			: path.join(latestRuntimeDir, 'bin/node')

	// Note: the ./${nodeExePath} syntax is a workaround for windows
	if (platformInfo.runtimePlatform === 'win' && process.platform === 'linux') {
		// Assume we're in WSL: exe files are not executable by default. Alt test: add is-wsl package... (but this code is harmless)
		fs.chmodSync(nodeExePath, 0o755)
	}
	// (Note that Windows "loses" the current directory since UNC paths are not supported, but that's OK here.)
	const launchCheck = await $`./${nodeExePath} dist/main.js check-launches`.exitCode
	if (launchCheck !== 89) throw new Error("Launch check failed. Build looks like it won't launch!")
}

// if (!platform) {
// 	// If for our own platform, make sure the correct deps are installed
// 	await $`electron-builder install-app-deps`
// }

// TODO - make optional from flag
if (process.env.ELECTRON !== '0') {
	// Set version of the launcher to match the contents of the BUILD file

	const launcherPkgJsonPath = new URL('../../launcher/package.json', import.meta.url)
	const launcherPkgJsonStr = await fs.readFile(launcherPkgJsonPath)

	// Update the version if not a stable build
	const versionInfo = await generateVersionString()
	if (!versionInfo.includes('-stable-')) {
		const launcherPkgJson = JSON.parse(launcherPkgJsonStr.toString())
		launcherPkgJson.version = versionInfo

		await fs.writeFile(launcherPkgJsonPath, JSON.stringify(launcherPkgJson))
	}

	// TODO: look into publishing a pre-signed NSIS bundle once (customNsisBinary/customNsisResources with url+checksum),
	// instead of signing ~26 plugin files on every build. Signing every build is cheap but adds ~26 timestamp requests.
	const codesignScript = process.env.BF_CODESIGN_SCRIPT
	if (platformInfo.runtimePlatform === 'win' && codesignScript) {
		// The installer unpacks the NSIS plugins (eg UAC.dll) to %TEMP% and loads them; Smart App Control blocks them
		// unless they are signed. Sign copies of the bundles electron-builder resolves, and point it at those.
		// Load app-builder-lib from electron-builder, so it is always the copy electron-builder uses
		const requireFromBuilder = createRequire(createRequire(import.meta.url).resolve('electron-builder'))
		const { getMakeNsisPath, getNsisPluginsPath } = requireFromBuilder(
			'app-builder-lib/out/toolsets/windows.js'
		) as typeof import('app-builder-lib/out/toolsets/windows.js')
		const nsisDir = (await getMakeNsisPath(undefined)).env?.NSISDIR
		if (!nsisDir) throw new Error('Unable to resolve the NSIS bundle')
		const nsisResourcesDir = path.dirname(await getNsisPluginsPath(undefined))

		const signedRoot = path.resolve('electron-output/.nsis-signed')
		const signedNsisDir = path.join(signedRoot, 'nsis')
		const signedResourcesDir = path.join(signedRoot, 'nsis-resources')
		await fs.remove(signedRoot)
		await fs.copy(nsisDir, signedNsisDir)
		await fs.copy(nsisResourcesDir, signedResourcesDir)

		// Installers are built as unicode, so only the x86-unicode plugins are used
		const pluginFiles = await glob(['nsis/Plugins/x86-unicode/*.dll', 'nsis-resources/plugins/x86-unicode/*.dll'], {
			cwd: signedRoot,
			absolute: true,
			onlyFiles: true,
		})
		if (pluginFiles.length === 0) throw new Error('No NSIS plugins found to sign')
		for (const file of pluginFiles) {
			console.log(`Signing NSIS plugin ${file}`)
			await signWindowsFile(codesignScript, file)
		}

		process.env.ELECTRON_BUILDER_NSIS_DIR = signedNsisDir
		process.env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR = signedResourcesDir
	}

	try {
		const options: electronBuilder.Configuration = {
			productName: 'Companion',
			executableName: 'Companion',
			appId: 'test-companion.bitfocus.no',
			dmg: {
				artifactName: 'companion-mac-${arch}.dmg',
				writeUpdateInfo: false, // The blockmap is only for electron-updater, which we don't use
				// background.png / background@2x.png are picked up from buildResources and set the window size; see
				// build_installer_art.mts
				iconSize: DMG_ICON_SIZE,
				contents: [
					{ ...DMG_APP_POSITION, type: 'file' },
					{ ...DMG_APPLICATIONS_POSITION, type: 'link', path: '/Applications' },
				],
			},
			mac: {
				target: 'dmg',
				minimumSystemVersion: '13.5',
				category: 'no.bitfocus.companion',
				extendInfo: {
					LSUIElement: 1,
					NSAppleEventsUsageDescription: 'Companion uses AppleEvents to control local applications.',
					NSLocalNetworkUsageDescription: 'Companion uses local network to communicate with devices.',
					NSMicrophoneUsageDescription:
						'Companion modules use audio inputs for level metering and audio-triggered actions.',
				},
				hardenedRuntime: true,
				gatekeeperAssess: false,
				entitlements: 'launcher/entitlements.mac.plist',
				entitlementsInherit: 'launcher/entitlements.mac.plist',
				icon: 'icon-macos-glass.icon',
				identity: process.env.CSC_LINK ? undefined : null, // Disable signing when CSC_LINK is not set
			},
			win: {
				target: 'nsis',
				verifyUpdateCodeSignature: false, // Enabling this would need publishedName to be set, not sure if that is possible
				// electron-builder signs only .exe by default; unsigned native code is blocked by Smart App Control
				signExts: ['.node', '.dll'],
				signtoolOptions: {
					signingHashAlgorithms: ['sha256'],

					sign: async function sign(config) {
						// Without the signing script this is an unsigned build
						if (!codesignScript) return

						await signWindowsFile(codesignScript, config.path)
					},
				},
			},
			nsis: {
				include: 'installer.nsh',
				artifactName:
					platformInfo.electronBuilderArch === electronBuilder.Arch.arm64
						? 'companion-winarm64.exe'
						: 'companion-win64.exe',
				createStartMenuShortcut: true,
				perMachine: false,
				oneClick: false,
				selectPerMachineByDefault: true,
				allowElevation: true,
				// elevate.exe is only for electron-updater, which we don't use; the installer elevates with the UAC plugin
				packElevateHelper: false,
				allowToChangeInstallationDirectory: true,
				installerIcon: 'icon.ico',
				installerSidebar: 'compinst.bmp',
				uninstallerSidebar: 'compinst.bmp',
			},
			directories: {
				buildResources: 'assets/',
				output: '../electron-output/',
			},
			linux: {
				target: 'dir',
				executableName: 'companion-launcher',
				artifactName: 'companion-x64',
				extraFiles: [
					{
						from: '../assets/linux',
						to: '.',
					},
				],
			},
			files: ['**/*', 'assets/*', '!tsconfig.json', '!*.tsbuildinfo'],
			extraResources: [
				{
					from: '../dist',
					to: '.',
					filter: ['**/*', '!.yarn'],
				},
				{
					from: '../launcher-ui/build',
					to: './settings-ui',
					filter: ['**/*', '!*.map'],
				},
			],
		}

		// perform the electron build
		await electronBuilder.build({
			targets: electronBuilder.Platform.fromString(platformInfo.electronBuilderPlatform).createTarget(
				null,
				platformInfo.electronBuilderArch
			),
			config: options,
			projectDir: 'launcher',
			publish: 'never',
		})
	} finally {
		// undo the changes made
		await fs.writeFile(launcherPkgJsonPath, launcherPkgJsonStr)
	}

	// Ensure the node_modules was included, as that requires our patch to app-builder-lib to be applied
	const expectedPathGlob =
		platformInfo.runtimePlatform === 'darwin'
			? 'electron-output/*/Companion.app/Contents/Resources/node_modules'
			: 'electron-output/*/resources/node_modules'
	const nodeModulesDirs = await glob(expectedPathGlob, { onlyDirectories: true })
	if (nodeModulesDirs.length === 0) throw new Error('node_modules was not included in the electron build!')
} else {
	// TODO - populate dist with the rest of the bits
}

console.log('Packaging complete!')
