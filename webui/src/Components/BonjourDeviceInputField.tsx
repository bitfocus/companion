import { useSubscription } from '@trpc/tanstack-react-query'
import { useCallback, useMemo, useState } from 'react'
import type { JsonValue } from 'type-fest'
import type { BonjourQuerySource, ClientBonjourService, DropdownChoiceId } from '@companion-app/shared/Model/Common.js'
import { trpc } from '~/Resources/TRPC.js'
import {
	buildBonjourDeviceChoices,
	type BonjourDeviceFieldOptions,
	type BonjourDeviceValue,
} from './BonjourDeviceChoices.js'
import { DropdownInputField } from './DropdownInputField.js'

interface BonjourDeviceInputFieldProps {
	id: string | undefined
	value: JsonValue | undefined
	setValue: (value: BonjourDeviceValue) => void
	/** What to discover */
	source: BonjourQuerySource
	/** How the field's value and choices are formed */
	options: BonjourDeviceFieldOptions
}

export function BonjourDeviceInputField({
	id,
	value,
	setValue,
	source,
	options,
}: BonjourDeviceInputFieldProps): React.JSX.Element {
	const [services, setServices] = useState<Record<string, ClientBonjourService | undefined>>({})

	/*const bonjourSub = */ useSubscription(
		trpc.bonjour.watchQuery.subscriptionOptions(source, {
			onStarted: () => {
				setServices({}) // Clear services when the subscription starts
			},
			onData: (data) => {
				// TODO - should this debounce?

				setServices((services) => {
					const newServices = { ...services }
					switch (data.type) {
						case 'up': {
							// Per query too, as several queries can find the same fqdn and the first is preferred
							newServices[`${data.service.queryIndex}:${data.service.fqdn}`] = data.service
							break
						}
						case 'down': {
							// For the fqdn, from any query
							for (const [key, svc] of Object.entries(newServices)) {
								if (svc?.fqdn === data.fqdn) delete newServices[key]
							}
							break
						}
						default:
							console.warn('Unknown bonjour event type', data)
					}

					return newServices
				})
			},
		})
	)

	const { valueFormat, identityExpression, labelExpression } = options
	const { choices, values, selectedId } = useMemo(
		() =>
			buildBonjourDeviceChoices(
				Object.values(services).filter((svc) => !!svc),
				value,
				{ valueFormat, identityExpression, labelExpression }
			),
		[services, value, valueFormat, identityExpression, labelExpression]
	)

	const setChoice = useCallback(
		(choiceId: DropdownChoiceId) => {
			const newValue = values.get(String(choiceId))
			if (newValue !== undefined) setValue(newValue)
		},
		[values, setValue]
	)

	return <DropdownInputField htmlName={id} value={selectedId} setValue={setChoice} choices={choices} />
}
