import { createFileRoute, redirect } from '@tanstack/react-router'
import { getLastButtonsView } from '~/Buttons/GridPageNavigation.js'

// Straight to wherever the buttons page was left, before anything is drawn for the bare URL
export const Route = createFileRoute('/_app/buttons/')({
	beforeLoad: () => {
		throw redirect({ to: '/buttons/$', params: { _splat: getLastButtonsView() }, replace: true })
	},
})
