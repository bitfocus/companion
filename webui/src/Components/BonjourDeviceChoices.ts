import type { JsonValue } from 'type-fest'
import { ParseExpression, ResolveExpression } from '@companion-app/shared/Expressions.js'
import type { ClientBonjourService, DropdownChoice } from '@companion-app/shared/Model/Common.js'
import type {
	BonjourDeviceServiceValue,
	CompanionInputFieldBonjourDeviceExtended,
} from '@companion-app/shared/Model/Options.js'
import { stringifyVariableValue } from '@companion-app/shared/Model/Variables.js'
import { assertNever } from '@companion-app/shared/Util.js'

export const MANUAL_CHOICE_ID = ''
const UNAVAILABLE_CHOICE_ID = 'unavailable'

export type BonjourDeviceFieldOptions = Pick<
	CompanionInputFieldBonjourDeviceExtended,
	'valueFormat' | 'identityExpression' | 'labelExpression'
>

export type BonjourDeviceValue = string | BonjourDeviceServiceValue | null

export interface BonjourDeviceChoices {
	/** The choices for the dropdown, starting with 'Manual' */
	choices: DropdownChoice[]
	/** The value of each choice, by its id */
	values: Map<string, BonjourDeviceValue>
	/** The id of the choice of the current value */
	selectedId: string
}

/** Build the dropdown choices from the discovered services, and find which one the current value is */
export function buildBonjourDeviceChoices(
	services: ClientBonjourService[],
	value: JsonValue | undefined,
	options: BonjourDeviceFieldOptions
): BonjourDeviceChoices {
	switch (options.valueFormat) {
		case 'service':
			return buildServiceChoices(services, value, options)
		case 'address':
			return buildAddressChoices(services, value)
		default:
			assertNever(options.valueFormat)
			return buildAddressChoices(services, value)
	}
}

function newChoices(): BonjourDeviceChoices {
	return {
		choices: [{ id: MANUAL_CHOICE_ID, label: 'Manual' }],
		values: new Map([[MANUAL_CHOICE_ID, null]]),
		selectedId: MANUAL_CHOICE_ID,
	}
}

function addUnavailableChoice(result: BonjourDeviceChoices, value: BonjourDeviceValue, label: string): void {
	result.choices.push({ id: UNAVAILABLE_CHOICE_ID, label: `*Unavailable* (${label})` })
	result.values.set(UNAVAILABLE_CHOICE_ID, value)
	result.selectedId = UNAVAILABLE_CHOICE_ID
}

/** The value is a `host:port` string */
function buildAddressChoices(services: ClientBonjourService[], value: JsonValue | undefined): BonjourDeviceChoices {
	const result = newChoices()

	// A device announcing several service types shows up once per type, at the same host:port
	for (const svc of services) {
		for (const rawAddress of svc.addresses) {
			const address = `${rawAddress}:${svc.port}`
			if (result.values.has(address)) continue

			result.choices.push({ id: address, label: `${svc.name} (${address})` })
			result.values.set(address, address)
		}
	}

	if (typeof value === 'string' && value) {
		if (result.values.has(value)) {
			result.selectedId = value
		} else {
			addUnavailableChoice(result, value, value)
		}
	}

	return result
}

/** The value is a BonjourDeviceServiceValue */
function buildServiceChoices(
	services: ClientBonjourService[],
	value: JsonValue | undefined,
	options: BonjourDeviceFieldOptions
): BonjourDeviceChoices {
	const result = newChoices()
	const getIdentity = compileServiceExpression(options.identityExpression, (svc) => svc.fqdn ?? '')
	const getLabel = compileServiceExpression(options.labelExpression, (svc) => `${svc.name} (${svc.host}:${svc.port})`)

	// When services share an identity, the first query wins
	const sortedServices = services.toSorted((a, b) => a.queryIndex - b.queryIndex || a.fqdn.localeCompare(b.fqdn))

	const choiceServices: Array<{ id: string; service: BonjourDeviceServiceValue; addresses: string[] }> = []
	for (const svc of sortedServices) {
		const host = svc.addresses[0]
		if (!host) continue

		const service: BonjourDeviceServiceValue = {
			name: svc.name,
			fqdn: svc.fqdn,
			hostname: svc.hostname,
			type: svc.type,
			protocol: svc.protocol,
			host,
			port: svc.port,
			txt: svc.txt,
		}

		// Prefixed, so an empty identity doesn't collide with Manual
		const id = `service:${getIdentity(service)}`
		// Before the dedupe, so the saved value can match an address from a later query
		choiceServices.push({ id, service, addresses: svc.addresses })
		if (result.values.has(id)) continue

		result.choices.push({ id, label: getLabel(service) })
		result.values.set(id, service)
	}

	if (value && typeof value === 'object' && !Array.isArray(value)) {
		const current = value as BonjourDeviceServiceValue
		// Only while it advertises the saved address: elsewhere, the module is still using the old one until it is picked again
		const currentId = current.fqdn ? `service:${getIdentity(current)}` : null
		const match = choiceServices.find(
			({ id, service, addresses }) =>
				addresses.includes(current.host) &&
				service.port === current.port &&
				(currentId !== null
					? id === currentId
					: // Converted from a `host:port`, so it has no identity
						service.type === current.type && service.protocol === current.protocol)
		)

		if (match) {
			result.selectedId = match.id
		} else {
			addUnavailableChoice(result, current, getLabel(current))
		}
	}

	return result
}

/** Compile an expression which is given the service as `$(service:…)`, falling back when it is unset or fails */
function compileServiceExpression(
	expression: string | undefined,
	fallback: (service: BonjourDeviceServiceValue) => string
): (service: BonjourDeviceServiceValue) => string {
	if (!expression) return fallback

	let parsed: ReturnType<typeof ParseExpression>
	try {
		parsed = ParseExpression(expression)
	} catch (e) {
		console.error(`Failed to parse bonjour-device expression "${expression}"`, e)
		return fallback
	}

	return (service) => {
		try {
			const val = ResolveExpression(parsed, {
				maxOperations: 1000,
				maxCallDepth: 16,

				getVariableValue: (props) => {
					if (props.label !== 'service' || !Object.hasOwn(service, props.name)) {
						throw new Error(`Unknown variable "${props.variableId}"`)
					}
					return service[props.name as keyof BonjourDeviceServiceValue]
				},
				parseVariables: null, // Not supported here
				blink: undefined, // Not supported here
				oscillate: undefined, // Not supported here

				defaultTimezone: undefined, // no timezone context
			})
			return stringifyVariableValue(val) ?? ''
		} catch (e) {
			console.error(`Failed to resolve bonjour-device expression "${expression}"`, e)
			return fallback(service)
		}
	}
}
