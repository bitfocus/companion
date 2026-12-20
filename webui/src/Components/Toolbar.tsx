/* eslint-disable react-refresh/only-export-components */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import './Toolbar.css'
import { Tooltip } from './Tooltip.js'

interface ToolbarRootProps {
	/** Vertical reads as a rail beside what it acts on; horizontal as a strip above it */
	orientation: 'horizontal' | 'vertical'
	/** 'sm' is icon-only and compact, for sitting alongside a canvas */
	size?: 'sm'
	className?: string
	children: React.ReactNode
}

function ToolbarRoot({ orientation, size, className, children }: ToolbarRootProps): React.JSX.Element {
	return (
		<div
			role="toolbar"
			aria-orientation={orientation}
			className={classNames('toolbar', `toolbar-${orientation}`, size && `toolbar-${size}`, className)}
		>
			{children}
		</div>
	)
}

interface ToolbarButtonProps {
	icon: Parameters<typeof FontAwesomeIcon>[0]['icon']
	title: string
	onClick: () => void
	/** Highlighted, either because it is the current mode or because a toggle is on */
	active?: boolean
	/** Mirrors `active` to assistive tech, for buttons that really are toggles */
	pressed?: boolean
	/** Names the button when its label is not rendered */
	ariaLabel?: string
	/** Marks a button whose action is live or irreversible */
	tone?: 'danger'
	disabled?: boolean
	/** Explains the disabling, in a tooltip. A disabled button emits no hover events of its own. */
	disabledReason?: string | null
	/**
	 * Told when the pointer or keyboard focus arrives on the button and leaves it, for a toolbar that describes its
	 * buttons elsewhere. The title is then only given to assistive tech, as a native tooltip would repeat it.
	 */
	onPreviewChange: ((previewing: boolean) => void) | null
}

function ToolbarButton({
	icon,
	title,
	onClick,
	active,
	pressed,
	ariaLabel,
	tone,
	disabled,
	disabledReason,
	onPreviewChange,
}: ToolbarButtonProps): React.JSX.Element {
	const button = (
		// eslint-disable-next-line react/forbid-elements -- Toolbar buttons have their own compact look
		<button
			type="button"
			title={disabledReason || onPreviewChange ? undefined : title}
			aria-label={ariaLabel ?? title}
			aria-description={onPreviewChange && ariaLabel ? title : undefined}
			aria-pressed={pressed ?? active}
			className={classNames('toolbar-button', { active, [`toolbar-button-${tone}`]: tone })}
			onClick={onClick}
			disabled={disabled}
			onPointerEnter={onPreviewChange ? () => onPreviewChange(true) : undefined}
			onPointerLeave={onPreviewChange ? () => onPreviewChange(false) : undefined}
			onFocus={onPreviewChange ? () => onPreviewChange(true) : undefined}
			onBlur={onPreviewChange ? () => onPreviewChange(false) : undefined}
		>
			<FontAwesomeIcon icon={icon} size="sm" />
		</button>
	)

	if (!disabledReason) return button

	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={<span className="toolbar-button-tooltip">{button}</span>} delay={300} />
			<Tooltip.Popup side="right" arrow size="md">
				{disabledReason}
			</Tooltip.Popup>
		</Tooltip.Root>
	)
}

function ToolbarSeparator(): React.JSX.Element {
	return <div className="toolbar-separator" />
}

/**
 * Keeps a set of buttons together. Only matters in a toolbar narrow enough to wrap, where without
 * this the break falls between arbitrary buttons rather than between groups.
 */
function ToolbarGroup({ children }: { children: React.ReactNode }): React.JSX.Element {
	return <div className="toolbar-group">{children}</div>
}

/**
 * Whatever goes at the far end of the bar, eg a cancel button: pushed there, and kept together, so a bar that
 * wraps moves the whole group rather than stranding one of its buttons.
 */
function ToolbarTail({ children }: { children: React.ReactNode }): React.JSX.Element {
	return <div className="toolbar-tail">{children}</div>
}

export const Toolbar = {
	Root: ToolbarRoot,
	Button: ToolbarButton,
	Separator: ToolbarSeparator,
	Group: ToolbarGroup,
	Tail: ToolbarTail,
}
