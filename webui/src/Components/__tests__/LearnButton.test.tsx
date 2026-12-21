import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { RootAppStoreContext, type RootAppStore } from '~/Stores/RootAppStore.js'
import { LearnButton } from '../LearnButton.js'

function renderLearnButton(activeLearns: string[], doCancel: (() => void) | undefined) {
	const doLearn = vi.fn()
	const store = { activeLearns: new Set(activeLearns) } as unknown as RootAppStore
	render(
		<RootAppStoreContext.Provider value={store}>
			<LearnButton id="learn-1" disabled={false} doLearn={doLearn} doCancel={doCancel} />
		</RootAppStoreContext.Provider>
	)
	return { doLearn, button: screen.getByRole('button') }
}

describe('LearnButton', () => {
	it('learns when idle', async () => {
		const doCancel = vi.fn()
		const { doLearn, button } = renderLearnButton([], doCancel)

		expect(button).toHaveAttribute('title', 'Capture the current values from the device')
		expect(button).toHaveAttribute('aria-pressed', 'false')

		await userEvent.click(button)
		expect(doLearn).toHaveBeenCalledOnce()
		expect(doCancel).not.toHaveBeenCalled()
	})

	it('cancels while its learn is running', async () => {
		const doCancel = vi.fn()
		const { doLearn, button } = renderLearnButton(['learn-1'], doCancel)

		expect(button).toHaveAttribute('title', 'Cancel capturing the current values')
		expect(button).toHaveAttribute('aria-pressed', 'true')

		await userEvent.click(button)
		expect(doCancel).toHaveBeenCalledOnce()
		expect(doLearn).not.toHaveBeenCalled()
	})

	it('is disabled while running when the learn cannot be cancelled', () => {
		const { button } = renderLearnButton(['learn-1'], undefined)

		expect(button).toBeDisabled()
	})
})
