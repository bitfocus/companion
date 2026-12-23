import { faArrowUpRightFromSquare, faClone } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from '@tanstack/react-router'
import { useSubscription } from '@trpc/tanstack-react-query'
import classNames from 'classnames'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useId } from 'react'
import { formatLocation, type SomeControlId } from '@companion-app/shared/ControlId.js'
import type { ExpressionStreamResult } from '@companion-app/shared/ExpressionResult.js'
import type { ButtonReferenceButtonModel } from '@companion-app/shared/Model/ButtonModel.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import type { ExpressionOrValue } from '@companion-app/shared/Model/Options.js'
import { stringifyVariableValue } from '@companion-app/shared/Model/Variables.js'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import { Button } from '~/Components/Button'
import { Form, FormLabel } from '~/Components/Form.js'
import { Grid } from '~/Components/Grid'
import { InputValidityIcon, type InputValidity } from '~/Components/InputValidity.js'
import { Note } from '~/Components/Note.js'
import { useControlOptionsSetter } from '~/Controls/useControlOptionsSetter.js'
import { trpc } from '~/Resources/TRPC.js'
import { PreventDefaultHandler } from '~/Resources/util.js'
import { RootAppStoreContext } from '~/Stores/RootAppStore.js'
import { buttonEditorRoute } from '../ButtonsUrl.js'
import { ButtonLocationInput } from './ButtonLocationInput.js'

interface ButtonReferenceEditorProps {
	config: ButtonReferenceButtonModel
	controlId: SomeControlId
}

/**
 * Editor for a button-reference (mirror) control: the grid `location` to mirror (plain text or expression), with a
 * live resolved-location preview and a shortcut to open the mirrored button's editor.
 */
export const ButtonReferenceEditor = observer(function ButtonReferenceEditor({
	config,
	controlId,
}: ButtonReferenceEditorProps) {
	const setOption = useControlOptionsSetter(controlId, 'button-reference')

	const setLocation = useCallback(
		(value: ExpressionOrValue<string>) => {
			setOption('location', value).catch((e) => console.error(`Failed to set reference location: ${stringifyError(e)}`))
		},
		[setOption]
	)

	const location = config.options.location
	const fieldId = useId()

	return (
		<>
			<Note tone="neutral" icon={faClone} actions={null} className="my-2">
				<strong className="block text-text-strong font-medium">Mirrored button</strong>
				<div>Appearance and presses follow the source button.</div>
				<div className="mt-1">Choose Edit above to make an independent, editable copy.</div>
			</Note>

			<Form row className="gap-2" onSubmit={PreventDefaultHandler}>
				<FormLabel htmlFor={fieldId} sm={4} column="sm">
					Mirrored location
				</FormLabel>
				<Grid.Col sm={8}>
					<ButtonLocationInput inputId={fieldId} controlId={controlId} value={location} setValue={setLocation} />
				</Grid.Col>

				<ResolvedLocationRow controlId={controlId} location={location} />
			</Form>
		</>
	)
})

interface ResolvedLocationRowProps {
	controlId: SomeControlId
	location: ExpressionOrValue<string>
}

/**
 * Shows the live resolved value of the location field (after variable/expression interpolation), with a shortcut
 * to open that button's editor.
 */
const ResolvedLocationRow = observer(function ResolvedLocationRow({ controlId, location }: ResolvedLocationRowProps) {
	const { pages } = useContext(RootAppStoreContext)
	const navigate = useNavigate()
	const rawValue = String(location.value ?? '')

	const sub = useSubscription(
		trpc.preview.expressionStream.watchExpression.subscriptionOptions(
			{
				controlId,
				expression: rawValue,
				isVariableString: !location.isExpression,
				contextResolution: undefined,
			},
			{ enabled: rawValue.trim().length > 0 }
		)
	)

	if (!rawValue.trim()) return null

	const data = sub.data as ExpressionStreamResult | undefined
	const resolved = data?.ok ? (stringifyVariableValue(data.value) ?? '') : undefined
	const error = data && !data.ok ? data.error : undefined
	const targetLocation = resolved !== undefined ? tryParseLocation(resolved) : null

	// Red when the expression errored or didn't resolve to a valid location; unknown (no icon) until the first result
	const validity: InputValidity = !data ? 'unknown' : error !== undefined || !targetLocation ? 'invalid' : 'valid'

	const displayValue = error !== undefined ? `Error: ${error}` : (resolved ?? '')

	return (
		<Grid.Col sm={{ span: 8, offset: 4 }}>
			<div className="flex items-center gap-2">
				<span className="form-text m-0 shrink-0">Resolves to</span>
				<div className="input-validity-wrapper">
					{/* eslint-disable-next-line react/forbid-elements -- TODO: TextInputField has no readOnly or external validity */}
					<input
						className={classNames('form-input text-input-field', {
							'has-validity-icon': validity !== 'unknown',
						})}
						aria-invalid={validity === 'invalid'}
						readOnly
						value={displayValue}
						title={error !== undefined ? error : displayValue}
					/>
					<InputValidityIcon validity={validity} />
				</div>
				<Button
					className="shrink-0 whitespace-nowrap"
					color="secondary"
					variant="outline"
					disabled={!targetLocation}
					onClick={() => {
						if (!targetLocation) return
						// Moving around within the buttons page, which leaves no history behind
						void navigate({
							...buttonEditorRoute(pages.getControlIdAtLocation(targetLocation), targetLocation, null),
							replace: true,
						})
					}}
					title={
						targetLocation
							? `Open the editor for ${formatLocation(targetLocation)}`
							: 'The mirrored location is not a plain button location'
					}
				>
					<FontAwesomeIcon icon={faArrowUpRightFromSquare} /> Go to source
				</Button>
			</div>
			{validity === 'invalid' && error === undefined && (
				<div className="text-danger mt-1 small">
					Not a valid button location — expected <code>page/row/column</code>
				</div>
			)}
		</Grid.Col>
	)
})

/** Parse a resolved `page/row/column` string into a location. Returns null for relative/invalid forms. */
function tryParseLocation(str: string): ControlLocation | null {
	const parts = str.trim().split('/')
	if (parts.length !== 3) return null
	const [page, row, column] = parts.map((part) => part.trim())

	// Page is absolute; row/column may be negative. Reject relative (`+1`) and exponent (`1e2`) forms Number() accepts.
	if (!/^\d+$/.test(page) || !/^-?\d+$/.test(row) || !/^-?\d+$/.test(column)) return null

	return { pageNumber: Number(page), row: Number(row), column: Number(column) }
}
