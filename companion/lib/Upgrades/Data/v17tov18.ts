import { convertV17ButtonStep } from '@companion-app/shared/Model/Export/ExportV18.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import type { DataStoreBase } from '../../Data/StoreBase.js'
import type { Logger } from '../../Log/Controller.js'
import type { DataUpgradeStep } from '../UpgradeData.js'

/**
 * Give an existing db the settings it had before each was added, where those differ from what a new config gets.
 * This used to be done by the user config on every load, while it could tell which settings were missing
 */
function migrateUserConfig(db: DataStoreBase<any>, logger: Logger): void {
	const mainTable = db.defaultTableView
	const userconfig: Record<string, any> | undefined = mainTable.get('userconfig')
	if (!userconfig || typeof userconfig !== 'object') return

	// Setup the ports to match how they used to be
	const legacyConfig: Record<string, any> = {
		detailed_data_collection: true,

		tcp_enabled: true,
		tcp_listen_port: 51234,

		udp_enabled: true,
		udp_listen_port: 51235,

		osc_enabled: true,
		osc_listen_port: 12321,

		emberplus_enabled: true,
	}

	// Only if none of these fields have been defined
	if (Object.keys(legacyConfig).every((key) => userconfig[key] === undefined)) {
		logger.info('Running one-time userconfig v2 upgrade')
		Object.assign(userconfig, legacyConfig)
	}

	// Preserve old behaviour
	if (userconfig.usb_hotplug === undefined) {
		userconfig.usb_hotplug = false
	}

	// Enable the legacy OSC, TCP and UDP apis if the service is enabled
	if (userconfig.osc_enabled && userconfig.osc_legacy_api_enabled === undefined) {
		userconfig.osc_legacy_api_enabled = true
	}
	if (userconfig.tcp_enabled && userconfig.tcp_legacy_api_enabled === undefined) {
		userconfig.tcp_legacy_api_enabled = true
	}
	if (userconfig.udp_enabled && userconfig.udp_legacy_api_enabled === undefined) {
		userconfig.udp_legacy_api_enabled = true
	}

	// Enable the http api (both modern and legacy)
	if (userconfig.http_api_enabled === undefined) {
		userconfig.http_api_enabled = true
		userconfig.http_legacy_api_enabled = true
	}

	mainTable.set('userconfig', userconfig)
}

/**
 * Store the cloud uuid as JSON, as every other row is, rather than as a raw string
 */
function migrateCloudUuid(db: DataStoreBase<any>): void {
	if (!db.tableExists('cloud')) return

	// Read it raw, as a uuid of only digits would parse as JSON. The column's numeric affinity also stores one as a number
	const row = db.store.prepare(`SELECT value FROM cloud WHERE id = 'uuid'`).get() as
		{ value: string | number } | undefined
	if (row === undefined) return

	// Already stored as JSON. A raw uuid or machine id can't be a JSON string, as it has no quotes
	if (typeof row.value === 'string' && row.value.startsWith('"')) return

	db.store.prepare(`UPDATE cloud SET value = ? WHERE id = 'uuid'`).run(JSON.stringify(String(row.value)))
}

/**
 * Drop a list of set properties from the step options which isn't a list, so that the set gets the default instead
 */
function withValidSetLists(step: any): any {
	const options = step?.options
	if (!options || typeof options !== 'object') return step ?? {}

	const { runWhileHeld, controlEventsDisabledSets, ...rest } = options
	return {
		...step,
		options: {
			...rest,
			...(Array.isArray(runWhileHeld) ? { runWhileHeld } : {}),
			...(Array.isArray(controlEventsDisabledSets) ? { controlEventsDisabledSets } : {}),
		},
	}
}

/**
 * Wrap the actions of each button action set in an object, with the properties of the set that were kept in lists on
 * the step options
 */
function migrateButtonActionSets(db: DataStoreBase<any>, logger: Logger): void {
	const controls = db.getTableView('controls')
	for (const [controlId, control] of Object.entries<any>(controls.all())) {
		if (!control?.steps || typeof control.steps !== 'object') continue

		try {
			let changed = false
			const steps: Record<string, any> = {}
			for (const [stepId, step] of Object.entries<any>(control.steps)) {
				// A step already converted has an object for its press set
				const pressSet = step?.action_sets?.down
				if (pressSet && typeof pressSet === 'object' && !Array.isArray(pressSet)) {
					steps[stepId] = step
				} else {
					steps[stepId] = convertV17ButtonStep(withValidSetLists(step))
					changed = true
				}
			}

			if (changed) controls.set(controlId, { ...control, steps })
		} catch (e) {
			// Left as it is, for the control store to repair when it is loaded
			logger.warn(`Unable to upgrade the action sets of control ${controlId}: ${stringifyError(e)}`)
		}
	}
}

export const convertDatabaseToV18: DataUpgradeStep = (logger, db): void => {
	if (!db.store) return

	migrateUserConfig(db, logger)
	migrateCloudUuid(db)
	migrateButtonActionSets(db, logger)
}
