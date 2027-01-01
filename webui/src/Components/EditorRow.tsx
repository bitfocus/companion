/* eslint-disable react-refresh/only-export-components */
import { faChevronDown, faGripVertical, faPencil, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Button } from './Button.js'
import { DuplicateIcon } from './DuplicateIcon.js'
import { SwitchInputField } from './SwitchInputField.js'
import { TextInputFieldSimple } from './TextInputField.js'

/*
 * A row of a list of things which are edited in place, such as the actions of a control, the events of a trigger or
 * the inputs of a custom action: a handle to reorder it, a header saying what it is with buttons to change it, and
 * what it is edited with below, which can be collapsed. It is styled by `Controls/Components/EntityList.css`.
 */

interface RootProps {
	rowRef: (element: Element | null) => void
	dragRef: (element: Element | null) => void
	/** Show the row as disabled */
	disabled: boolean
	isDragging: boolean
}

function Root({
	rowRef,
	dragRef,
	disabled,
	isDragging,
	children,
}: React.PropsWithChildren<RootProps>): React.JSX.Element {
	return (
		<div
			ref={rowRef}
			className={classNames('entity-row', { 'entity-disabled': disabled, 'entity-row-grabbing': isDragging })}
		>
			<div ref={dragRef} className="entity-row-reorder">
				<FontAwesomeIcon icon={faGripVertical} />
			</div>
			<div className="entity-row-content">{children}</div>
		</div>
	)
}

interface HeaderProps {
	/** Toggle whether the row is collapsed when what it is gets clicked, or null when it can't be collapsed */
	onToggleCollapsed: (() => void) | null
	/** The buttons, at the end of the header */
	controls: React.ReactNode
}

/** The header of a row: what it is, then `controls` */
function Header({ onToggleCollapsed, controls, children }: React.PropsWithChildren<HeaderProps>): React.JSX.Element {
	return (
		<div className="editor-grid-header flex items-center justify-between gap-3">
			<div
				className={classNames('editor-grid-header-title flex items-center gap-2.5 min-w-0 select-none py-0.5', {
					'cursor-pointer': !!onToggleCollapsed,
				})}
				onClick={(e) => {
					// Don't toggle when something in the header is being used
					if ((e.target as HTMLElement).closest('input, textarea, button')) return
					onToggleCollapsed?.()
				}}
			>
				{children}
			</div>

			<div className="cell-controls flex items-center gap-0.5 shrink-0">{controls}</div>
		</div>
	)
}

interface BadgeProps {
	children: string
}

/** A tag at the start of a header, such as the type of an input field */
function Badge({ children }: BadgeProps): React.JSX.Element {
	return (
		<span
			className="px-1.5 py-0.5 rounded text-3xs font-semibold tracking-wide uppercase bg-primary/10 text-primary border border-primary/20 shrink-0 truncate"
			title={children}
		>
			{children}
		</span>
	)
}

/** What a row belongs to, such as the connection of an action, shown in front of its name as `parent › name` */
export interface EditorRowParent {
	label: string
	/** Shown before the label, such as the connection's status */
	indicator: React.ReactNode
}

interface PathLineProps {
	parent: EditorRowParent | null
	children: string
	/** Keep it to one line. The parent keeps up to half of it, so the name is cut short first */
	singleLine: boolean
	className: string
}

/**
 * A row's `parent › name`, cut short to one line, or wrapping between the parent and the name before it breaks
 * either of them up
 */
function PathLine({ parent, children, singleLine, className }: PathLineProps): React.JSX.Element {
	return (
		<span
			className={classNames(
				className,
				'flex items-baseline min-w-0',
				singleLine ? null : 'flex-wrap whitespace-normal break-words'
			)}
			title={parent ? `${parent.label} › ${children}` : children}
		>
			{parent && (
				<span
					className={classNames(
						'font-medium text-muted',
						singleLine ? 'flex shrink-0 max-w-1/2 min-w-0' : 'min-w-0 max-w-full'
					)}
				>
					<span className={classNames({ truncate: singleLine })}>
						{parent.indicator}
						{parent.label}
					</span>
					<span className="mx-1 shrink-0" aria-hidden="true">
						›
					</span>
				</span>
			)}
			<span className={classNames('min-w-0', singleLine ? 'truncate' : 'max-w-full')}>{children}</span>
		</span>
	)
}

interface TitleProps {
	children: string
	/** What the row belongs to, or null for none */
	parent: EditorRowParent | null
	/** A collapsed row is kept to one line */
	isCollapsed: boolean
}

/** The name of what a row is */
function Title({ children, parent, isCollapsed }: TitleProps): React.JSX.Element {
	return (
		<PathLine parent={parent} singleLine={isCollapsed} className="font-semibold text-xs text-body leading-tight">
			{children}
		</PathLine>
	)
}

export interface NoteEditor {
	editing: boolean
	setEditing: (editing: boolean) => void
	inputRef: React.RefObject<HTMLDivElement | null>
	clearButtonRef: React.RefObject<HTMLButtonElement | null>
	/** Stop editing, unless the focus moved between the note field and its clear button */
	onBlur: (event: React.FocusEvent) => void
}

export function useNoteEditor(): NoteEditor {
	const [editing, setEditing] = useState(false)
	const inputRef = useRef<HTMLDivElement>(null)
	const clearButtonRef = useRef<HTMLButtonElement>(null)

	const onBlur = useCallback((event: React.FocusEvent) => {
		const next = event.relatedTarget
		if (next instanceof Node && (inputRef.current?.contains(next) || clearButtonRef.current?.contains(next))) return
		setEditing(false)
	}, [])

	return useMemo(() => ({ editing, setEditing, inputRef, clearButtonRef, onBlur }), [editing, onBlur])
}

interface NameProps {
	/** What the row is */
	title: string
	/** What the row belongs to, shown in front of `title`, or null for none */
	parent: EditorRowParent | null
	headline: string | undefined
	/** Change the headline, or null when it can't be changed */
	setHeadline: ((headline: string) => void) | null
	/** Editing is started by a `NoteButton` or by clicking the headline */
	note: NoteEditor
	placeholder: string
	/** A collapsed row is kept to one line, and its headline can't be edited */
	isCollapsed: boolean
	readonly: boolean
}

/**
 * The name of a row. A note describing what it is for leads, as it says more than what it is, which follows below.
 * The note can be edited in place
 */
function Name({
	title,
	parent,
	headline,
	setHeadline,
	note,
	placeholder,
	isCollapsed,
	readonly,
}: NameProps): React.JSX.Element {
	const editing = note.editing && !isCollapsed && !!setHeadline
	if (!editing && !headline)
		return (
			<Title parent={parent} isCollapsed={isCollapsed}>
				{title}
			</Title>
		)

	const wrapClass = isCollapsed ? 'truncate' : 'whitespace-normal break-words'

	return (
		<>
			{editing ? (
				<div ref={note.inputRef} onBlur={note.onBlur}>
					<TextInputFieldSimple
						id={undefined}
						className="form-input-sm font-semibold"
						value={headline ?? ''}
						placeholder={placeholder}
						setValue={setHeadline}
						autoFocus
						onKeyDown={(event) => {
							if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
						}}
					/>
				</div>
			) : (
				<Button
					variant="inline"
					disabled={readonly || isCollapsed || !setHeadline}
					onClick={() => note.setEditing(true)}
					className={classNames(
						'w-fit max-w-full leading-tight p-0 text-left text-xs font-semibold text-body disabled:cursor-default disabled:pointer-events-auto',
						wrapClass
					)}
					title={isCollapsed ? headline : `Edit note: ${headline}`}
				>
					{headline}
				</Button>
			)}
			<PathLine parent={parent} singleLine={isCollapsed} className="text-3xs text-muted leading-snug">
				{title}
			</PathLine>
		</>
	)
}

interface ControlButtonProps {
	/** What the row is, such as `action`, for the titles */
	itemLabel: string
	disabled: boolean
	onClick: () => void
}

function NoteButton({
	itemLabel,
	hasNote,
	disabled,
	onClick,
}: ControlButtonProps & { hasNote: boolean }): React.JSX.Element {
	return (
		<Button
			variant="ghost"
			size="sm"
			className="p-1.5"
			disabled={disabled}
			onClick={onClick}
			title={hasNote ? 'Edit note' : `Add note to ${itemLabel}`}
		>
			<FontAwesomeIcon icon={faPencil} className="text-xs" />
		</Button>
	)
}

interface ClearNoteButtonProps {
	note: NoteEditor
	setHeadline: (headline: string) => void
	disabled: boolean
}

/** Shown in place of the `NoteButton` while the note is being edited */
function ClearNoteButton({ note, setHeadline, disabled }: ClearNoteButtonProps): React.JSX.Element {
	return (
		<Button
			ref={note.clearButtonRef}
			variant="ghost"
			size="sm"
			className="p-1.5"
			disabled={disabled}
			// Keep the note field focused, so blurring it doesn't remove this button before the click lands
			onMouseDown={(event) => event.preventDefault()}
			onBlur={note.onBlur}
			onClick={() => {
				setHeadline('')
				note.setEditing(false)
			}}
			title="Clear note"
		>
			<FontAwesomeIcon icon={faXmark} className="text-xs" />
		</Button>
	)
}

function DuplicateButton({ itemLabel, disabled, onClick }: ControlButtonProps): React.JSX.Element {
	return (
		<Button
			variant="ghost"
			size="sm"
			className="p-1.5"
			disabled={disabled}
			onClick={onClick}
			title={`Duplicate ${itemLabel}`}
		>
			<DuplicateIcon />
		</Button>
	)
}

function RemoveButton({ itemLabel, disabled, onClick }: ControlButtonProps): React.JSX.Element {
	return (
		<Button
			variant="ghost"
			size="sm"
			color="danger"
			className="p-1.5"
			disabled={disabled}
			onClick={onClick}
			title={`Remove ${itemLabel}`}
		>
			<FontAwesomeIcon icon={faTrash} className="text-xs" />
		</Button>
	)
}

interface NoteControlsProps {
	/** What the row is, such as `action`, for the titles */
	itemLabel: string
	note: NoteEditor
	headline: string | undefined
	/** Change the headline, or null when it can't be changed */
	setHeadline: ((headline: string) => void) | null
	isCollapsed: boolean
	readonly: boolean
	/** The row's other controls, hidden while the note is edited so its field has the header's width */
	children: React.ReactNode
}

/** The header controls of a row with a note: the note's button, then the row's other controls */
function NoteControls({
	itemLabel,
	note,
	headline,
	setHeadline,
	isCollapsed,
	readonly,
	children,
}: NoteControlsProps): React.JSX.Element {
	if (setHeadline && !isCollapsed && note.editing) {
		return <ClearNoteButton note={note} setHeadline={setHeadline} disabled={readonly || !headline} />
	}

	return (
		<>
			{setHeadline && !isCollapsed && (
				<NoteButton
					itemLabel={itemLabel}
					hasNote={!!headline}
					disabled={readonly}
					onClick={() => note.setEditing(true)}
				/>
			)}
			{children}
		</>
	)
}

interface EnabledSwitchProps {
	itemLabel: string
	enabled: boolean
	setEnabled: (enabled: boolean) => void
}

function EnabledSwitch({ itemLabel, enabled, setEnabled }: EnabledSwitchProps): React.JSX.Element {
	return (
		<div className="ms-1.5 me-1 flex items-center">
			<SwitchInputField
				id={undefined}
				value={enabled}
				tooltip={enabled ? `Disable ${itemLabel}` : `Enable ${itemLabel}`}
				setValue={setEnabled}
				small
			/>
		</div>
	)
}

interface CollapseButtonProps {
	itemLabel: string
	isCollapsed: boolean
	onClick: () => void
}

function CollapseButton({ itemLabel, isCollapsed, onClick }: CollapseButtonProps): React.JSX.Element {
	return (
		<Button
			variant="ghost"
			size="sm"
			className="p-1.5"
			onClick={onClick}
			title={isCollapsed ? `Expand ${itemLabel}` : `Collapse ${itemLabel}`}
		>
			<FontAwesomeIcon
				icon={faChevronDown}
				className={classNames('text-xs transition-transform duration-200', {
					'-rotate-90': isCollapsed,
					'rotate-0': !isCollapsed,
				})}
			/>
		</Button>
	)
}

export const EditorRow = {
	Root,
	Header,
	Badge,
	Title,
	PathLine,
	Name,
	NoteControls,
	DuplicateButton,
	RemoveButton,
	EnabledSwitch,
	CollapseButton,
}
