import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/tablet2.html')({
	loader: () => {
		throw redirect({
			to: '/tablet',
			// Keep the view configuration (pages, rows, columns, ...) from the old tablet urls.
			// Take the first value of any repeated parameter (?pages=1&pages=2 -> ?pages=1) so the
			// TabletView range parser keeps selecting a single page instead of showing all of them.
			search: (current) => {
				const search: Record<string, unknown> = {}
				const source = (current as Record<string, unknown> | undefined) ?? {}
				for (const [key, value] of Object.entries(source)) {
					if (Array.isArray(value)) {
						search[key] = value[0]
					} else if (typeof value === 'string' && value.includes(',')) {
						search[key] = value.split(',')[0]
					} else {
						search[key] = value
					}
				}
				return search
			},
		})
	},
})
