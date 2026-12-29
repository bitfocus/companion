import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientBonjourService } from '@companion-app/shared/Model/Common.js'
import type { BonjourDeviceFieldOptions, BonjourDeviceValue } from '../BonjourDeviceChoices.js'
import { BonjourDeviceInputField } from '../BonjourDeviceInputField.js'
import { MenuPortalContext } from '../MenuPortalContext.js'

// Must be created with vi.hoisted so it is accessible inside vi.mock factories,
// which are also hoisted and therefore run before import statements.
type BonjourCbs = { onStarted?: () => void; onData?: (d: unknown) => void }
const bonjourMock = vi.hoisted(() => {
	let cbs: BonjourCbs = {}
	let lastInput: unknown
	return {
		capture: (input: unknown, incoming: BonjourCbs) => {
			lastInput = input
			cbs = incoming
			return {} as never
		},
		start: () => cbs.onStarted?.(),
		emit: (data: unknown) => cbs.onData?.(data),
		getLastInput: () => lastInput,
		reset: () => {
			cbs = {}
			lastInput = undefined
		},
	}
})

vi.mock('@trpc/tanstack-react-query', () => ({ useSubscription: vi.fn() }))

vi.mock('~/Resources/TRPC.js', () => ({
	trpc: {
		bonjour: {
			watchQuery: {
				subscriptionOptions: (input: unknown, callbacks: BonjourCbs) => bonjourMock.capture(input, callbacks),
			},
		},
	},
}))

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

beforeEach(() => {
	bonjourMock.reset()
})

function makeService(
	name: string,
	fqdn: string,
	addresses: string[],
	port: number,
	extra: Partial<ClientBonjourService> = {}
): ClientBonjourService {
	return {
		name,
		fqdn,
		addresses,
		port,
		subId: fqdn,
		hostname: 'device.local',
		type: 'test',
		protocol: 'tcp',
		queryIndex: 0,
		txt: {},
		...extra,
	}
}

const ADDRESS_OPTIONS: BonjourDeviceFieldOptions = {
	valueFormat: 'address',
	identityExpression: undefined,
	labelExpression: undefined,
}

function ControlledField({
	initialValue,
	onSetValue,
	connectionId = 'conn1',
	queryId = 'query1',
	options,
}: {
	initialValue: BonjourDeviceValue
	onSetValue?: (v: BonjourDeviceValue) => void
	connectionId?: string
	queryId?: string
	options: BonjourDeviceFieldOptions
}) {
	const [value, setValue] = useState<BonjourDeviceValue>(initialValue)
	return (
		<MenuPortalContext.Provider value={document.body}>
			<BonjourDeviceInputField
				id={undefined}
				value={value}
				setValue={(v) => {
					setValue(v)
					onSetValue?.(v)
				}}
				source={{ type: 'connection', connectionId, queryId }}
				options={options}
			/>
		</MenuPortalContext.Provider>
	)
}

function renderField({
	initialValue = null,
	onSetValue,
	connectionId = 'conn1',
	queryId = 'query1',
	options = ADDRESS_OPTIONS,
}: {
	initialValue?: BonjourDeviceValue
	onSetValue?: (v: BonjourDeviceValue) => void
	connectionId?: string
	queryId?: string
	options?: BonjourDeviceFieldOptions
} = {}) {
	const setValue = onSetValue ?? vi.fn()
	const user = userEvent.setup()
	const utils = render(
		<ControlledField
			initialValue={initialValue}
			onSetValue={setValue}
			connectionId={connectionId}
			queryId={queryId}
			options={options}
		/>
	)
	const input = utils.getByRole('combobox')
	return { ...utils, input, setValue, user }
}

async function openDropdown(user: ReturnType<typeof userEvent.setup>, input: HTMLElement) {
	await user.click(input)
	return screen.getByRole('listbox')
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BonjourDeviceInputField', () => {
	// -------------------------------------------------------------------------
	// Initial rendering
	// -------------------------------------------------------------------------

	describe('initial rendering', () => {
		it('shows "Manual" when value is null', () => {
			const { input } = renderField({ initialValue: null })
			expect(input).toHaveValue('Manual')
		})

		it('shows "*Unavailable*" for an unrecognised address', () => {
			const { input } = renderField({ initialValue: '192.168.1.1:8080' })
			expect(input).toHaveValue('*Unavailable* (192.168.1.1:8080)')
		})

		it('shows the device label once the matching service is discovered', () => {
			const svc = makeService('My Camera', 'mycam.local', ['192.168.1.50'], 8080)
			const { input } = renderField({ initialValue: '192.168.1.50:8080' })

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			expect(input).toHaveValue('My Camera (192.168.1.50:8080)')
		})
	})

	// -------------------------------------------------------------------------
	// Subscription wiring
	// -------------------------------------------------------------------------

	describe('subscription wiring', () => {
		it('passes the query source to the subscription', () => {
			renderField({ connectionId: 'myConn', queryId: 'myQuery' })
			expect(bonjourMock.getLastInput()).toEqual({ type: 'connection', connectionId: 'myConn', queryId: 'myQuery' })
		})

		it('clears discovered services when the subscription restarts (onStarted)', async () => {
			const svc = makeService('Switch', 'switch.local', ['10.0.0.1'], 9000)
			const { user, input } = renderField()

			// Discover a service then restart the subscription
			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})
			act(() => {
				bonjourMock.start()
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).queryByText('Switch (10.0.0.1:9000)')).toBeNull()
		})
	})

	// -------------------------------------------------------------------------
	// Service discovery
	// -------------------------------------------------------------------------

	describe('service discovery', () => {
		it('adds a discovered service to the choices on "up" event', async () => {
			const svc = makeService('My Mixer', 'mixer.local', ['10.0.1.5'], 3000)
			const { user, input } = renderField()

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).getByText('My Mixer (10.0.1.5:3000)')).toBeInTheDocument()
		})

		it('removes a service from the choices on "down" event', async () => {
			const svc = makeService('My Mixer', 'mixer.local', ['10.0.1.5'], 3000)
			const { user, input } = renderField()

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
				bonjourMock.emit({ type: 'down', fqdn: 'mixer.local' })
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).queryByText('My Mixer (10.0.1.5:3000)')).toBeNull()
		})

		it('creates one choice per address for a multi-address service', async () => {
			const svc = makeService('Camera', 'cam.local', ['10.0.0.1', '10.0.0.2'], 1234)
			const { user, input } = renderField()

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).getByText('Camera (10.0.0.1:1234)')).toBeInTheDocument()
			expect(within(listbox).getByText('Camera (10.0.0.2:1234)')).toBeInTheDocument()
		})

		it('merges services of different types that share a host:port', async () => {
			const oldType = makeService('Companion', 'Companion._companion-satellite._tcp.local', ['10.0.0.7'], 16622)
			const newType = makeService('Companion', 'Companion._companion-sat._tcp.local', ['10.0.0.7'], 16622)
			const { user, input } = renderField()

			act(() => {
				bonjourMock.emit({ type: 'up', service: oldType })
				bonjourMock.emit({ type: 'up', service: newType })
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).getAllByText('Companion (10.0.0.7:16622)')).toHaveLength(1)

			// The address stays listed while either announcement is still up
			act(() => {
				bonjourMock.emit({ type: 'down', fqdn: oldType.fqdn })
			})
			expect(within(listbox).getAllByText('Companion (10.0.0.7:16622)')).toHaveLength(1)
		})

		it('always shows "Manual" as the first choice', async () => {
			const svc = makeService('Device', 'dev.local', ['10.0.0.5'], 80)
			const { user, input } = renderField()

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			const options = within(listbox).getAllByRole('option')
			expect(options[0]).toHaveTextContent('Manual')
		})

		it('shows "*Unavailable*" entry while no matching service is discovered', async () => {
			const { user, input } = renderField({ initialValue: '10.0.0.99:5000' })

			const listbox = await openDropdown(user, input)
			expect(within(listbox).getByText('*Unavailable* (10.0.0.99:5000)')).toBeInTheDocument()
		})

		it('replaces the "*Unavailable*" entry once the matching service is discovered', async () => {
			const svc = makeService('Deck', 'deck.local', ['10.0.0.99'], 5000)
			const { user, input } = renderField({ initialValue: '10.0.0.99:5000' })

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			expect(within(listbox).queryByText('*Unavailable* (10.0.0.99:5000)')).toBeNull()
			expect(within(listbox).getByText('Deck (10.0.0.99:5000)')).toBeInTheDocument()
		})
	})

	// -------------------------------------------------------------------------
	// Value selection
	// -------------------------------------------------------------------------

	describe('value selection', () => {
		it('calls setValue(null) when "Manual" is selected', async () => {
			const onSetValue = vi.fn()
			const { user, input } = renderField({ initialValue: '192.168.1.1:8080', onSetValue })

			const listbox = await openDropdown(user, input)
			await user.click(within(listbox).getByText('Manual'))

			expect(onSetValue).toHaveBeenCalledWith(null)
		})

		it('calls setValue with the address string when a device is selected', async () => {
			const svc = makeService('Mixer', 'mixer.local', ['10.1.2.3'], 4567)
			const onSetValue = vi.fn()
			const { user, input } = renderField({ onSetValue })

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			await user.click(within(listbox).getByText('Mixer (10.1.2.3:4567)'))

			expect(onSetValue).toHaveBeenCalledWith('10.1.2.3:4567')
		})

		it('does not call setValue with null for a non-manual selection', async () => {
			const svc = makeService('Mixer', 'mixer.local', ['10.1.2.3'], 4567)
			const onSetValue = vi.fn()
			const { user, input } = renderField({ onSetValue })

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			await user.click(within(listbox).getByText('Mixer (10.1.2.3:4567)'))

			expect(onSetValue).not.toHaveBeenCalledWith(null)
		})
	})

	// -------------------------------------------------------------------------
	// valueFormat: 'service'
	// -------------------------------------------------------------------------

	describe("valueFormat 'service'", () => {
		const SERVICE_OPTIONS: BonjourDeviceFieldOptions = { ...ADDRESS_OPTIONS, valueFormat: 'service' }

		it('calls setValue with the service when a device is selected', async () => {
			const svc = makeService('Mixer', 'Mixer._oca._udp.local', ['10.1.2.3', '10.1.2.4'], 4567, {
				hostname: 'mixer.local',
				type: 'oca',
				protocol: 'udp',
				txt: { model: 'X1' },
			})
			const onSetValue = vi.fn()
			const { user, input } = renderField({ onSetValue, options: SERVICE_OPTIONS })

			act(() => {
				bonjourMock.emit({ type: 'up', service: svc })
			})

			const listbox = await openDropdown(user, input)
			await user.click(within(listbox).getByText('Mixer (10.1.2.3:4567)'))

			expect(onSetValue).toHaveBeenCalledWith({
				name: 'Mixer',
				fqdn: 'Mixer._oca._udp.local',
				hostname: 'mixer.local',
				type: 'oca',
				protocol: 'udp',
				host: '10.1.2.3',
				port: 4567,
				txt: { model: 'X1' },
			})
			expect(input).toHaveValue('Mixer (10.1.2.3:4567)')
		})

		it('shows the selected service once it is discovered at its address', () => {
			const { input } = renderField({
				initialValue: {
					name: 'Mixer',
					fqdn: 'Mixer._oca._udp.local',
					hostname: 'mixer.local',
					type: 'oca',
					protocol: 'udp',
					host: '10.1.2.3',
					port: 4567,
					txt: { firmware: '1' },
				},
				options: SERVICE_OPTIONS,
			})
			expect(input).toHaveValue('*Unavailable* (Mixer (10.1.2.3:4567))')

			// A changed txt record doesn't matter
			act(() => {
				bonjourMock.emit({
					type: 'up',
					service: makeService('Mixer', 'Mixer._oca._udp.local', ['10.1.2.3'], 4567, { txt: { firmware: '2' } }),
				})
			})

			expect(input).toHaveValue('Mixer (10.1.2.3:4567)')
		})

		it('keeps the service from the first query when a later query finds the same fqdn', async () => {
			const { user, input } = renderField({ options: SERVICE_OPTIONS })

			act(() => {
				bonjourMock.emit({ type: 'up', service: makeService('Mixer', 'Mixer._oca._udp.local', ['10.1.2.3'], 4567) })
				bonjourMock.emit({
					type: 'up',
					service: makeService('Mixer', 'Mixer._oca._udp.local', ['fe80::1'], 4567, { queryIndex: 1 }),
				})
			})

			let listbox = await openDropdown(user, input)
			expect(within(listbox).getByText('Mixer (10.1.2.3:4567)')).toBeInTheDocument()
			expect(within(listbox).queryByText('Mixer (fe80::1:4567)')).not.toBeInTheDocument()

			// A `down` is for the fqdn, from any query
			act(() => {
				bonjourMock.emit({ type: 'down', fqdn: 'Mixer._oca._udp.local' })
			})
			await user.keyboard('{Escape}')
			listbox = await openDropdown(user, input)
			expect(within(listbox).queryByText(/^Mixer/)).not.toBeInTheDocument()
		})
	})
})
