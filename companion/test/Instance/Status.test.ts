import { describe, expect, it, vi } from 'vitest'
import { InstanceStatus } from '../../lib/Instance/Status.js'

describe('InstanceStatus', () => {
	it('maps a level to its category and label', () => {
		const status = new InstanceStatus()

		status.updateInstanceStatus('conn1', 'ok', null)
		expect(status.getInstanceStatus('conn1')).toEqual({ category: 'good', level: 'ok', message: null })

		status.updateInstanceStatus('conn1', 'connection_failure', 'refused')
		expect(status.getInstanceStatus('conn1')).toEqual({
			category: 'error',
			level: 'Connection Failure',
			message: 'refused',
		})
	})

	it('only emits a change when the status changes', () => {
		const status = new InstanceStatus()
		const uiChange = vi.fn()
		status.on('uiChange', uiChange)

		status.updateInstanceStatus('conn1', 'ok', null)
		status.updateInstanceStatus('conn1', 'ok', null)

		expect(uiChange).toHaveBeenCalledTimes(1)
	})

	describe('error override', () => {
		const override = { level: 'Certificate not trusted', message: '10.0.0.1:443: self-signed' }

		it('hides the reported status until it is cleared', () => {
			const status = new InstanceStatus()
			status.updateInstanceStatus('conn1', 'ok', null)

			status.setErrorOverride('conn1', override)
			expect(status.getInstanceStatus('conn1')).toEqual({ category: 'error', ...override })

			// The module carries on reporting, which is shown once the override is cleared
			status.updateInstanceStatus('conn1', 'connecting', null)
			expect(status.getInstanceStatus('conn1')).toEqual({ category: 'error', ...override })

			status.setErrorOverride('conn1', null)
			expect(status.getInstanceStatus('conn1')).toEqual({ category: 'error', level: 'Connecting', message: null })
		})

		it('does nothing when clearing an override which is not set', () => {
			const status = new InstanceStatus()
			const uiChange = vi.fn()
			status.on('uiChange', uiChange)

			status.setErrorOverride('conn1', null)

			expect(uiChange).not.toHaveBeenCalled()
			expect(status.getInstanceStatus('conn1')).toBeUndefined()
		})

		it('removes the status when cleared before the instance reported one', () => {
			const status = new InstanceStatus()
			const uiChange = vi.fn()
			status.on('uiChange', uiChange)

			status.setErrorOverride('conn1', override)
			status.setErrorOverride('conn1', null)

			expect(status.getInstanceStatus('conn1')).toBeUndefined()
			expect(uiChange).toHaveBeenLastCalledWith({ type: 'remove', instanceId: 'conn1' })
		})

		it('is forgotten with the instance', () => {
			const status = new InstanceStatus()
			status.setErrorOverride('conn1', override)

			status.forgetInstanceStatus('conn1')
			status.updateInstanceStatus('conn1', 'ok', null)

			expect(status.getInstanceStatus('conn1')).toEqual({ category: 'good', level: 'ok', message: null })
		})
	})
})
