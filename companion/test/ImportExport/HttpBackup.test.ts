import { once } from 'node:events'
import http from 'node:http'
import { gunzipSync } from 'node:zlib'
import { describe, expect, test, vi } from 'vitest'
import yaml from 'yaml'
import { EXPORT_VERSION, type ExportFull } from '@companion-app/shared/Model/Export/Latest.js'
import { postExport } from '../../lib/ImportExport/HttpBackup.js'

const data: ExportFull = { version: EXPORT_VERSION, type: 'full', notes: 'café' }
const filename = 'nightly.companionconfig'

async function listen(server: http.Server): Promise<URL> {
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	const address = server.address()
	if (!address || typeof address === 'string') throw new Error('Missing port')
	return new URL(`http://127.0.0.1:${address.port}/backups?key=test`)
}

describe('postExport', () => {
	test.each([
		['json', 'application/json'],
		['yaml', 'application/yaml'],
		['json-gz', 'application/gzip'],
	] as const)('posts a restorable %s body and returns the byte count', async (format, contentType) => {
		const chunks: Buffer[] = []
		let request: http.IncomingMessage | undefined
		await using server = http.createServer((req, res) => {
			request = req
			req.on('data', (chunk: Buffer) => chunks.push(chunk))
			req.on('end', () => res.writeHead(201).end())
		})
		const size = await postExport(await listen(server), data, format, filename)

		expect(request?.method).toBe('POST')
		expect(request?.url).toBe('/backups?key=test')
		expect(request?.headers['content-type']).toBe(contentType)
		expect(request?.headers['content-disposition']).toContain(`filename="${filename}"`)
		const body = Buffer.concat(chunks)
		expect(size).toBe(body.length)
		const text = (format === 'json-gz' ? gunzipSync(body) : body).toString()
		expect(format === 'yaml' ? yaml.parse(text) : JSON.parse(text)).toEqual(data)
	})

	test.each([307, 503])('fails on HTTP %i without following redirects', async (status) => {
		let requests = 0
		await using server = http.createServer((req, res) => {
			requests++
			req.resume()
			res.writeHead(status, { Location: '/other' }).end()
		})
		await expect(postExport(await listen(server), data, 'json-gz', filename)).rejects.toThrow(`HTTP ${status}`)
		expect(requests).toBe(1)
	})

	test.each(['json', 'json-gz'] as const)('rejects a protocol upgrade during a %s upload', async (format) => {
		await using server = http.createServer((req, res) => {
			req.resume()
			req.on('end', () => res.writeHead(101, { Connection: 'Upgrade', Upgrade: 'other' }).end())
		})
		await expect(postExport(await listen(server), data, format, filename)).rejects.toThrow(
			/closed without an HTTP response/
		)
	})

	test('aborts a stalled upload', async () => {
		const controller = new AbortController()
		await using server = http.createServer(() => controller.abort())
		const url = await listen(server)
		using timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
		await expect(postExport(url, data, 'json', filename)).rejects.toThrow(/timed out/)
		expect(timeout).toHaveBeenCalledWith(30_000)
	})
})
