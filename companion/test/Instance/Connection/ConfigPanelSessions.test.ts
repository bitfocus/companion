import { EventEmitter } from 'node:events'
import { describe, expect, test, vi } from 'vitest'
import type { ConnectionChildHandlerApi } from '../../../lib/Instance/Connection/ChildHandlerApi.js'
import {
	ConnectionConfigPanelSessions,
	type ConfigPanelSessionsProcessManager,
} from '../../../lib/Instance/Connection/ConfigPanelSessions.js'
import type { InstanceProcessManagerEvents } from '../../../lib/Instance/ProcessManager.js'

function createChild() {
	return {
		startConfigPanelSession: vi.fn(),
		stopConfigPanelSession: vi.fn(),
	}
}

function setup() {
	const children = new Map<string, ReturnType<typeof createChild>>()
	const processManager: ConfigPanelSessionsProcessManager = Object.assign(
		new EventEmitter<InstanceProcessManagerEvents>(),
		{
			getConnectionChild: (id: string) => children.get(id) as unknown as ConnectionChildHandlerApi | undefined,
		}
	)

	const sessions = new ConnectionConfigPanelSessions(processManager)
	return { sessions, processManager, children }
}

describe('ConnectionConfigPanelSessions', () => {
	test('starts the session when a panel opens, and stops it when the last closes', () => {
		const { sessions, children } = setup()
		const child = createChild()
		children.set('conn1', child)

		const panelA = new AbortController()
		const panelB = new AbortController()
		sessions.open('conn1', panelA.signal)
		expect(child.startConfigPanelSession).toHaveBeenCalledTimes(1)

		// Asked again, which the child ignores while one runs, so that a session which failed to start is retried
		sessions.open('conn1', panelB.signal)
		expect(child.startConfigPanelSession).toHaveBeenCalledTimes(2)

		panelA.abort()
		expect(child.stopConfigPanelSession).toHaveBeenCalledTimes(0)

		panelB.abort()
		expect(child.stopConfigPanelSession).toHaveBeenCalledTimes(1)
	})

	test('counts the panels of each connection separately', () => {
		const { sessions, children } = setup()
		const child1 = createChild()
		const child2 = createChild()
		children.set('conn1', child1)
		children.set('conn2', child2)

		const panel1 = new AbortController()
		sessions.open('conn1', panel1.signal)
		sessions.open('conn2', new AbortController().signal)

		panel1.abort()
		expect(child1.stopConfigPanelSession).toHaveBeenCalledTimes(1)
		expect(child2.stopConfigPanelSession).toHaveBeenCalledTimes(0)
	})

	test('ignores a panel whose signal has already aborted', () => {
		const { sessions, children } = setup()
		const child = createChild()
		children.set('conn1', child)

		sessions.open('conn1', AbortSignal.abort())

		expect(child.startConfigPanelSession).toHaveBeenCalledTimes(0)
	})

	test('starts the session once the child is ready, when a panel opened before it was', () => {
		const { sessions, processManager, children } = setup()

		sessions.open('conn1', new AbortController().signal)

		const child = createChild()
		children.set('conn1', child)
		processManager.emit('childStateChange', 'conn1')

		expect(child.startConfigPanelSession).toHaveBeenCalledTimes(1)
	})

	test('starts a session on the new child when the connection restarts with a panel open', () => {
		const { sessions, processManager, children } = setup()
		const oldChild = createChild()
		children.set('conn1', oldChild)
		sessions.open('conn1', new AbortController().signal)

		// The old process stops, then the new one becomes ready
		children.delete('conn1')
		processManager.emit('childStateChange', 'conn1')
		const newChild = createChild()
		children.set('conn1', newChild)
		processManager.emit('childStateChange', 'conn1')

		expect(newChild.startConfigPanelSession).toHaveBeenCalledTimes(1)
		expect(oldChild.stopConfigPanelSession).toHaveBeenCalledTimes(0)
	})

	test('does not start a session for a child state change of a connection with no panel open', () => {
		const { sessions, processManager, children } = setup()
		const child = createChild()
		children.set('conn1', child)

		const panel = new AbortController()
		sessions.open('conn1', panel.signal)
		panel.abort()
		processManager.emit('childStateChange', 'conn1')
		processManager.emit('childStateChange', 'conn2')

		expect(child.startConfigPanelSession).toHaveBeenCalledTimes(1)
	})
})
