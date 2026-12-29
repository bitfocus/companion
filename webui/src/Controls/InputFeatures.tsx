import { faDollarSign } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { CompanionFieldVariablesSupport, type SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { InlineHelpCustom } from '~/Components/InlineHelp.js'
import { assertNever } from '~/Resources/util.js'

export interface InputFeatureIconsProps {
	/** Which variables the field accepts: all (global and local) or only global ones. Unset when it accepts none */
	variables?: 'all' | 'global'
}

// eslint-disable-next-line react-refresh/only-export-components
export const ExpressionModeFeatures: InputFeatureIconsProps = Object.freeze({
	variables: 'all',
})

// eslint-disable-next-line react-refresh/only-export-components
export function getInputFeatures(option: SomeCompanionInputField): InputFeatureIconsProps | undefined {
	if (option.type === 'textinput') {
		switch (option.useVariables) {
			case CompanionFieldVariablesSupport.InternalParser:
			case CompanionFieldVariablesSupport.LocalVariables:
				return { variables: 'all' }
			case CompanionFieldVariablesSupport.Basic:
				return { variables: 'global' }
			case undefined:
				return {}
			default:
				assertNever(option.useVariables)
				return {}
		}
	} else if (option.type === 'expression') {
		return ExpressionModeFeatures
	}
	return undefined
}

export function InputFeatureIcons(props: InputFeatureIconsProps): React.JSX.Element | null {
	const featureIcons: React.JSX.Element[] = []
	if (props.variables)
		featureIcons.push(
			<InlineHelpCustom
				key="variables"
				help={props.variables === 'all' ? 'Supports all variables' : 'Supports variables, but not local variables'}
			>
				<FontAwesomeIcon icon={faDollarSign} />
			</InlineHelpCustom>
		)

	return featureIcons.length ? <span className="feature-icons">{featureIcons}</span> : null
}

/** Which fields of an action or feedback something like a local variable can be used in */
export function LocalVariablesSupportHint({ subject }: { subject: string }): React.JSX.Element {
	return (
		<span className="text-xs text-muted">
			{subject} are suggested when you type <code>$(</code> in a field that supports them. You can also check the
			tooltip of the field's <FontAwesomeIcon icon={faDollarSign} className="mx-0.5" /> icon.
		</span>
	)
}
