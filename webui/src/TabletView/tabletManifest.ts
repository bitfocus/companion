import { makeAbsolutePath } from '~/Resources/util.js'

/** The web app manifest linked from index.html */
export const WEB_MANIFEST_PATH = '/manifest.json'

export interface WebAppManifestIcon {
	src: string
	type?: string
	sizes?: string
	purpose?: string
}

/** The web app manifest, including any fields Companion does not use itself */
export interface WebAppManifest {
	short_name?: string
	name?: string
	icons?: WebAppManifestIcon[]
	background_color?: string
	display?: string
	scope?: string
	theme_color?: string
	orientation?: string
	start_url?: string
	[key: string]: unknown
}

let baseManifestPromise: Promise<WebAppManifest> | null = null

/** Load the manifest linked from index.html once, to be extended by the tablet page */
async function loadBaseManifest(): Promise<WebAppManifest> {
	if (!baseManifestPromise) {
		baseManifestPromise = fetch(makeAbsolutePath(WEB_MANIFEST_PATH)).then(async (response) => {
			if (!response.ok) throw new Error(`Failed to load web app manifest (${response.status})`)
			return (await response.json()) as WebAppManifest
		})
		// Don't keep a failed fetch, so the next attempt can retry
		baseManifestPromise.catch(() => {
			baseManifestPromise = null
		})
	}
	return baseManifestPromise
}

/**
 * Build the manifest for a specific tablet view. A data URL manifest has no base URL of its own,
 * so every URL in it has to be absolute.
 */
export function buildTabletManifest(baseManifest: WebAppManifest, startUrl: URL, manifestUrl: URL): WebAppManifest {
	return {
		...baseManifest,
		start_url: startUrl.href,
		scope: new URL('./', manifestUrl).href,
		icons: baseManifest.icons?.map((icon) => ({
			...icon,
			src: new URL(icon.src, manifestUrl).href,
		})),
	}
}

/** Encode a manifest as a data URL, so it can be swapped without another request */
export function manifestToDataUrl(manifest: WebAppManifest): string {
	return `data:application/manifest+json,${encodeURIComponent(JSON.stringify(manifest))}`
}

/**
 * Point the page's web app manifest at a specific view. Browsers read the manifest when the user
 * chooses 'Add to Home Screen', so setting its start_url keeps the view's query parameters.
 */
export async function applyTabletManifest(startUrl: URL, doc: Document): Promise<void> {
	const baseManifest = await loadBaseManifest()
	const manifestUrl = new URL(makeAbsolutePath(WEB_MANIFEST_PATH), startUrl.origin)
	const manifest = buildTabletManifest(baseManifest, startUrl, manifestUrl)

	let link = doc.querySelector<HTMLLinkElement>('link[rel="manifest"]')
	if (link) {
		link.remove()
	} else {
		link = doc.createElement('link')
		link.rel = 'manifest'
		doc.head.append(link)
	}
	link.href = manifestToDataUrl(manifest)
}
