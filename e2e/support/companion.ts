import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

export interface CompanionServer {
	readonly url: string
	readonly port: number
	readonly configDir: string
	stop(): Promise<void>
}

const READY_MARKER = 'COMPANION_READY '

/**
 * Launch a real Companion application (via the integration-test fixture) as a child process,
 * resolving once its http server is listening.
 * The app's output is written to `logFile` rather than the console, so it doesn't bury the test output. Set
 * `E2E_APP_LOGS=1` to also print it.
 * @param scenario A module (relative to the repository root) whose `seed(app)` builds what the tests need before the
 * app is reported ready, or null for an empty app
 * @param logFile Where to write the app's output
 */
export async function launchCompanion(scenario: string | null, logFile: string): Promise<CompanionServer> {
	const repoRoot = path.join(import.meta.dirname, '../..')

	fs.mkdirSync(path.dirname(logFile), { recursive: true })
	const log = fs.createWriteStream(logFile)
	const echoLogs = !!process.env.E2E_APP_LOGS

	const child: ChildProcess = spawn(
		process.execPath,
		[
			'--conditions=companion:source',
			'--import',
			'tsx',
			path.join(import.meta.dirname, 'launch-app.mts'),
			...(scenario ? ['--scenario', scenario] : []),
		],
		{
			cwd: repoRoot,
			stdio: ['ignore', 'pipe', 'pipe'],
		}
	)

	child.stderr!.pipe(log, { end: false })
	if (echoLogs) child.stderr!.pipe(process.stderr)
	child.once('close', () => log.end())

	let ready: { port: number; configDir: string }
	try {
		ready = await new Promise<{ port: number; configDir: string }>((resolve, reject) => {
			const timeout = setTimeout(() => reject(new Error('Timed out waiting for companion to start')), 60_000)

			const rl = readline.createInterface({ input: child.stdout! })
			rl.on('line', (line) => {
				if (line.startsWith(READY_MARKER)) {
					clearTimeout(timeout)
					resolve(JSON.parse(line.slice(READY_MARKER.length)))
				} else {
					log.write(line + '\n')
					if (echoLogs && line.trim()) console.log(`[companion] ${line}`)
				}
			})

			child.on('exit', (code) => {
				clearTimeout(timeout)
				reject(new Error(`Companion exited before becoming ready (code ${code})`))
			})
			child.on('error', (err) => {
				clearTimeout(timeout)
				reject(err)
			})
		})
	} catch (error) {
		// Startup failed (timeout/spawn error), so no CompanionServer is returned and nobody can call
		// stop() - make sure we don't leak the child and keep the Playwright worker alive
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
		console.error(`Companion failed to start, its output is in ${logFile}`)
		throw error
	}

	return {
		url: `http://127.0.0.1:${ready.port}`,
		port: ready.port,
		configDir: ready.configDir,

		async stop() {
			if (child.exitCode !== null) return

			const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
			child.kill('SIGTERM')

			// Give the graceful shutdown a chance before force-killing
			const timeout = setTimeout(() => child.kill('SIGKILL'), 15_000)
			await exited
			clearTimeout(timeout)
		},
	}
}
