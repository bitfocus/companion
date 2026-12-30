import { observer } from 'mobx-react-lite'
import { getModuleNameParts, type ModuleNameInfo } from './moduleNameParts.js'
import './ModuleName.css'

interface ModuleNameProps {
	info: ModuleNameInfo
	/** The product to show first, such as the one a search matched; otherwise the first one */
	leadProduct: string | null
	/** False under a heading that already names the manufacturer. A custom name is always shown */
	showManufacturer: boolean
}

/** A module's name: a custom name as it is, or the manufacturer, one product and a count of the rest */
/** An observer, as a dev module's reload updates its name in place */
export const ModuleName = observer(function ModuleName({
	info,
	leadProduct,
	showManufacturer,
}: ModuleNameProps): React.JSX.Element {
	const { title, product, otherProducts } = getModuleNameParts(info, leadProduct)
	const showTitle = !product || (showManufacturer && !!info.manufacturer)

	return (
		<span className="module-name" title={info.name}>
			{showTitle && <span className="module-name-title">{title}</span>}
			{product && <span className="module-name-product">{product}</span>}
			{otherProducts.length > 0 && (
				<span className="module-name-more" title={otherProducts.join(', ')}>
					+{otherProducts.length}
				</span>
			)}
		</span>
	)
})
