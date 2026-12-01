import z from 'zod'
import { EXPORT_V17, SomeExportV17Schema } from './ExportV17.js'
import {
	EXPORT_V18,
	SomeExportV18Schema,
	type ExportV18FullSchema,
	type ExportV18PageContentSchema,
	type ExportV18PageModelSchema,
	type ExportV18TriggersListSchema,
} from './ExportV18.js'
import { convertExportV17ToV18 } from './Upgrade/v17tov18.js'

// The latest version of the export format. A new version repoints these, and SomeExportSchema becomes a
// discriminated union on `version` of the new version's schema and the previous one with a transform migrating it

/** The version exports are made with */
export const EXPORT_VERSION = EXPORT_V18

/**
 * The exact schema of each version of the export format. Once released, a version may only change compatibly, which
 * a snapshot test checks
 */
export const ExportSchemaByVersion: Record<number, z.ZodType> = {
	[EXPORT_V17]: SomeExportV17Schema,
	[EXPORT_V18]: SomeExportV18Schema,
}

/** Parses an export of any version described by a schema, giving the latest version */
export const SomeExportSchema = z.discriminatedUnion('version', [
	SomeExportV18Schema,
	SomeExportV17Schema.transform(convertExportV17ToV18),
])
export type SomeExport = z.output<typeof SomeExportSchema>

export type ExportFull = z.output<typeof ExportV18FullSchema>
export type ExportPageModel = z.output<typeof ExportV18PageModelSchema>
export type ExportTriggersList = z.output<typeof ExportV18TriggersListSchema>
export type ExportPageContent = z.output<typeof ExportV18PageContentSchema>
export type ExportControl = ExportPageContent['controls'][number][number]
export type ExportTriggers = NonNullable<ExportFull['triggers']>
export type ExportTriggerContent = ExportTriggers['items'][string]
export type ExportConnections = NonNullable<ExportFull['connections']>
export type ExportInstances = ExportConnections['items']
export type ExportInstance = ExportInstances[string]
export type ExportSurface = NonNullable<ExportFull['surfaces']>[string]
export type ExportSurfaceGroupConfig = NonNullable<ExportFull['surfaceGroups']>[string]
