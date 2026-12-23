import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { OscMetaArgument } from '@companion-app/osc'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import type { DataUserConfig } from '../../lib/Data/UserConfig.js'
import { rgb } from '../../lib/Resources/Util.js'
import { ServiceOscApi } from '../../lib/Service/OscApi.js'
import type { ServiceApi, ServiceApiControl } from '../../lib/Service/ServiceApi.js'

const mockOptions = {
	fallbackMockImplementation: () => {
		throw new Error('not mocked')
	},
}

describe('OscApi', () => {
	function createService() {
		const serviceApi = mockDeep<ServiceApi>(mockOptions)
		const userconfig = mockDeep<DataUserConfig>(mockOptions)

		const service = new ServiceOscApi(serviceApi, userconfig)
		const router = service.router

		return {
			serviceApi,
			userconfig,
			router,
			service,
			// logger,
		}
	}

	describe('surfaces', () => {
		describe('rescan', () => {
			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.triggerRescanForSurfaces.mockResolvedValue(undefined)

				// Perform the request
				await router.processMessage('/surfaces/rescan')

				expect(serviceApi.triggerRescanForSurfaces).toHaveBeenCalledTimes(1)
			})

			test('failed', async () => {
				const { router, serviceApi } = createService()
				serviceApi.triggerRescanForSurfaces.mockRejectedValue('internal error')

				// Perform the request
				await router.processMessage('/surfaces/rescan')

				expect(serviceApi.triggerRescanForSurfaces).toHaveBeenCalledTimes(1)
			})
		})
	})

	describe('custom-variable', () => {
		describe('set value', () => {
			test('no value', async () => {
				const { router } = createService()

				// Perform the request
				await router.processMessage('/custom-variable/my-var-name/value', { args: [] })
			})

			test('ok from query', async () => {
				const { router, serviceApi } = createService()

				const mockFn = serviceApi.setCustomVariableValue
				mockFn.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/custom-variable/my-var-name/value', {
					args: [
						{
							value: '123',
						},
					],
				})

				expect(mockFn).toHaveBeenCalledTimes(1)
				expect(mockFn).toHaveBeenCalledWith('my-var-name', '123')
			})

			test('ok from body', async () => {
				const { router, serviceApi } = createService()

				const mockFn = serviceApi.setCustomVariableValue
				mockFn.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/custom-variable/my-var-name/value', {
					args: [
						{
							value: 'def',
						},
					],
				})

				expect(mockFn).toHaveBeenCalledTimes(1)
				expect(mockFn).toHaveBeenCalledWith('my-var-name', 'def')
			})

			test('unknown name', async () => {
				const { router, serviceApi } = createService()

				const mockFn = serviceApi.setCustomVariableValue
				mockFn.mockReturnValue('Unknown name')

				// Perform the request
				await router.processMessage('/custom-variable/my-var-name/value', {
					args: [
						{
							value: 'def',
						},
					],
				})

				expect(mockFn).toHaveBeenCalledTimes(1)
				expect(mockFn).toHaveBeenCalledWith('my-var-name', 'def')
			})

			test('a string, number or boolean', async () => {
				const { router, serviceApi } = createService()
				const mockFn = serviceApi.setCustomVariableValue
				mockFn.mockReturnValue(null)

				for (const value of ['abc', 12.5, true]) {
					await router.processMessage('/custom-variable/my-var-name/value', { args: [{ value }] })
					expect(mockFn).toHaveBeenLastCalledWith('my-var-name', value)
				}
			})

			test('ignores a value that is not a string, number or boolean', async () => {
				const { router, serviceApi } = createService()
				const mockFn = serviceApi.setCustomVariableValue

				// A blob, a 64-bit integer, a time tag, a colour and nil, as @companion-app/osc decodes them
				for (const value of [
					new Uint8Array([1, 2]),
					5n,
					{ raw: [1, 2], native: 0 },
					{ r: 1, g: 2, b: 3, a: 1 },
					null,
				]) {
					await router.processMessage('/custom-variable/my-var-name/value', { args: [{ value }] as any })
				}

				expect(mockFn).not.toHaveBeenCalled()
			})
		})
	})

	describe('controls by location', () => {
		describe('down', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/down')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.getControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/down')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), true, 'osc')
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1a/2/3/down')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2a/3/down')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3a/down')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})
		})

		describe('up', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/up')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.getControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/up')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), false, 'osc')
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1a/2/3/up')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2a/3/up')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3a/up')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})
		})

		describe('press', () => {
			beforeEach(() => {
				vi.useFakeTimers()
			})

			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/press')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/press')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), true, 'osc')

				vi.advanceTimersByTime(100)

				expect(serviceApi.pressControl).toHaveBeenCalledTimes(2)
				expect(serviceApi.pressControl).toHaveBeenLastCalledWith(CreateBankControlId('control123'), false, 'osc')
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1a/2/3/press')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2a/3/press')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.pressControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3a/press')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})
		})

		describe('rotate left', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/rotate-left')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/rotate-left')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.rotateControl).toHaveBeenCalledWith(CreateBankControlId('control123'), -1, 'osc')
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1a/2/3/rotate-left')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2a/3/rotate-left')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3a/rotate-left')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})
		})

		describe('rotate right', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/rotate-right')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/rotate-right')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.rotateControl).toHaveBeenCalledWith(CreateBankControlId('control123'), 1, 'osc')
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1a/2/3/rotate-right')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2a/3/rotate-right')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)
				serviceApi.rotateControl.mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3a/rotate-right')

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
				expect(serviceApi.rotateControl).toHaveBeenCalledTimes(0)
			})
		})

		describe('set step', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/step', { args: [{ value: 2 }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(serviceApi.getControl).toHaveBeenCalledTimes(0)
			})

			test('no payload', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('test'))

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/step', { args: [] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(0)
				expect(serviceApi.getControl).toHaveBeenCalledTimes(0)
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)
				mockControl.setCurrentStep = vi.fn<(step: number) => boolean>().mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/step', { args: [{ value: 2 }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(mockControl.setCurrentStep).toHaveBeenCalledTimes(1)
				expect(mockControl.setCurrentStep).toHaveBeenCalledWith(2)
			})

			test('string step', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('control123'))

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)
				mockControl.setCurrentStep = vi.fn<(step: number) => boolean>().mockReturnValue(true)

				// Perform the request
				await router.processMessage('/location/1/2/3/step', { args: [{ value: '4' }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
				expect(mockControl.setCurrentStep).toHaveBeenCalledTimes(1)
				expect(mockControl.setCurrentStep).toHaveBeenCalledWith(4)
			})

			test('bad page', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1a/2/3/step', { args: [{ value: 2 }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: NaN,
					row: 2,
					column: 3,
				})
			})

			test('bad row', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2a/3/step', { args: [{ value: 2 }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: NaN,
					column: 3,
				})
			})

			test('bad column', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				const mockControl = mock<ServiceApiControl>({}, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3a/step', { args: [{ value: 2 }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: NaN,
				})
			})
		})

		describe('set style: text', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/text', { args: [{ value: 'abc' }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
			})

			test('ok', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('abc'))

				const mockControl = mock<ServiceApiControl>(
					{
						setStyleFields: vi.fn(),
					},
					mockOptions
				)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/text', { args: [{ value: 'def' }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})

				expect(serviceApi.getControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControl).toHaveBeenCalledWith(CreateBankControlId('abc'))

				expect(mockControl.setStyleFields).toHaveBeenCalledTimes(1)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ text: 'def' })
			})

			test('ignores a value that is not text', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('abc'))

				const mockControl = mock<ServiceApiControl>({ setStyleFields: vi.fn() }, mockOptions)
				serviceApi.getControl.mockReturnValue(mockControl)

				await router.processMessage('/location/1/2/3/style/text', { args: [{ type: 'b', value: new Uint8Array([1]) }] })

				expect(mockControl.setStyleFields).not.toHaveBeenCalled()
			})
		})

		describe('set style: color', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/color', { args: [{ value: 'abc' }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
			})

			async function runColor(args: OscMetaArgument[], expected: number | false) {
				expect(expected).toBeTypeOf('number') // just to satisfy TS that expected is the right type for the mock call

				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('abc'))

				const mockControl = mock<ServiceApiControl>(
					{
						setStyleFields: vi.fn(),
					},
					mockOptions
				)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/color', { args })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})

				expect(serviceApi.getControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControl).toHaveBeenCalledWith(CreateBankControlId('abc'))

				expect(mockControl.setStyleFields).toHaveBeenCalledTimes(1)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ color: expected })
			}

			test('ok hex', async () => {
				await runColor([{ type: 's', value: '#abcdef' }], rgb('ab', 'cd', 'ef', 16))
			})

			test('ok separate', async () => {
				await runColor(
					[
						{ type: 'i', value: 5 },
						{ type: 'i', value: 8 },
						{ type: 'i', value: 11 },
					],
					rgb(5, 8, 11)
				)
			})

			test('ok css', async () => {
				await runColor([{ type: 's', value: 'rgb(1,4,5)' }], rgb(1, 4, 5))
			})

			test('ok osc colour', async () => {
				await runColor([{ type: 'r', value: { r: 10, g: 20, b: 30, a: 1 } }], rgb(10, 20, 30))
			})
		})

		describe('set style: bgcolor', () => {
			test('no control', async () => {
				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(null)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/bgcolor', { args: [{ value: 'abc' }] })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})
			})

			async function runColor(args: OscMetaArgument[], expected: number | false) {
				expect(expected).toBeTypeOf('number') // just to satisfy TS that expected is the right type for the mock call

				const { router, serviceApi } = createService()
				serviceApi.getControlIdAt.mockReturnValue(CreateBankControlId('abc'))

				const mockControl = mock<ServiceApiControl>(
					{
						setStyleFields: vi.fn(),
					},
					mockOptions
				)
				serviceApi.getControl.mockReturnValue(mockControl)

				// Perform the request
				await router.processMessage('/location/1/2/3/style/bgcolor', { args })

				expect(serviceApi.getControlIdAt).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControlIdAt).toHaveBeenCalledWith({
					pageNumber: 1,
					row: 2,
					column: 3,
				})

				expect(serviceApi.getControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.getControl).toHaveBeenCalledWith(CreateBankControlId('abc'))

				expect(mockControl.setStyleFields).toHaveBeenCalledTimes(1)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ bgcolor: expected })
			}

			test('ok hex', async () => {
				await runColor([{ type: 's', value: '#abcdef' }], rgb('ab', 'cd', 'ef', 16))
			})

			test('ok separate', async () => {
				await runColor(
					[
						{ type: 'i', value: 5 },
						{ type: 'i', value: 8 },
						{ type: 'i', value: 11 },
					],
					rgb(5, 8, 11)
				)
			})

			test('ok css', async () => {
				await runColor([{ type: 's', value: 'rgb(1,4,5)' }], rgb(1, 4, 5))
			})

			test('ok osc colour', async () => {
				await runColor([{ type: 'r', value: { r: 10, g: 20, b: 30, a: 1 } }], rgb(10, 20, 30))
			})
		})
	})

	describe('legacy', () => {
		function createLegacyService() {
			const ctx = createService()
			ctx.userconfig.getKey.mockReturnValue(true)
			return ctx
		}

		test('disabled', async () => {
			const { router, serviceApi, userconfig } = createService()
			userconfig.getKey.mockReturnValue(false)

			await router.processMessage('/press/bank/1/2', { args: [] })
			await router.processMessage('/rescan', { args: [] })

			expect(userconfig.getKey).toHaveBeenCalledWith('osc_legacy_api_enabled')
			expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledTimes(0)
			expect(serviceApi.triggerRescanForSurfaces).toHaveBeenCalledTimes(0)
		})

		describe('press bank', () => {
			beforeEach(() => {
				vi.useFakeTimers()
			})

			test('trigger', async () => {
				const { router, serviceApi } = createLegacyService()
				serviceApi.getControlIdAtOldBankIndex.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				await router.processMessage('/press/bank/1/2', { args: [] })

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledWith(1, 2)
				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), true, 'osc')

				vi.advanceTimersByTime(100)

				expect(serviceApi.pressControl).toHaveBeenCalledTimes(2)
				expect(serviceApi.pressControl).toHaveBeenLastCalledWith(CreateBankControlId('control123'), false, 'osc')
			})

			test('down', async () => {
				const { router, serviceApi } = createLegacyService()
				serviceApi.getControlIdAtOldBankIndex.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				await router.processMessage('/press/bank/1/2', { args: [{ type: 'i', value: 1 }] })

				vi.advanceTimersByTime(100)

				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), true, 'osc')
			})

			test('up', async () => {
				const { router, serviceApi } = createLegacyService()
				serviceApi.getControlIdAtOldBankIndex.mockReturnValue(CreateBankControlId('control123'))
				serviceApi.pressControl.mockReturnValue(true)

				await router.processMessage('/press/bank/1/2', { args: [{ type: 'i', value: 0 }] })

				vi.advanceTimersByTime(100)

				expect(serviceApi.pressControl).toHaveBeenCalledTimes(1)
				expect(serviceApi.pressControl).toHaveBeenCalledWith(CreateBankControlId('control123'), false, 'osc')
			})

			test('no control', async () => {
				const { router, serviceApi } = createLegacyService()
				serviceApi.getControlIdAtOldBankIndex.mockReturnValue(null)

				await router.processMessage('/press/bank/1/2', { args: [] })

				expect(serviceApi.pressControl).toHaveBeenCalledTimes(0)
			})

			test('trailing slash', async () => {
				const { router, serviceApi } = createLegacyService()
				serviceApi.getControlIdAtOldBankIndex.mockReturnValue(null)

				await router.processMessage('/press/bank/1/2/', { args: [] })

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledWith(1, 2)
			})

			test('extra segment', async () => {
				const { router, serviceApi } = createLegacyService()

				await router.processMessage('/press/bank/1/2/3', { args: [] })

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledTimes(0)
			})
		})

		describe('style', () => {
			function setupControl() {
				const ctx = createLegacyService()
				ctx.serviceApi.getControlIdAtOldBankIndex.mockReturnValue(CreateBankControlId('control123'))

				const mockControl = mock<ServiceApiControl>({ setStyleFields: vi.fn() }, mockOptions)
				ctx.serviceApi.getControl.mockReturnValue(mockControl)

				return { ...ctx, mockControl }
			}

			test('bgcolor', async () => {
				const { router, serviceApi, mockControl } = setupControl()

				await router.processMessage('/style/bgcolor/1/2', {
					args: [
						{ type: 'i', value: 255 },
						{ type: 'i', value: 0 },
						{ type: 'i', value: 128 },
					],
				})

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledWith(1, 2)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ bgcolor: rgb(255, 0, 128) })
			})

			test('color', async () => {
				const { router, serviceApi, mockControl } = setupControl()

				await router.processMessage('/style/color/1/2', {
					args: [
						{ type: 'i', value: 0 },
						{ type: 'i', value: 255 },
						{ type: 'i', value: 128 },
					],
				})

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledWith(1, 2)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ color: rgb(0, 255, 128) })
			})

			test('color missing args', async () => {
				const { router, mockControl } = setupControl()

				await router.processMessage('/style/color/1/2', { args: [{ type: 'i', value: 0 }] })

				expect(mockControl.setStyleFields).toHaveBeenCalledTimes(0)
			})

			test('text', async () => {
				const { router, serviceApi, mockControl } = setupControl()

				await router.processMessage('/style/text/1/2', { args: [{ type: 's', value: 'hello' }] })

				expect(serviceApi.getControlIdAtOldBankIndex).toHaveBeenCalledWith(1, 2)
				expect(mockControl.setStyleFields).toHaveBeenCalledWith({ text: 'hello' })
			})
		})

		test('rescan', async () => {
			const { router, serviceApi } = createLegacyService()
			serviceApi.triggerRescanForSurfaces.mockResolvedValue(undefined)

			await router.processMessage('/rescan', { args: [] })

			expect(serviceApi.triggerRescanForSurfaces).toHaveBeenCalledTimes(1)
		})
	})
})
