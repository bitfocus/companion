import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { observer } from 'mobx-react-lite'
import { Button, ButtonGroup } from '~/Components/Button.js'
import { COLOR_MODE_CHOICES } from '~/Theme/colorModeChoices.js'
import { colorModeStore } from '~/Theme/ColorModeState.js'
import { UserConfigHeadingRow } from '../Components/UserConfigHeadingRow.js'

/** The light/dark color mode. Kept in this browser rather than the user config, so each station can differ */
export const AppearanceConfig = observer(function AppearanceConfig() {
	return (
		<>
			<UserConfigHeadingRow label="Appearance" />
			<tr>
				<td>
					Color mode
					<div className="text-xs text-muted">Saved in this browser only.</div>
				</td>
				<td className="settings-value-end">
					<ButtonGroup>
						{COLOR_MODE_CHOICES.map((choice) => (
							<Button
								key={choice.id}
								color="secondary"
								size="sm"
								active={colorModeStore.preference === choice.id}
								onClick={() => colorModeStore.setPreference(choice.id)}
								title={choice.description}
							>
								<FontAwesomeIcon icon={choice.icon} className="me-1.5" />
								{choice.label}
							</Button>
						))}
					</ButtonGroup>
				</td>
				<td />
			</tr>
		</>
	)
})
