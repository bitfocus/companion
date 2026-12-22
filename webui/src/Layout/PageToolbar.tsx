import './PageToolbar.css'

export interface PageToolbarProps {
	children: React.ReactNode
}

/** The muted card a list page puts above its list, holding the page's primary actions, search and a short description. */
export function PageToolbar({ children }: PageToolbarProps): React.JSX.Element {
	return <div className="page-toolbar">{children}</div>
}
