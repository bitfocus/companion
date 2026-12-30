import http from 'node:http'
import https from 'node:https'
import type { SomeExport } from '@companion-app/shared/Model/Export/Latest.js'
import type { ExportFormat } from '@companion-app/shared/Model/ExportFormat.js'
import { formatAttachmentFilename, prepareExport, streamExport } from './Util.js'

const contentTypes: Record<ExportFormat, string> = {
	json: 'application/json',
	'json-gz': 'application/gzip',
	yaml: 'application/yaml',
}

/** Stream directly to the configured endpoint. Never forward a backup to a redirect target. */
export async function postExport(url: URL, data: SomeExport, format: ExportFormat, fileName: string): Promise<number> {
	const prepared = prepareExport(data, format)
	const { asciiFilename, utf8Filename } = formatAttachmentFilename(fileName)
	const client = url.protocol === 'https:' ? https : http
	const signal = AbortSignal.timeout(30_000)
	const request = client.request(url, {
		method: 'POST',
		signal,
		headers: {
			'Content-Type': contentTypes[format],
			'Content-Disposition': `attachment; filename=${asciiFilename}; filename*=UTF-8''${utf8Filename}`,
		},
	})

	const response = new Promise<void>((resolve, reject) => {
		request.once('error', reject)
		// An unsolicited protocol upgrade can close the request without a response or error event.
		request.once('close', () => reject(new Error('Backup connection closed without an HTTP response')))
		request.once('response', (res) => {
			res.destroy()
			if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
				reject(new Error(`Backup upload failed with HTTP ${res.statusCode}`))
			} else if (!request.writableFinished) {
				reject(new Error('Server replied before the backup finished uploading'))
			} else {
				resolve()
			}
		})
	})

	try {
		if (prepared.kind === 'buffer') {
			request.end(prepared.data)
			await response
			return Buffer.byteLength(prepared.data)
		}

		const [size] = await Promise.all([streamExport(data, prepared.format, request), response])
		return size
	} catch (error) {
		request.destroy()
		if (signal.aborted) throw new Error('Backup upload timed out after 30 seconds')
		throw error
	}
}
