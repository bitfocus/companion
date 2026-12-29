import { useMemo } from 'react'
import type { JsonValue } from 'type-fest'
import type { GenericConfirmModalRef } from '~/Components/GenericConfirmModal'
import { useMutationErrorHandler } from '~/Hooks/useMutationErrorHandler'
import { trpc, useMutationExt } from '~/Resources/TRPC'

export interface CustomVariablesApi {
	doDelete: (name: string) => void
	setDescription: (name: string, value: string) => void
	setNotes: (name: string, notes: string) => void
	setStartupValue: (name: string, value: JsonValue | undefined) => void
	setCurrentValue: (name: string, value: JsonValue | undefined) => void
	setPersistenceValue: (name: string, persisted: boolean) => void
}

export function useCustomVariablesApi(
	confirmModalRef: React.RefObject<GenericConfirmModalRef | null>
): CustomVariablesApi {
	const setDefaultMutation = useMutationExt(trpc.customVariables.setDefault.mutationOptions())
	const setCurrentMutation = useMutationExt(trpc.customVariables.setCurrent.mutationOptions())
	const setPersistenceMutation = useMutationExt(trpc.customVariables.setPersistence.mutationOptions())
	const setDescriptionMutation = useMutationExt(trpc.customVariables.setDescription.mutationOptions())
	const setNotesMutation = useMutationExt(trpc.customVariables.setNotes.mutationOptions())
	const deleteMutation = useMutationExt(trpc.customVariables.delete.mutationOptions())
	const handleError = useMutationErrorHandler()

	return useMemo(
		() =>
			({
				setStartupValue: (name: string, value: JsonValue | undefined) => {
					setDefaultMutation.mutateAsync({ name, value }).catch(handleError('Failed to update variable'))
				},
				setCurrentValue: (name: string, value: JsonValue | undefined) => {
					setCurrentMutation.mutateAsync({ name, value }).catch(handleError('Failed to update variable'))
				},

				setPersistenceValue: (name: string, value: boolean) => {
					setPersistenceMutation.mutateAsync({ name, value }).catch(handleError('Failed to update variable'))
				},

				setDescription: (name: string, description: string) => {
					setDescriptionMutation
						.mutateAsync({ name, description })
						.catch(handleError('Failed to update variable description'))
				},
				setNotes: (name: string, notes: string) => {
					setNotesMutation.mutateAsync({ name, notes }).catch(handleError('Failed to update variable notes'))
				},

				doDelete: (name: string) => {
					confirmModalRef.current?.show(
						'Delete variable',
						`Are you sure you want to delete the custom variable "${name}"?`,
						'Delete',
						() => {
							deleteMutation.mutateAsync({ name }).catch(handleError('Failed to delete variable'))
						}
					)
				},
			}) satisfies CustomVariablesApi,
		[
			setDefaultMutation,
			setCurrentMutation,
			setPersistenceMutation,
			setDescriptionMutation,
			setNotesMutation,
			deleteMutation,
			confirmModalRef,
			handleError,
		]
	)
}
