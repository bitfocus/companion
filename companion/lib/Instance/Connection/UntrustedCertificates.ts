import isEqual from 'fast-deep-equal'
import type { InstanceConfig } from '@companion-app/shared/Model/Instance.js'
import {
	UntrustedCertificateSchema,
	type SomeCompanionInputField,
	type UntrustedCertificate,
} from '@companion-app/shared/Model/Options.js'
import type { ReportUntrustedCertificateMessage } from './IpcTypesNew.js'

export type UntrustedCertificateReportResult =
	| { type: 'unchanged' }
	| { type: 'rejected'; reason: string }
	| { type: 'reported'; certificate: UntrustedCertificate }
	| { type: 'cleared' }

/**
 * The certificates a connection reported as not trusted, by the id of their tls-trust field. Kept in memory only: the
 * module reports them again once it is running
 */
export class UntrustedCertificateReports {
	readonly #certificates = new Map<string, UntrustedCertificate>()
	/** The config the module was last given, to tell which tls-trust values changed */
	#lastConfig: InstanceConfig['config'] = {}

	get certificates(): ReadonlyMap<string, UntrustedCertificate> {
		return this.#certificates
	}

	/**
	 * Apply a report from the module. The module process is not trusted, so it must be for one of its tls-trust fields
	 * @param fields The static config fields of the module, or null when it has none
	 */
	report(
		fields: SomeCompanionInputField[] | null,
		msg: ReportUntrustedCertificateMessage
	): UntrustedCertificateReportResult {
		const field = fields?.find((field) => field.id === msg.fieldId)
		if (field?.type !== 'tls-trust') {
			return { type: 'rejected', reason: `"${msg.fieldId}" is not a tls-trust config field` }
		}

		if (msg.certificate === null) {
			return this.#certificates.delete(msg.fieldId) ? { type: 'cleared' } : { type: 'unchanged' }
		}

		const parsed = UntrustedCertificateSchema.safeParse(msg.certificate)
		if (!parsed.success) return { type: 'rejected', reason: `the certificate for "${msg.fieldId}" is malformed` }

		this.#certificates.set(msg.fieldId, parsed.data)
		return { type: 'reported', certificate: parsed.data }
	}

	/**
	 * The module has been given a config. A report is for the value of its field when it was made, so a change of that
	 * value clears it
	 * @returns whether any report was cleared
	 */
	configChanged(config: InstanceConfig['config']): boolean {
		let cleared = false
		for (const fieldId of this.#certificates.keys()) {
			if (!isEqual(config[fieldId], this.#lastConfig[fieldId])) {
				this.#certificates.delete(fieldId)
				cleared = true
			}
		}
		this.#lastConfig = config
		return cleared
	}

	/**
	 * Forget every report, as the module has stopped
	 * @returns whether there were any
	 */
	clear(): boolean {
		const hadAny = this.#certificates.size > 0
		this.#certificates.clear()
		return hadAny
	}
}

/**
 * Show the certificate the module reported as not trusted in each tls-trust field, for the user to approve.
 * Unlike the config panel overlay, these exist whether or not a config panel is open
 */
export function applyUntrustedCertificates(
	fields: SomeCompanionInputField[],
	certificates: ReadonlyMap<string, UntrustedCertificate>
): SomeCompanionInputField[] {
	if (certificates.size === 0) return fields

	return fields.map((field): SomeCompanionInputField => {
		if (field.type !== 'tls-trust') return field

		const certificate = certificates.get(field.id)
		return certificate ? { ...field, untrustedCertificate: certificate } : field
	})
}
