import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isPackaged } from '../Resources/Util.js'

export interface FontDefinition {
	name: string
	pathOnDisk: string
}

/**
 * Generate full path to a font file, handling both packaged and non-packaged environments
 */
function generateFontUrl(fontFilename: string): string {
	const fontPath = isPackaged() ? 'assets/Fonts' : '../../../assets/Fonts'
	// we could simplify by using import.meta.dirname
	return fileURLToPath(new URL(path.join(fontPath, fontFilename), import.meta.url))
}

/** The default sans font, also used by the surface host for the lockout screens */
export const FONT_SANS: FontDefinition = { pathOnDisk: generateFontUrl('Arimo-Regular.ttf'), name: 'Companion-sans' }

/**
 * The supported fonts for button drawing, these are loaded into the renderer at startup, and can be pulled by clients for preview rendering
 */
export const FONT_DEFINITIONS = [
	FONT_SANS,
	// typos:disable-line wdth is part of the filename
	{ pathOnDisk: generateFontUrl('NotoSansMono-wdth-wght.ttf'), name: 'Companion-mono' },
	{ pathOnDisk: generateFontUrl('NotoSansSymbols-wght.ttf'), name: 'Companion-symbols1' },
	{ pathOnDisk: generateFontUrl('NotoSansSymbols2-Regular.ttf'), name: 'Companion-symbols2' },
	{ pathOnDisk: generateFontUrl('NotoSansMath-Regular.ttf'), name: 'Companion-symbols3' },
	{ pathOnDisk: generateFontUrl('NotoMusic-Regular.ttf'), name: 'Companion-symbols4' },
	{ pathOnDisk: generateFontUrl('NotoSansLinearA-Regular.ttf'), name: 'Companion-symbols5' },
	{ pathOnDisk: generateFontUrl('NotoSansLinearB-Regular.ttf'), name: 'Companion-symbols6' },
	{ pathOnDisk: generateFontUrl('NotoSansGurmukhi-Regular.ttf'), name: 'Companion-gurmukhi' },
	{ pathOnDisk: generateFontUrl('NotoSansTamil-Regular.ttf'), name: 'Companion-tamil' },
	{ pathOnDisk: generateFontUrl('NotoSansThai-Regular.ttf'), name: 'Companion-thai' },
	{ pathOnDisk: generateFontUrl('NotoSansSC-Regular.ttf'), name: 'Companion-simplified-chinese' },
	{ pathOnDisk: generateFontUrl('NotoSansKR-Regular.ttf'), name: 'Companion-korean' },
	{ pathOnDisk: generateFontUrl('NotoColorEmoji-compat.ttf'), name: 'Companion-emoji' },
	{ pathOnDisk: generateFontUrl('AND-Regular.otf'), name: 'Companion-notdef' },
	{ pathOnDisk: generateFontUrl('pf_tempesta_seven.ttf'), name: '5x7' },
]
