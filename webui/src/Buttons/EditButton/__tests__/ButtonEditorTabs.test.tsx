import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreateBankControlId } from '@companion-app/shared/ControlId.js'
import type { NormalButtonSteps } from '@companion-app/shared/Model/ButtonModel.js'
import { ButtonEditorTabs } from '../ButtonEditorTabs.js'
import { LiveStepLabel } from '../LiveStep.js'

const { renameMutation } = vi.hoisted(() => ({
	renameMutation: { mutateAsync: vi.fn().mockResolvedValue(true) },
}))

vi.mock('~/Resources/TRPC.js', () => ({
	trpc: { controls: { steps: { rename: { mutationOptions: () => ({}) } } } },
	useMutationExt: () => renameMutation,
}))

vi.mock('~/Services/Controls/ControlActionStepsAndSetsService.js', () => ({
	useControlActionStepsAndSetsService: () => ({}),
}))

vi.mock('~/Components/GenericConfirmModal.js', () => ({ GenericConfirmModal: () => null }))
vi.mock('../ControlActionStepTab.js', () => ({ ControlActionStepTab: () => null }))

type EditorProps = ComponentProps<typeof ButtonEditorTabs>

function editorProps(name?: string): EditorProps {
	return {
		controlId: CreateBankControlId('1-0-0'),
		location: { pageNumber: 1, row: 0, column: 0 },
		steps: {
			0: {
				options: { name },
				action_sets: {
					down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
					up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
					rotate_left: { type: 'rotate', executionMode: 'concurrent', actions: [] },
					rotate_right: { type: 'rotate', executionMode: 'concurrent', actions: [] },
				},
			},
		},
		disabledSetStep: false,
		runtimeProps: { current_step_id: '0' },
		rotaryActions: false,
		localVariablesStore: {} as EditorProps['localVariablesStore'],
		activeMainTab: 'actions',
		stepId: null,
		setStepId: vi.fn(),
	}
}

beforeEach(() => {
	localStorage.clear()
	vi.clearAllMocks()
})

afterEach(() => vi.restoreAllMocks())

describe('inline step renaming', () => {
	it('opens on double-click with focus and the measured tab dimensions', async () => {
		const user = userEvent.setup()
		render(<ButtonEditorTabs {...editorProps()} />)
		const tab = screen.getByRole('button', { name: 'Step 1' })
		vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 224, 30))

		await user.click(tab)
		expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

		await user.dblClick(tab)

		const input = screen.getByRole('textbox')
		expect(input).toHaveFocus()
		expect(input).toHaveValue('')
		expect(input.closest('.button-step-rename')).toHaveStyle({ width: '224px', height: '30px' })
		expect(renameMutation.mutateAsync).not.toHaveBeenCalled()
	})

	it.each(['blur', 'Enter', 'Escape'] as const)('exits editing on %s while retaining the saved name', async (exit) => {
		const user = userEvent.setup()
		const { rerender } = render(<ButtonEditorTabs {...editorProps('Intro')} />)
		await user.dblClick(screen.getByRole('button', { name: 'Intro (1)' }))
		const input = screen.getByRole('textbox')
		expect(input).toHaveValue('Intro')

		await user.clear(input)
		await user.type(input, 'Opening')
		expect(renameMutation.mutateAsync).toHaveBeenLastCalledWith({
			controlId: CreateBankControlId('1-0-0'),
			stepId: '0',
			newName: 'Opening',
		})
		// Simulate the saved configuration arriving from the server before leaving the field.
		rerender(<ButtonEditorTabs {...editorProps('Opening')} />)
		const renameCount = renameMutation.mutateAsync.mock.calls.length

		if (exit === 'blur') await user.tab()
		else await user.keyboard(`{${exit}}`)

		expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
		expect(screen.getByRole('button', { name: 'Opening (1)' })).toBeInTheDocument()
		expect(renameMutation.mutateAsync).toHaveBeenCalledTimes(renameCount)
	})
})

describe('the live step in the editor header', () => {
	function makeSteps(...names: (string | undefined)[]): NormalButtonSteps {
		return Object.fromEntries(
			names.map((name, i) => [
				String(i),
				{
					options: { name },
					action_sets: {
						down: { type: 'press', executionMode: 'concurrent', controlEvents: true, actions: [] },
						up: { type: 'release', executionMode: 'concurrent', controlEvents: true, actions: [] },
						rotate_left: { type: 'rotate', executionMode: 'concurrent', actions: [] },
						rotate_right: { type: 'rotate', executionMode: 'concurrent', actions: [] },
					},
				},
			])
		)
	}

	it('says nothing for a button with one step, which has no other step to be on', () => {
		const { container } = render(<LiveStepLabel steps={makeSteps(undefined)} currentStepId="0" />)

		expect(container).toBeEmptyDOMElement()
	})

	it('says which step of how many the button is on', () => {
		render(<LiveStepLabel steps={makeSteps(undefined, undefined, undefined)} currentStepId="1" />)

		expect(screen.getByText('Step 2/3')).toBeInTheDocument()
		expect(screen.getByTitle('Live step: step 2 of 3')).toBeInTheDocument()
	})

	it('uses the name of a named step', () => {
		render(<LiveStepLabel steps={makeSteps('Off', 'On')} currentStepId="1" />)

		expect(screen.getByText('On · 2/2')).toBeInTheDocument()
		expect(screen.getByTitle('Live step: On, step 2 of 2')).toBeInTheDocument()
	})

	it('says nothing when the live step is not one it knows of yet', () => {
		const { container } = render(<LiveStepLabel steps={makeSteps(undefined, undefined)} currentStepId="9" />)

		expect(container).toBeEmptyDOMElement()
	})
})

describe('which step is edited', () => {
	function twoStepProps(stepId: string | null): EditorProps {
		const props = editorProps()
		return {
			...props,
			steps: { ...props.steps, 1: { ...props.steps[0], options: { name: 'Second' } } },
			stepId,
		}
	}

	const stepButton = (name: string) => screen.getByRole('button', { name })

	it('is the first step when none is named', () => {
		render(<ButtonEditorTabs {...twoStepProps(null)} />)

		expect(stepButton('Step 1')).toHaveAttribute('aria-pressed', 'true')
	})

	it('is the step named', () => {
		render(<ButtonEditorTabs {...twoStepProps('1')} />)

		expect(stepButton('Second (2)')).toHaveAttribute('aria-pressed', 'true')
	})

	it('is named when chosen, with the first named as none so a link to a button opens on it', async () => {
		const user = userEvent.setup()
		const props = twoStepProps('1')
		render(<ButtonEditorTabs {...props} />)

		await user.click(stepButton('Step 1'))
		expect(props.setStepId).toHaveBeenLastCalledWith(null)

		await user.click(stepButton('Second (2)'))
		expect(props.setStepId).toHaveBeenLastCalledWith('1')
	})

	it('goes back to the first when the step named has gone, and says so', () => {
		const props = twoStepProps('7')
		render(<ButtonEditorTabs {...props} />)

		expect(stepButton('Step 1')).toHaveAttribute('aria-pressed', 'true')
		expect(props.setStepId).toHaveBeenCalledWith(null)
	})
})
