import { Link } from '@tanstack/react-router'
import { observer } from 'mobx-react-lite'
import { useContext } from 'react'
import type { SomeControlId } from '@companion-app/shared/ControlId.js'
import { buttonEditorRoute } from '~/Buttons/ButtonsUrl.js'
import { assertNever } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { describeUseControl, type UseControlLink } from './BuildingBlockUses.js'

/** What kind of control uses a custom action, feedback or element, and its name, linking to roughly where it is */
export const BuildingBlockUseName = observer(function BuildingBlockUseName({
	controlId,
	buttonTab,
}: {
	controlId: SomeControlId
	/** Which of a button's editor tabs shows the use, or null for the one last used */
	buttonTab: string | null
}): React.JSX.Element {
	const stores = useContext(RootAppStoreContext)
	const description = describeUseControl(controlId, stores)

	return (
		<div className="building-block-use-name">
			<span className="building-block-use-kind">{description.kind}</span>
			<UseControlName name={description.name} link={description.link} buttonTab={buttonTab} />
		</div>
	)
})

/** The name of a control which uses a custom action, feedback or element, linking to roughly where it is */
function UseControlName({
	name,
	link,
	buttonTab,
}: {
	name: string
	link: UseControlLink | null
	buttonTab: string | null
}): React.JSX.Element {
	if (!link) return <>{name}</>

	switch (link.type) {
		case 'button':
			return (
				<Link {...buttonEditorRoute(link.controlId, link.location, buttonTab)} title="Edit the button">
					{name}
				</Link>
			)
		case 'trigger':
			return (
				<Link to="/triggers/$controlId" params={{ controlId: link.triggerId }} title="Edit the trigger">
					{name}
				</Link>
			)
		case 'custom-action':
			return (
				<Link
					to="/custom-actions/$controlId"
					params={{ controlId: link.customActionId }}
					title="Edit the custom action"
				>
					{name}
				</Link>
			)
		case 'custom-feedback':
			return (
				<Link
					to="/custom-feedbacks/$controlId"
					params={{ controlId: link.customFeedbackId }}
					title="Edit the custom feedback"
				>
					{name}
				</Link>
			)
		case 'custom-element':
			return (
				<Link
					to="/custom-elements/$controlId"
					params={{ controlId: link.customElementId }}
					title="Edit the custom element"
				>
					{name}
				</Link>
			)
		case 'custom-preset':
			return (
				<Link
					to="/custom-presets/$controlId"
					params={{ controlId: link.customPresetId }}
					title="Edit the custom preset"
				>
					{name}
				</Link>
			)
		default:
			assertNever(link)
			return <>{name}</>
	}
}
