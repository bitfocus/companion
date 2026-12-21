export interface ModuleNameInfo {
	name: string
	hasCustomName: boolean
	manufacturer: string | null
	products: string[]
}

export interface ModuleNameParts {
	/** The custom name, or the manufacturer for a generated one */
	title: string
	/** The product to show, for a generated name */
	product: string | null
	/** The products not shown, given as a count with the full list on hover */
	otherProducts: string[]
}

/**
 * Split a module's name into what to show. A custom name is kept as it is; a generated one becomes the
 * manufacturer and one product (the given lead, if it is one of them, such as a search match) instead of every
 * product the module supports.
 */
export function getModuleNameParts(info: ModuleNameInfo, leadProduct: string | null): ModuleNameParts {
	if (info.hasCustomName || info.products.length === 0) {
		return { title: info.name, product: null, otherProducts: [] }
	}

	const product = leadProduct && info.products.includes(leadProduct) ? leadProduct : info.products[0]
	return {
		title: info.manufacturer ?? info.name,
		product,
		otherProducts: info.products.filter((p) => p !== product),
	}
}

/** The module's name in one short string, eg "Canon · CR-N100 +12", for places that can only show text */
export function formatModuleShortName(info: ModuleNameInfo): string {
	const { title, product, otherProducts } = getModuleNameParts(info, null)
	if (!product) return title
	const more = otherProducts.length > 0 ? ` +${otherProducts.length}` : ''
	return info.manufacturer ? `${title} · ${product}${more}` : `${product}${more}`
}
