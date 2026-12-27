import { describe, expect, it, vi } from 'vitest'
import { createTables } from '../../../lib/Data/Schema/v1.js'
import { DataStoreBase } from '../../../lib/Data/StoreBase.js'
import LogController from '../../../lib/Log/Controller.js'
import { convertDatabaseToV18 } from '../../../lib/Upgrades/Data/v17tov18.js'
import { setRawRow } from '../../utils/RawRows.js'

class DataDatabase extends DataStoreBase<any> {
	constructor() {
		super(':memory:', '', 'main', 'Data/Database', () => {})
		this.startSQLite()
	}
	protected create(): void {
		createTables(this.store, this.defaultTable, this.logger)
	}
	protected loadDefaults(): void {}
	protected migrateFileToSqlite(): void {}
}

describe('v17tov18 upgradeStartup', () => {
	const logger = LogController.createLogger('test-logger')

	/** Upgrade a config, checking that running the upgrade again changes nothing */
	function upgradeUserConfig(userconfig: Record<string, unknown> | undefined) {
		const db = new DataDatabase()
		if (userconfig) db.defaultTableView.set('userconfig', userconfig)
		convertDatabaseToV18(logger, db)
		const upgraded = db.defaultTableView.get('userconfig')

		convertDatabaseToV18(logger, db)
		expect(db.defaultTableView.get('userconfig')).toEqual(upgraded)

		return upgraded
	}

	describe('userconfig', () => {
		it('keeps the old services and behaviour of a config without any service setting', () => {
			expect(upgradeUserConfig({ setup_wizard: 22 })).toEqual({
				setup_wizard: 22,

				// The legacy services are kept enabled with their old ports
				detailed_data_collection: true,
				tcp_enabled: true,
				tcp_listen_port: 51234,
				udp_enabled: true,
				udp_listen_port: 51235,
				osc_enabled: true,
				osc_listen_port: 12321,
				emberplus_enabled: true,

				// Old behaviour is preserved
				usb_hotplug: false,
				osc_legacy_api_enabled: true,
				tcp_legacy_api_enabled: true,
				udp_legacy_api_enabled: true,
				http_api_enabled: true,
				http_legacy_api_enabled: true,
			})
		})

		it('only fills in the settings missing from a config with any service setting', () => {
			expect(upgradeUserConfig({ setup_wizard: 22, osc_enabled: false, tcp_enabled: true })).toEqual({
				setup_wizard: 22,
				osc_enabled: false,
				tcp_enabled: true,
				usb_hotplug: false,
				tcp_legacy_api_enabled: true,
				http_api_enabled: true,
				http_legacy_api_enabled: true,
			})
		})

		it('changes nothing in a config that has every setting', () => {
			const userconfig = {
				usb_hotplug: true,
				tcp_enabled: true,
				tcp_legacy_api_enabled: false,
				http_api_enabled: false,
				http_legacy_api_enabled: false,
			}
			expect(upgradeUserConfig(userconfig)).toEqual(userconfig)
		})

		it('does nothing without a config', () => {
			expect(upgradeUserConfig(undefined)).toBeUndefined()
		})
	})

	describe('cloud uuid', () => {
		it.each([
			['a uuid', '6c1d3c1a-6f5e-4c36-9d5a-1f2b3c4d5e6f'],
			['a machine id of only digits, which would parse as a number', '1234567890'],
		])('stores %s as JSON, leaving the other rows alone', (_name, uuid) => {
			const db = new DataDatabase()
			const cloud = db.getTableView('cloud')
			setRawRow(db.store, 'cloud', 'uuid', uuid)
			cloud.set('auth', { token: 'abc' })

			convertDatabaseToV18(logger, db)
			expect(cloud.get('uuid')).toBe(uuid)
			expect(cloud.get('auth')).toEqual({ token: 'abc' })

			// Running again changes nothing
			convertDatabaseToV18(logger, db)
			expect(cloud.get('uuid')).toBe(uuid)
		})

		it('does nothing without a uuid, or a cloud table', () => {
			const db = new DataDatabase()
			convertDatabaseToV18(logger, db)
			expect(db.tableExists('cloud')).toBe(false)

			const cloud = db.getTableView('cloud')
			convertDatabaseToV18(logger, db)
			expect(cloud.all()).toEqual({})
		})
	})

	describe('button action sets', () => {
		const action = { type: 'action', id: 'a1', definitionId: 'send', connectionId: 'conn1', options: {} }

		/** Upgrade the controls, checking that running the upgrade again changes nothing */
		function upgradeControls(rows: Record<string, unknown>) {
			const db = new DataDatabase()
			const controls = db.getTableView('controls')
			for (const [id, row] of Object.entries(rows)) controls.set(id, row)

			convertDatabaseToV18(logger, db)
			const upgraded = controls.all()

			convertDatabaseToV18(logger, db)
			expect(controls.all()).toEqual(upgraded)

			return upgraded
		}

		it('moves the properties of each set from the step options into the set', () => {
			const upgraded = upgradeControls({
				'bank:a': {
					type: 'button-layered',
					options: { rotaryActions: true },
					steps: {
						'0': {
							action_sets: {
								down: [action],
								up: [],
								rotate_left: [action],
								rotate_right: [],
								500: [action],
								1000: [],
							},
							options: { name: 'Intro', runWhileHeld: [500], controlEventsDisabledSets: ['up', 1000] },
						},
						'1': { action_sets: { down: [], up: [action] }, options: { runWhileHeld: [] } },
					},
				},
			})

			expect(upgraded['bank:a']).toEqual({
				type: 'button-layered',
				options: { rotaryActions: true },
				steps: {
					'0': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: false, actions: [] },
							rotate_left: { type: 'rotate', executionMode: 'concurrent', actions: [action] },
							rotate_right: { type: 'rotate', executionMode: 'concurrent', actions: [] },
							500: {
								type: 'duration',
								executionMode: 'concurrent',
								runWhileHeld: true,
								controlEvents: true,
								actions: [action],
							},
							1000: {
								type: 'duration',
								executionMode: 'concurrent',
								runWhileHeld: false,
								controlEvents: false,
								actions: [],
							},
						},
						options: { name: 'Intro' },
					},
					'1': {
						action_sets: {
							down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
							up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [action] },
						},
						options: {},
					},
				},
			})
		})

		it('converts the cached steps of a preset reference', () => {
			const upgraded = upgradeControls({
				'bank:b': {
					type: 'preset-reference',
					steps: { '0': { action_sets: { down: [action], up: [] }, options: { runWhileHeld: [] } } },
				},
			})

			expect(upgraded['bank:b'].steps['0'].action_sets.down).toEqual({
				type: 'press',
				executionMode: 'concurrent',
				controlEvents: true,
				actions: [action],
			})
		})

		it('gives a step without any sets empty press and release sets', () => {
			const upgraded = upgradeControls({ 'bank:c': { type: 'button-layered', steps: { '0': {} } } })

			expect(upgraded['bank:c'].steps['0']).toEqual({
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
				},
				options: {},
			})
		})

		it('drops a malformed property of the step options, keeping the step', () => {
			const upgraded = upgradeControls({
				'bank:e': {
					type: 'button-layered',
					steps: {
						'0': {
							action_sets: { down: [action], up: [], 500: [action] },
							options: { name: 'Bad', runWhileHeld: null, controlEventsDisabledSets: null },
						},
					},
				},
				'bank:i': {
					type: 'button-layered',
					steps: { '0': { action_sets: { down: [action], up: [] }, options: { name: null } } },
				},
				'bank:f': {
					type: 'button-layered',
					steps: {
						'0': {
							action_sets: { down: [], up: [], 500: [action] },
							options: { runWhileHeld: [500], controlEventsDisabledSets: ['down'] },
						},
					},
				},
			})

			expect(upgraded['bank:e'].steps['0']).toEqual({
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					500: {
						type: 'duration',
						executionMode: 'concurrent',
						runWhileHeld: false,
						controlEvents: true,
						actions: [action],
					},
				},
				options: { name: 'Bad' },
			})
			expect(upgraded['bank:i'].steps['0']).toEqual({
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
				},
				options: {},
			})
			expect(upgraded['bank:f'].steps['0']).toEqual({
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: false, actions: [] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					500: {
						type: 'duration',
						executionMode: 'concurrent',
						runWhileHeld: true,
						controlEvents: true,
						actions: [action],
					},
				},
				options: {},
			})
		})

		it('keeps an action it does not recognise, for the control store to repair', () => {
			const brokenAction = { type: 'action', id: 'a2' }
			const upgraded = upgradeControls({
				'bank:g': { type: 'button-layered', steps: { '0': { action_sets: { down: [brokenAction] } } } },
			})

			expect(upgraded['bank:g'].steps['0'].action_sets.down).toEqual({
				type: 'press',
				executionMode: 'concurrent',
				controlEvents: true,
				actions: [brokenAction],
			})
		})

		it('empties a step in neither shape, keeping the other steps', () => {
			const secretAction = { ...action, options: { password: 'hunter2' } }
			const warn = vi.spyOn(logger, 'warn')
			const upgraded = upgradeControls({
				'bank:h': {
					type: 'button-layered',
					steps: {
						'0': { action_sets: { down: [action], up: [] } },
						'1': { action_sets: { down: { type: 'press', controlEvents: true, actions: [] }, up: [secretAction] } },
					},
				},
			})

			// The warning says what was wrong, without the stored actions
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('Emptied step 1 of control bank:h'))
			expect(warn.mock.calls.join()).not.toContain('hunter2')

			expect(upgraded['bank:h'].steps).toEqual({
				'0': {
					action_sets: {
						down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [action] },
						up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					},
					options: {},
				},
				'1': {
					action_sets: {
						down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
						up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					},
					options: {},
				},
			})
		})

		it('leaves the controls without steps alone', () => {
			const trigger = { type: 'trigger', options: { name: 'T' }, actions: [action] }
			const pageUp = { type: 'pageup' }

			expect(upgradeControls({ 'trigger:t': trigger, 'bank:d': pageUp })).toEqual({
				'trigger:t': trigger,
				'bank:d': pageUp,
			})
		})
	})
})
