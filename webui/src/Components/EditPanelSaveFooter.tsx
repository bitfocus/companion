import { Button } from './Button.js'
import { StatusBadge } from './StatusBadge.js'

interface EditPanelSaveFooterProps {
	isDirty: boolean
	isValid: boolean
	isSaving: boolean
	/** Blocks both actions, eg while the form is still loading */
	isBusy: boolean
	/** Revert the form to its saved values, leaving the panel open */
	onDiscard: () => void
}

/**
 * The save bar along the bottom of an edit panel. The panel's own close button closes it, so the only other action
 * here is to discard changes, shown while there are some.
 */
export function EditPanelSaveFooter({
	isDirty,
	isValid,
	isSaving,
	isBusy,
	onDiscard,
}: EditPanelSaveFooterProps): React.JSX.Element {
	return (
		<div className="shrink-0 bg-surface border-t border-border px-3 py-2 z-10">
			<div className="max-w-readable flex items-center justify-between gap-3">
				<div className="flex items-center gap-2">
					{isDirty ? (
						<StatusBadge tone="warning" className="select-none">
							Unsaved changes
						</StatusBadge>
					) : (
						<span className="text-xs text-muted select-none">No unsaved changes</span>
					)}
				</div>

				<div className="flex items-center gap-2">
					{isDirty && (
						<Button color="secondary" size="sm" onClick={onDiscard} disabled={isSaving || isBusy}>
							Discard changes
						</Button>
					)}
					<Button
						color="primary"
						size="sm"
						disabled={isBusy || isSaving || !isValid || !isDirty}
						type="submit"
						title={!isValid ? 'Fix the errors before saving' : 'Save changes (Cmd+S / Ctrl+S)'}
						aria-busy={isSaving}
					>
						{isSaving ? 'Saving…' : 'Save changes'}
					</Button>
				</div>
			</div>
		</div>
	)
}
