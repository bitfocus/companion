import { describe, expect, it } from 'vitest'
import type { ClientEditInstanceConfigState } from '@companion-app/shared/Model/Common.js'
import type { ClientInstanceConfigBase } from '@companion-app/shared/Model/Instance.js'
import type { InstanceEditPanelService } from '../InstanceEditPanelService.js'
import { InstanceEditPanelStore } from '../InstanceEditPanelStore.js'

function makeStore() {
	const service = {} as InstanceEditPanelService<ClientInstanceConfigBase>
	const instanceInfo = { label: 'cam1', enabled: true } as ClientInstanceConfigBase
	const store = new InstanceEditPanelStore(service, instanceInfo)

	const state: ClientEditInstanceConfigState = {
		type: 'config',
		fields: [
			{ id: 'poll', type: 'number', label: 'Polling', default: 100, min: 0, max: 1000 },
			{ id: 'password', type: 'secret-text', label: 'Password', default: '' },
		] as any,
		useNewLayout: false,
		config: { poll: 100 },
		secrets: { password: 'hunter2' },
	}
	store.applyState(state)
	return store
}

describe('InstanceEditPanelStore', () => {
	it('is no longer dirty when a field is put back to its saved value', () => {
		const store = makeStore()

		store.setConfigValue('poll', 101)
		expect(store.isDirty()).toBe(true)

		store.setConfigValue('poll', 100)
		expect(store.isDirty()).toBe(false)
	})

	it('does the same for secrets and the label', () => {
		const store = makeStore()

		store.setConfigValue('password', 'changed')
		store.setLabelValue('cam2')
		expect(store.isDirty()).toBe(true)

		store.setConfigValue('password', 'hunter2')
		expect(store.isDirty()).toBe(true)
		store.setLabelValue('cam1')
		expect(store.isDirty()).toBe(false)
	})

	it('discards changes back to the saved values', () => {
		const store = makeStore()

		store.setConfigValue('poll', 250)
		store.setConfigValue('password', 'changed')
		store.setLabelValue('cam2')
		store.discardChanges()

		expect(store.isDirty()).toBe(false)
		expect(store.labelValue).toBe('cam1')
		expect(store.configAndSecrets?.config).toEqual({ poll: 100 })
		expect(store.configAndSecrets?.secrets).toEqual({ password: 'hunter2' })
	})

	it('compares edits made after a save with the saved values, before the subscription catches up', () => {
		const store = makeStore()

		store.setConfigValue('poll', 101)
		store.markSaved({ config: { poll: 101 }, secrets: null })

		store.setConfigValue('poll', 100)
		expect(store.isDirty()).toBe(true)

		store.setConfigValue('poll', 101)
		expect(store.isDirty()).toBe(false)
	})

	it('discards back to the last save, before the subscription catches up', () => {
		const store = makeStore()

		store.setConfigValue('poll', 101)
		store.markSaved({ config: { poll: 101 }, secrets: null })
		store.setConfigValue('poll', 250)
		store.discardChanges()

		expect(store.configAndSecrets?.config).toEqual({ poll: 101 })
	})

	it('keeps an edit made while saving dirty, and discards back to what was sent', () => {
		const store = makeStore()

		store.setConfigValue('poll', 101)
		const submitted = { config: store.configAndSecrets!.config, secrets: store.configAndSecrets!.secrets }
		store.setConfigValue('poll', 250)
		store.markSaved(submitted)

		expect(store.isDirty()).toBe(true)

		store.discardChanges()
		expect(store.configAndSecrets?.config).toEqual({ poll: 101 })
		expect(store.isDirty()).toBe(false)
	})
})
