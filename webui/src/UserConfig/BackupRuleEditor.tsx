import { faPlay, faTrash } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { observer } from 'mobx-react-lite'
import { useCallback, useContext, useId, useRef, useState } from 'react'
import type { BackupRuleSettings, PreviousBackupInfo } from '@companion-app/shared/Model/UserConfigModel.js'
import { keyValueChange } from '@companion-app/shared/Util/KeyValue.js'
import { StaticAlert } from '~/Components/Alert.js'
import { Button } from '~/Components/Button'
import { SimpleDropdownInputField } from '~/Components/DropdownInputFieldSimple.js'
import { EditSectionCard } from '~/Components/EditSectionCard.js'
import { FormLabel } from '~/Components/Form.js'
import { GenericConfirmModal, type GenericConfirmModalRef } from '~/Components/GenericConfirmModal.js'
import { Table } from '~/Components/Table.js'
import { formatFileSize } from '~/Helpers/FileUpload.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { getErrorMessage, logUnexpectedError } from '~/Resources/TRPCErrors'
import { NumberInputField } from '../Components/NumberInputField.js'
import { TextInputField, TextInputFieldSimple } from '../Components/TextInputField.js'
import { RootAppStoreContext } from '../Stores/RootAppStore.js'
import { backupTypes } from './BackupConstants.js'

interface PreviousBackupRowProps {
	backup: PreviousBackupInfo
	ruleId: string
}

const PreviousBackupRow = observer(function PreviousBackupRow({ backup, ruleId }: PreviousBackupRowProps) {
	const { notifier } = useContext(RootAppStoreContext)

	const confirmModalRef = useRef<GenericConfirmModalRef>(null)
	const deleteBackupFileMutation = useMutationExt(trpc.importExport.backupRules.deleteBackupFile.mutationOptions())

	const deleteBackup = useCallback(() => {
		confirmModalRef.current?.show(
			'Delete Backup',
			'Are you sure you want to delete this backup file?',
			'Delete',
			() => {
				deleteBackupFileMutation.mutateAsync({ ruleId, filePath: backup.filePath }).catch((err) => {
					console.error('Error deleting backup:', err)
					notifier.show('Error', `Failed to delete backup file: ${err.message || err}`, 5000)
				})
			}
		)
	}, [deleteBackupFileMutation, notifier, ruleId, backup.filePath])

	const getFileName = (filePath: string): string => {
		return filePath.split('/').pop() || filePath
	}

	return (
		<tr className="hover:bg-surface-hover/60 transition-colors">
			<td className="py-2.5 px-3">
				<div title={getFileName(backup.filePath)} className="font-medium text-body text-xs truncate max-w-xs">
					{getFileName(backup.filePath)}
				</div>
				<div className="text-2xs text-muted mt-0.5">
					{new Date(backup.createdAt).toLocaleString()} •{' '}
					<span className="font-mono">{formatFileSize(backup.fileSize)}</span>
				</div>
			</td>
			<td className="whitespace-nowrap align-middle py-2.5 px-3 text-right">
				<Button color="danger" size="sm" onClick={deleteBackup} title="Delete backup" variant="ghost">
					<FontAwesomeIcon icon={faTrash} />
				</Button>
				<GenericConfirmModal ref={confirmModalRef} />
			</td>
		</tr>
	)
})

function FieldError({ message }: { message: string | undefined }): React.JSX.Element | null {
	if (message === undefined) return null
	return (
		<StaticAlert color="warning" className="edit-field-help text-xs">
			{message}
		</StaticAlert>
	)
}

interface BackupRuleEditorProps {
	ruleId: string
}

export const BackupRuleEditor = observer(function BackupRuleEditor({ ruleId }: BackupRuleEditorProps) {
	const { userConfig, notifier } = useContext(RootAppStoreContext)

	const updateRuleFieldMutation = useMutationExt(trpc.importExport.backupRules.updateRuleField.mutationOptions())
	const runBackupNowMutation = useMutationExt(trpc.importExport.backupRules.runBackupNow.mutationOptions())

	// Find the rule in the config
	const rule = userConfig.properties?.backups?.find((r) => r.id === ruleId)

	// Why the last change to each field was refused, until a change to it is accepted
	const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof BackupRuleSettings, string>>>({})

	// Function to update a specific field in the rule
	const updateField = useCallback(
		<K extends keyof BackupRuleSettings>(field: K, value: BackupRuleSettings[K]) => {
			updateRuleFieldMutation
				.mutateAsync({ ruleId, change: keyValueChange(field, value) })
				.then(() => setFieldErrors(({ [field]: _, ...others }) => others))
				.catch((err) => {
					logUnexpectedError('Error updating backup rule field', err)
					setFieldErrors((others) => ({ ...others, [field]: getErrorMessage(err) }))
				})
		},
		[updateRuleFieldMutation, ruleId]
	)

	// Function to run the backup rule immediately
	const runNow = useCallback(() => {
		runBackupNowMutation
			.mutateAsync({ ruleId })
			.then(() => {
				notifier.show('Success', 'Backup created successfully', 3000)
			})
			.catch((err) => {
				console.error('Error running backup now:', err)
				notifier.show('Error', `${err.message || err || 'Failed to create backup'}`, 5000)
			})
	}, [runBackupNowMutation, notifier, ruleId])

	const nameFieldId = useId()
	const cronFieldId = useId()
	const backupTypeFieldId = useId()
	const backupPathFieldId = useId()
	const backupNamePatternFieldId = useId()
	const keepFieldId = useId()

	// If no rule found, show message
	if (!rule) {
		return <StaticAlert color="warning">Backup rule not found</StaticAlert>
	}

	const previousBackups = [...(rule.previousBackups || [])].sort((a, b) => b.createdAt - a.createdAt)

	return (
		<div className="edit-panel">
			<EditSectionCard title="Rule Configuration">
				<div className="flex items-center justify-between gap-2">
					<p className="text-xs text-muted mb-0">Set rule name, schedule, and output destination.</p>
					<Button color="secondary" size="sm" onClick={runNow}>
						<FontAwesomeIcon icon={faPlay} className="me-1.5" />
						Run Now
					</Button>
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={nameFieldId}>Rule Name</FormLabel>
					<div className="min-w-0">
						<TextInputFieldSimple
							id={nameFieldId}
							value={rule.name}
							setValue={(value) => updateField('name', value)}
							checkValid={fieldErrors.name === undefined ? undefined : false}
						/>
					</div>
					<FieldError message={fieldErrors.name} />
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={cronFieldId}>Cron Schedule</FormLabel>
					<div className="min-w-0">
						<TextInputFieldSimple
							id={cronFieldId}
							value={rule.cron}
							setValue={(value) => updateField('cron', value)}
							checkValid={fieldErrors.cron === undefined ? undefined : false}
						/>
					</div>
					<FieldError message={fieldErrors.cron} />
					<small className="edit-field-help form-text text-muted block">
						Use cron syntax (e.g., <code className="text-2xs bg-surface-muted px-1 py-0.5 rounded">0 0 * * *</code> for
						daily at midnight). Use{' '}
						<a
							href="https://crontab.guru"
							target="_blank"
							rel="noopener noreferrer"
							className="text-primary hover:underline"
						>
							crontab guru
						</a>{' '}
						for help generating expressions.
					</small>
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={backupTypeFieldId}>Backup Type</FormLabel>
					<div className="min-w-0">
						<SimpleDropdownInputField
							id={backupTypeFieldId}
							value={rule.backupType}
							setValue={(value) => updateField('backupType', value)}
							choices={backupTypes}
						/>
					</div>
					{rule.backupType === 'db' && (
						<StaticAlert color="warning" className="edit-field-help text-xs">
							Raw backups are a direct copy of the database file. They cannot be restored through the web interface, but
							contain more internal database data than standard exports.
						</StaticAlert>
					)}
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={backupPathFieldId}>Backup Path</FormLabel>
					<div className="min-w-0">
						<TextInputFieldSimple
							id={backupPathFieldId}
							value={rule.backupPath}
							setValue={(value) => updateField('backupPath', value)}
						/>
					</div>
					<small className="edit-field-help form-text text-muted block">
						Directory path where backups will be saved. Leave empty for default location.
					</small>
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={backupNamePatternFieldId}>Backup Name Pattern</FormLabel>
					<div className="min-w-0">
						<TextInputField
							id={backupNamePatternFieldId}
							value={rule.backupNamePattern}
							setValue={(value) => updateField('backupNamePattern', value)}
							useVariables
						/>
					</div>
				</div>

				<div className="edit-field-row">
					<FormLabel htmlFor={keepFieldId}>Retention Count</FormLabel>
					<div className="min-w-0">
						<NumberInputField
							id={keepFieldId}
							value={rule.keep}
							min={1}
							setValue={(value) => updateField('keep', value)}
						/>
					</div>
					<FieldError message={fieldErrors.keep} />
					<small className="edit-field-help form-text text-muted block">
						Number of backup files to retain before automatically purging older backups.
					</small>
				</div>
			</EditSectionCard>

			<EditSectionCard title="Previous Backups" summary={`${previousBackups.length} saved`}>
				{rule.previousBackups && rule.previousBackups.length > 0 ? (
					<div className="overflow-hidden rounded-lg border border-border/70">
						<Table size="sm" className="mb-0">
							<tbody className="divide-y divide-border/60">
								{previousBackups.map((backup) => (
									<PreviousBackupRow key={`${backup.filePath}-${backup.createdAt}`} backup={backup} ruleId={ruleId} />
								))}
							</tbody>
						</Table>
					</div>
				) : (
					<div className="text-xs text-muted text-center py-4 italic">
						No backup files found yet. Backups will appear here as the rule runs.
					</div>
				)}
			</EditSectionCard>
		</div>
	)
})
