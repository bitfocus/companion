import { useMemo } from 'react'
import { compileRegex } from '@companion-module/host/validate'

/** Compile a regex given as a string (as a field definition has it), or use one which is already compiled */
export function useRegex(regex: string | RegExp | undefined): RegExp | null {
	return useMemo(() => (regex instanceof RegExp ? regex : compileRegex(regex)), [regex])
}
