import './Kbd.css'

interface KbdProps {
	children: React.ReactNode
}

/** A key on the keyboard, drawn as a small keycap: for shortcut hints alongside the thing they do */
export function Kbd({ children }: KbdProps): React.JSX.Element {
	return <kbd className="kbd">{children}</kbd>
}
