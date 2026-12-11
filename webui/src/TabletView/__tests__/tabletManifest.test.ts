import { beforeEach, describe, expect, it, vi } from 'vitest'

const BASE_MANIFEST = {
	short_name: 'companion',
	name: 'bitfocus companion',
	icons: [{ src: 'img/icons/128x128.png', type: 'image/png', sizes: '128x128' }],
	background_color: '#000000',
	display: 'standalone',
	scope: './',
	theme_color: '#000000',
	orientation: 'landscape-primary',
}

const DATA_URL_PREFIX = 'data:application/manifest+json,'

async function importHelper() {
	// The base manifest is cached per module, so each test gets a fresh module
	vi.resetModules()
	return import('../tabletManifest.js')
}

function decodeManifest(dataUrl: string): Record<string, any> {
	expect(dataUrl.startsWith(DATA_URL_PREFIX)).toBe(true)
	return JSON.parse(decodeURIComponent(dataUrl.slice(DATA_URL_PREFIX.length)))
}

describe('tabletManifest', () => {
	beforeEach(() => {
		document.head.innerHTML = ''
		vi.unstubAllGlobals()
	})

	it('points the manifest at the view and makes its urls absolute', async () => {
		const { buildTabletManifest } = await importHelper()

		const manifestUrl = new URL('https://companion.example:8000/manifest.json')
		const startUrl = new URL('https://companion.example:8000/tablet?pages=1..6&noconfigure=1')
		const manifest = buildTabletManifest(BASE_MANIFEST, startUrl, manifestUrl)

		expect(manifest.start_url).toBe(startUrl.href)
		expect(manifest.scope).toBe('https://companion.example:8000/')
		expect(manifest.icons).toEqual([
			{ src: 'https://companion.example:8000/img/icons/128x128.png', type: 'image/png', sizes: '128x128' },
		])
		expect(manifest.name).toBe('bitfocus companion')
	})

	it('encodes the manifest as a manifest+json data url', async () => {
		const { manifestToDataUrl } = await importHelper()

		const manifest = { name: 'test', start_url: 'https://example.com/tablet?pages=1' }
		expect(decodeManifest(manifestToDataUrl(manifest))).toEqual(manifest)
	})

	it('updates the existing manifest link to the current view', async () => {
		const fetchMock = vi.fn(async () => ({ ok: true, json: async () => BASE_MANIFEST }))
		vi.stubGlobal('fetch', fetchMock)

		const link = document.createElement('link')
		link.rel = 'manifest'
		link.href = '/manifest.json'
		document.head.append(link)

		const { applyTabletManifest } = await importHelper()
		const startUrl = new URL('https://companion.example:8000/tablet?pages=69&noconfigure=1')
		await applyTabletManifest(startUrl, document)

		expect(fetchMock).toHaveBeenCalledWith('/manifest.json')
		const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]')
		expect(links).toHaveLength(1)
		const manifest = decodeManifest(links[0].href)
		expect(manifest.start_url).toBe(startUrl.href)
		expect(manifest.icons).toEqual([
			{ src: 'https://companion.example:8000/img/icons/128x128.png', type: 'image/png', sizes: '128x128' },
		])
	})

	it('creates a manifest link when the document has none', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({ ok: true, json: async () => BASE_MANIFEST }))
		)

		const { applyTabletManifest } = await importHelper()
		await applyTabletManifest(new URL('https://companion.example:8000/tablet'), document)

		const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]')
		expect(links).toHaveLength(1)
		expect(decodeManifest(links[0].href).start_url).toBe('https://companion.example:8000/tablet')
	})

	it('points the processed manifest at page 2 when the page loads with ?pages=2', async () => {
		const fetchMock = vi.fn(async () => ({ ok: true, json: async () => BASE_MANIFEST }))
		vi.stubGlobal('fetch', fetchMock)

		const link = document.createElement('link')
		link.rel = 'manifest'
		link.href = '/manifest.json'
		document.head.append(link)

		const { applyTabletManifest } = await importHelper()
		const startUrl = new URL('https://companion.example:8000/tablet?pages=2')
		await applyTabletManifest(startUrl, document)

		expect(fetchMock).toHaveBeenCalledWith('/manifest.json')
		const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]')
		expect(links).toHaveLength(1)
		const manifest = decodeManifest(links[0].href)
		expect(manifest.start_url).toBe('https://companion.example:8000/tablet?pages=2')
	})

	it('keeps a manifest link in the document across successive updates', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({ ok: true, json: async () => BASE_MANIFEST }))
		)

		const link = document.createElement('link')
		link.rel = 'manifest'
		link.href = '/manifest.json'
		document.head.append(link)

		const { applyTabletManifest } = await importHelper()
		await applyTabletManifest(new URL('https://companion.example:8000/tablet?pages=1'), document)
		await applyTabletManifest(new URL('https://companion.example:8000/tablet?pages=2'), document)

		const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]')
		expect(links).toHaveLength(1)
		expect(decodeManifest(links[0].href).start_url).toBe('https://companion.example:8000/tablet?pages=2')
	})
})
