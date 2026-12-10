import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Convert an absolute file path into a `file://` url for `import()`.
 * Needed on windows (where `C:\...` isn't a valid specifier), and on every platform for paths containing
 * characters such as `#` or `%`, which would otherwise be interpreted as url syntax.
 */
function toImportSpecifier(modulePath: string): string {
	return isAbsolute(modulePath) ? pathToFileURL(modulePath).href : modulePath
}

export async function importModuleFromPath(modulePath: string): Promise<any> {
	return import(toImportSpecifier(modulePath))
}
