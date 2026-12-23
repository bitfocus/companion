import { faCopy, faSwatchbook } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { formatLocation, ParseControlId } from '@companion-app/shared/ControlId.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { PopoverActionMenu } from '~/Components/ActionMenu.js'
import { Button, ButtonGroup } from '~/Components/Button'
import { Popover } from '~/Components/Popover.js'
import { trpc, useMutationExt } from '~/Resources/TRPC'

interface MakeCustomPresetButtonProps {
	location: ControlLocation
}

/**
 * Make a custom preset from the button, and open it. By default the button is then linked to it, or a copy can be
 * saved leaving the button as it is
 */
export function MakeCustomPresetButton({ location }: MakeCustomPresetButtonProps): React.JSX.Element {
	const navigate = useNavigate()
	const createMutation = useMutationExt(trpc.controls.customPresets.createFromButton.mutationOptions())

	const doCreate = useCallback(
		(link: boolean) => {
			createMutation
				.mutateAsync({ location, name: `Button ${formatLocation(location)}`, link })
				.then(async (controlId) => {
					const parsedId = controlId ? ParseControlId(controlId) : undefined
					if (parsedId?.type !== 'custom-preset') return

					await navigate({ to: '/custom-presets/$controlId', params: { controlId: parsedId.customPresetId } })
				})
				.catch((e) => {
					console.error(`Make custom preset failed: ${stringifyError(e)}`)
				})
		},
		[createMutation, navigate, location]
	)

	return (
		<ButtonGroup>
			<Button
				className="edit-button-toolbar-action"
				color="secondary"
				size="sm"
				onClick={() => doCreate(true)}
				title="Make this button a custom preset, and link the button to it"
			>
				<FontAwesomeIcon icon={faSwatchbook} />
				<span className="edit-button-toolbar-action-label">Make preset</span>
			</Button>
			<Popover.Root>
				<Popover.Trigger
					className="edit-button-toolbar-action"
					color="secondary"
					size="sm"
					caret
					title="More ways to make a custom preset"
					aria-label="More ways to make a custom preset"
				/>
				<Popover.Popup positionerClassName="action-menu" align="end">
					<PopoverActionMenu
						menuItems={[
							{
								label: 'Save a copy as preset',
								icon: faCopy,
								tooltip: 'Save a copy of this button as a custom preset, leaving the button as it is',
								do: () => doCreate(false),
							},
						]}
					/>
				</Popover.Popup>
			</Popover.Root>
		</ButtonGroup>
	)
}
