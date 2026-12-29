/**
 * The name given to a module whose manifest doesn't set its own: "Manufacturer: Product A; Product B"
 */
export function generateModuleName(manufacturer: string | null, products: string[]): string {
	if (!manufacturer) return products.join('; ')
	return products.length === 0 ? manufacturer : manufacturer + ': ' + products.join('; ')
}
