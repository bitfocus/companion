import { faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import classNames from 'classnames'
import { nanoid } from 'nanoid'
import { useCallback, useId, useMemo, useRef } from 'react'
import type { JsonValue } from 'type-fest'
import type { EntityModelType } from '@companion-app/shared/Model/EntityModel.js'
import type { InternalInputFieldTable, SomeCompanionInputField } from '@companion-app/shared/Model/Options.js'
import { getInputFeatures } from '~/Controls/InputFeatures.js'
import type { LocalVariablesStore } from '~/Controls/LocalVariablesStore.js'
import { OptionsInputControl } from '~/Controls/OptionsInputControl.js'
import { usePendingValue } from '~/Hooks/usePendingValue.js'
import { Button } from './Button.js'
import { FormLabel } from './Form.js'
import { Table } from './Table.js'

function columnDefault(col: SomeCompanionInputField): JsonValue {
	if ('default' in col && col.default !== undefined) return col.default
	return null
}

function newRow(columns: SomeCompanionInputField[]): Record<string, JsonValue> {
	const row: Record<string, JsonValue> = { _id: nanoid() }
	for (const col of columns) row[col.id] = columnDefault(col)
	return row
}

function firstNumberColId(columns: SomeCompanionInputField[]): string | undefined {
	return columns.find((c) => c.type === 'number')?.id
}

interface TableInputFieldProps {
	definition: InternalInputFieldTable
	value: Record<string, JsonValue>[] | undefined
	/** Rejects if the value couldn't be saved */
	setValue: (rows: Record<string, JsonValue>[]) => Promise<void> | void
	disabled?: boolean
	localVariablesStore: LocalVariablesStore | null
	entityType: EntityModelType | null
	isLocatedInGrid: boolean
}

export function TableInputField({
	definition,
	value,
	setValue,
	disabled,
	localVariablesStore,
	entityType,
	isLocatedInGrid,
}: TableInputFieldProps): React.JSX.Element {
	const { columns } = definition
	const baseId = useId()
	const sortColId = useMemo(() => firstNumberColId(columns), [columns])

	// Each edit replaces the whole table, so a quick second one must build on the first
	const [currentValue, commit] = usePendingValue(value, setValue)

	const sortedRows = useMemo(() => {
		const rows = currentValue ?? []
		if (!sortColId) return rows
		return [...rows].sort((a, b) => Number(a[sortColId] ?? 0) - Number(b[sortColId] ?? 0))
	}, [currentValue, sortColId])

	const sortedRowsRef = useRef(sortedRows)
	sortedRowsRef.current = sortedRows

	const currentValueRef = useRef(currentValue)
	currentValueRef.current = currentValue

	const addRow = useCallback(() => {
		commit([...(currentValueRef.current ?? []), newRow(columns)])
	}, [columns, commit])

	const removeRow = useCallback(
		(rowIndex: number) => {
			commit(sortedRowsRef.current.filter((_, i) => i !== rowIndex))
		},
		[commit]
	)

	const updateCell = useCallback(
		(rowIndex: number, colId: string, cellValue: JsonValue | undefined) => {
			commit(
				sortedRowsRef.current.map((row, i) => {
					if (i !== rowIndex) return row
					// A cleared cell has no value, as it would once sent as JSON
					const { [colId]: _cleared, ...rest } = row
					return cellValue === undefined ? rest : { ...rest, [colId]: cellValue }
				})
			)
		},
		[commit]
	)

	return (
		<div>
			{sortedRows.length > 0 && (
				// Fixed, as an input's intrinsic width would otherwise stop a column shrinking to fit the panel. The other
				// columns share the width a number (whose value would be hidden by its steppers) leaves
				<Table size="sm" responsive={false} className="mb-1 table-fixed">
					<thead>
						<tr>
							{columns.map((col) => (
								<th
									key={col.id}
									className={classNames('font-normal text-muted ps-0', { 'w-20': col.type === 'number' })}
								>
									{col.label}
								</th>
							))}
							<th className="w-11" />
						</tr>
					</thead>
					<tbody>
						{sortedRows.map((row, rowIndex) => (
							<tr key={(row['_id'] as string | undefined) ?? rowIndex}>
								{columns.map((col) => (
									<td key={col.id} className="ps-0">
										{/* The column header shows the label, this names the input */}
										<FormLabel htmlFor={`${baseId}-${rowIndex}-${col.id}`} className="sr-only">
											{col.label}
										</FormLabel>
										<OptionsInputControl
											inputId={`${baseId}-${rowIndex}-${col.id}`}
											isLocatedInGrid={isLocatedInGrid}
											entityType={entityType}
											option={col}
											value={row[col.id]}
											setValue={(v) => updateCell(rowIndex, col.id, v)}
											readonly={disabled}
											localVariablesStore={localVariablesStore}
											features={getInputFeatures(col)}
										/>
									</td>
								))}
								<td className="ps-1 align-middle">
									<Button
										color="danger"
										size="sm"
										onClick={() => removeRow(rowIndex)}
										disabled={disabled}
										title="Remove row"
										variant="ghost"
									>
										<FontAwesomeIcon icon={faTrash} />
									</Button>
								</td>
							</tr>
						))}
					</tbody>
				</Table>
			)}
			<Button color="secondary" size="sm" onClick={addRow} disabled={disabled}>
				<FontAwesomeIcon icon={faPlus} className="me-1" />
				Add row
			</Button>
		</div>
	)
}
