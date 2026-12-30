import type { Decorator, Preview } from '@storybook/react-vite'
import '../src/tailwind.css'
import './preview.css'
import alignmentImg from '../src/scss/img/alignment.png'
import checkImg from '../src/scss/img/check.svg?no-inline'
import indeterminateImg from '../src/scss/img/indeterminate.svg?no-inline'

document.body.style.setProperty('--companion-img-alignment', `url(${alignmentImg})`)
document.body.style.setProperty('--companion-img-check', `url(${checkImg})`)
document.body.style.setProperty('--companion-img-indeterminate', `url(${indeterminateImg})`)

/** Show stories in light or dark mode, from the toolbar, the same way the app does: `data-theme` on <html> */
const withColorMode: Decorator = (Story, context) => {
	const mode = context.globals.colorMode === 'dark' ? 'dark' : 'light'
	document.documentElement.dataset.theme = mode
	document.documentElement.style.colorScheme = mode
	return Story()
}

const preview: Preview = {
	globalTypes: {
		colorMode: {
			description: 'Color mode',
			toolbar: {
				title: 'Color mode',
				icon: 'mirror',
				items: [
					{ value: 'light', title: 'Light', icon: 'sun' },
					{ value: 'dark', title: 'Dark', icon: 'moon' },
				],
				dynamicTitle: true,
			},
		},
	},
	initialGlobals: {
		colorMode: 'light',
	},
	decorators: [withColorMode],
	parameters: {
		controls: {
			matchers: {
				color: /(background|color)$/i,
				date: /Date$/i,
			},
		},
	},
}

export default preview
