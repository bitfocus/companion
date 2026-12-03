import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { EditorRow, useNoteEditor } from '../EditorRow.js'

function TestControls({
	setHeadline,
	isCollapsed,
}: {
	setHeadline: ((headline: string) => void) | null
	isCollapsed: boolean
}) {
	const note = useNoteEditor()
	return (
		<EditorRow.NoteControls
			itemLabel="action"
			note={note}
			headline="Fade in"
			setHeadline={setHeadline}
			isCollapsed={isCollapsed}
			readonly={false}
		>
			<button>Duplicate</button>
		</EditorRow.NoteControls>
	)
}

describe('EditorRow.NoteControls', () => {
	it('shows the note button before the other controls', () => {
		render(<TestControls setHeadline={vi.fn()} isCollapsed={false} />)

		expect(screen.getByTitle('Edit note')).toBeInTheDocument()
		expect(screen.getByText('Duplicate')).toBeInTheDocument()
	})

	it('shows only the clear button while the note is edited, so the field has the room', async () => {
		const setHeadline = vi.fn()
		render(<TestControls setHeadline={setHeadline} isCollapsed={false} />)

		await userEvent.click(screen.getByTitle('Edit note'))

		expect(screen.queryByText('Duplicate')).not.toBeInTheDocument()
		expect(screen.queryByTitle('Edit note')).not.toBeInTheDocument()

		await userEvent.click(screen.getByTitle('Clear note'))
		expect(setHeadline).toHaveBeenCalledWith('')
		expect(screen.getByText('Duplicate')).toBeInTheDocument()
	})

	it('has no note button when the note cannot be changed', () => {
		render(<TestControls setHeadline={null} isCollapsed={false} />)

		expect(screen.queryByTitle('Edit note')).not.toBeInTheDocument()
		expect(screen.getByText('Duplicate')).toBeInTheDocument()
	})

	it('has no note button on a collapsed row', () => {
		render(<TestControls setHeadline={vi.fn()} isCollapsed={true} />)

		expect(screen.queryByTitle('Edit note')).not.toBeInTheDocument()
		expect(screen.getByText('Duplicate')).toBeInTheDocument()
	})
})
