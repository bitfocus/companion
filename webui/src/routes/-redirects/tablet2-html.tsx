import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/tablet2.html')({
	loader: () => {
		throw redirect({
			to: '/tablet',
			// Keep the view configuration (pages, rows, columns, ...) from the old tablet urls
			search: true,
		})
	},
})
