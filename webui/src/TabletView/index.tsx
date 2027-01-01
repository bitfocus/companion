import { faTabletScreenButton } from '@fortawesome/free-solid-svg-icons'
import { useNavigate } from '@tanstack/react-router'
import { stringifyError } from '@companion-app/shared/Stringify.js'
import './tablet.css'
import { observer } from 'mobx-react-lite'
import rangeParser from 'parse-numeric-range'
import queryString from 'query-string'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BANNED_PROPS } from '@companion-app/shared/Expressions.js'
import type { ControlLocation } from '@companion-app/shared/Model/Common.js'
import { Grid } from '~/Components/Grid'
import { NonIdealState } from '~/Components/NonIdealState.js'
import { StandalonePageError } from '~/Components/StandalonePageError.js'
import useElementClientSize from '~/Hooks/useElementClientSize.js'
import { usePagesInfoSubscription } from '~/Hooks/usePagesInfoSubscription.js'
import { useWakeLock } from '~/Hooks/useScreenWakeLock.js'
import { TRPCConnectionStatus, useTRPCConnectionStatus } from '~/Hooks/useTRPCConnectionStatus.js'
import { useUserConfigSubscription } from '~/Hooks/useUserConfigSubscription.js'
import { MyErrorBoundary } from '~/Resources/Error.js'
import { trpc, useMutationExt } from '~/Resources/TRPC.js'
import { PagesStore } from '~/Stores/PagesStore.js'
import { UserConfigStore } from '~/Stores/UserConfigStore.js'
import { useForceDarkMode } from '~/Theme/ColorModeState.js'
import { ButtonsBlock, ButtonWrapper, SectionOfButtons, type TabletGridSize } from './ButtonsFromPage.js'
import { ConfigurePanel } from './ConfigurePanel.js'

export const TabletView = observer(function TabletView() {
	const navigate = useNavigate({ from: '/tablet' })

	const connectionStatus = useTRPCConnectionStatus()

	const [loadError, setLoadError] = useState<string | null>(null)

	const [queryUrl, setQueryUrl] = useState(window.location.search)
	const { orderedPages, parsedQuery } = useMemo(() => {
		const rawParsedQuery = queryString.parse(queryUrl)

		const pagesStr = Array.isArray(rawParsedQuery.pages) ? rawParsedQuery.pages[0] : rawParsedQuery.pages
		const pagesRange = rangeParser(pagesStr ?? '').filter((p) => p >= 1)

		if (rawParsedQuery['max_col'] === undefined && rawParsedQuery['cols'])
			rawParsedQuery['max_col'] = Number(rawParsedQuery['cols']) - 1 + ''
		if (rawParsedQuery['max_row'] === undefined && rawParsedQuery['rows'])
			rawParsedQuery['max_row'] = Number(rawParsedQuery['rows']) - 1 + ''

		// Remove renamed properties
		delete rawParsedQuery['cols']
		delete rawParsedQuery['rows']

		const parsedQuery: Record<string, string> = {}
		for (const [key, value] of Object.entries(rawParsedQuery)) {
			if (BANNED_PROPS.has(key)) continue
			if (Array.isArray(value)) {
				if (value[0]) {
					parsedQuery[key] = value[0]
				}
			} else if (value) {
				parsedQuery[key] = value
			}
		}

		return {
			parsedQuery,
			orderedPages: pagesRange,
		}
	}, [queryUrl])

	const pagesStore = useMemo(() => new PagesStore(), [])
	const { ready: pagesReady, reset: pagesResetSub } = usePagesInfoSubscription(pagesStore, setLoadError)

	const userConfigStore = useMemo(() => new UserConfigStore(), [])
	const { ready: userConfigReady, reset: userConfigResetSub } = useUserConfigSubscription(userConfigStore, setLoadError)
	const rawGridSize = userConfigStore.properties?.gridSize

	const doRetryLoad = useCallback(() => {
		pagesResetSub()
		userConfigResetSub()
	}, [pagesResetSub, userConfigResetSub])

	useEffect(() => {
		document.title =
			userConfigStore.properties?.installName && userConfigStore.properties?.installName.length > 0
				? `${userConfigStore.properties?.installName} - Web Buttons (Bitfocus Companion)`
				: 'Bitfocus Companion - Web Buttons'
	}, [userConfigStore.properties?.installName])

	const updateQueryUrl = useCallback(
		(key: string, value: any) => {
			setQueryUrl((oldUrl) => {
				const newQuery = queryString.parse(oldUrl)
				if (value === '' || value === undefined || value === null || value === false) {
					delete newQuery[key]
				} else if (value === true) {
					newQuery[key] = '1'
				} else {
					newQuery[key] = value
				}

				// Remove renamed properties
				delete newQuery['cols']
				delete newQuery['rows']

				const newStr = queryString.stringify(newQuery).replaceAll('%2C', ',') // replace commas to make it readable
				void navigate({ to: `?${newStr}` })
				return newStr
			})
		},
		[setQueryUrl, navigate]
	)

	// Compile the list of pages we will be showing
	const totalPageCount = pagesStore.data.length
	const validPages = orderedPages.filter((p) => p >= 1 && p <= totalPageCount)
	if (validPages.length === 0) {
		for (let i = 1; i <= totalPageCount; i++) {
			validPages.push(i)
		}
	}

	const gridSize: TabletGridSize = useMemo(() => {
		if (!rawGridSize)
			return {
				minColumn: 0,
				maxColumn: 0,
				minRow: 0,
				maxRow: 0,

				columnCount: 1,
				rowCount: 1,
				buttonCount: 1,
			}

		const maxColumn = clampValue(
			Number(parsedQuery['max_col']),
			rawGridSize.minColumn,
			rawGridSize.maxColumn,
			rawGridSize.maxColumn
		)
		const minColumn = clampValue(
			Number(parsedQuery['min_col']),
			rawGridSize.minColumn,
			maxColumn,
			rawGridSize.minColumn
		)
		const maxRow = clampValue(
			Number(parsedQuery['max_row']),
			rawGridSize.minRow,
			rawGridSize.maxRow,
			rawGridSize.maxRow
		)
		const minRow = clampValue(Number(parsedQuery['min_row']), rawGridSize.minRow, maxRow, rawGridSize.minRow)

		const columnCount = maxColumn - minColumn + 1
		const rowCount = maxRow - minRow + 1
		const buttonCount = columnCount * rowCount

		return {
			minColumn,
			maxColumn,
			minRow,
			maxRow,

			columnCount,
			rowCount,
			buttonCount,
		}
	}, [rawGridSize, parsedQuery])

	const showPageHeadings = parsedQuery['showpages']

	let displayColumns = Number(parsedQuery['display_cols'])
	if (displayColumns === 0 || isNaN(displayColumns)) displayColumns = gridSize.columnCount

	const [elementSizeRef, pageSize] = useElementClientSize<HTMLDivElement>()
	const buttonSize = pageSize.width / displayColumns

	useWakeLock()
	useForceDarkMode()

	// If the socket was connected and has since dropped, show a calm reconnecting overlay
	// rather than the raw connection error. Gated on `wasConnected` so it doesn't flash
	// during the normal first-load connect.
	if (connectionStatus.wasConnected && connectionStatus.status !== TRPCConnectionStatus.Connected) {
		return (
			<div className="page-tablet">
				<StandalonePageError
					dataReady={false}
					error={loadError || 'Lost connection to Companion'}
					doRetry={doRetryLoad}
				/>
			</div>
		)
	}

	return (
		<div className="page-tablet">
			<div className="scroller">
				<Grid.Container className="flex flex-col">
					{!pagesReady || !userConfigReady || !rawGridSize ? (
						<Grid.Row className="grow">
							<StandalonePageError dataReady={false} error={loadError} doRetry={doRetryLoad} />
						</Grid.Row>
					) : !userConfigStore.properties?.web_buttons_enabled ? (
						<Grid.Row className="grow">
							<WebButtonsDisabled />
						</Grid.Row>
					) : (
						<>
							<ConfigurePanel updateQueryUrl={updateQueryUrl} query={parsedQuery} gridSize={rawGridSize} />

							<div className="button-zone">
								<Grid.Row>
									<Grid.Col sm={12} className="buttongrid-row">
										<div ref={elementSizeRef} className="buttons-holder">
											{showPageHeadings ? (
												<PagesWithHeadings
													validPages={validPages}
													displayColumns={displayColumns}
													gridSize={gridSize}
													buttonSize={buttonSize}
													pagesStore={pagesStore}
												/>
											) : (
												<InfiniteButtons
													validPages={validPages}
													displayColumns={displayColumns}
													gridSize={gridSize}
													buttonSize={buttonSize}
												/>
											)}
										</div>
									</Grid.Col>
								</Grid.Row>
							</div>
						</>
					)}
				</Grid.Container>
			</div>
		</div>
	)
})

function WebButtonsDisabled() {
	return (
		<NonIdealState icon={faTabletScreenButton} className="tablet-disabled">
			<div>Web Buttons are disabled.</div>
			<div>
				They can be enabled in the admin interface, under <b>Settings &gt; Surfaces &gt; Enable Web Buttons</b>.
			</div>
		</NonIdealState>
	)
}

interface PagesWithHeadingsProps {
	validPages: number[]
	displayColumns: number
	gridSize: TabletGridSize
	buttonSize: number
	pagesStore: PagesStore
}
const PagesWithHeadings = observer(function PagesWithHeadings({
	validPages,
	displayColumns,
	gridSize,
	buttonSize,
	pagesStore,
}: PagesWithHeadingsProps) {
	const rowsPerPage = Math.ceil((gridSize.columnCount * gridSize.rowCount) / displayColumns)
	const pageHeight = rowsPerPage * buttonSize
	const pageGroupStyle = useMemo(
		() => ({
			height: `${pageHeight}px`,
		}),
		[pageHeight]
	)

	return (
		<>
			{validPages.map((number, i) => (
				<MyErrorBoundary key={i}>
					<PageHeading pagesStore={pagesStore} pageNumber={number} />
					<div className="page-buttons" style={pageGroupStyle}>
						<SectionOfButtons
							pageNumber={number}
							displayColumns={displayColumns}
							gridSize={gridSize}
							buttonSize={buttonSize}
						/>
					</div>
				</MyErrorBoundary>
			))}
		</>
	)
})

interface InfiniteButtonsProps {
	validPages: number[]
	displayColumns: number
	gridSize: TabletGridSize
	buttonSize: number
}
const InfiniteButtons = observer(function InfiniteButtons({
	validPages,
	displayColumns,
	gridSize,
	buttonSize,
}: InfiniteButtonsProps) {
	const hotPressMutation = useMutationExt(trpc.controls.hotPressControl.mutationOptions())
	const buttonClick = useCallback(
		(location: ControlLocation, pressed: boolean) => {
			hotPressMutation
				.mutateAsync({ location, direction: pressed, surfaceId: 'tablet' })
				.catch((e) => console.error(`Hot press failed: ${stringifyError(e)}`))
		},
		[hotPressMutation]
	)

	const allLocations: ControlLocation[] = []
	for (const pageNumber of validPages) {
		for (let y = gridSize.minRow; y <= gridSize.maxRow; y++) {
			for (let x = gridSize.minColumn; x <= gridSize.maxColumn; x++) {
				allLocations.push({
					pageNumber,
					row: y,
					column: x,
				})
			}
		}
	}

	const rowsPerChunk = 2

	return (
		<>
			{Array.from(chunks(allLocations, displayColumns * rowsPerChunk)).map((locations, i) => (
				<MyErrorBoundary key={i}>
					<ButtonsBlock displayRows={rowsPerChunk} firstRowIndex={i * rowsPerChunk} buttonSize={buttonSize}>
						{locations.map((location, o) => {
							return (
								<ButtonWrapper
									key={`${location.pageNumber}_${location.row}_${location.column}`}
									pageNumber={location.pageNumber}
									column={location.column}
									row={location.row}
									buttonSize={buttonSize}
									displayColumn={o % displayColumns}
									displayRow={i * rowsPerChunk + Math.floor(o / displayColumns)}
									buttonClick={buttonClick}
								/>
							)
						})}
					</ButtonsBlock>
				</MyErrorBoundary>
			))}
		</>
	)
})

function* chunks<T>(arr: T[], n: number): Generator<T[], void> {
	for (let i = 0; i < arr.length; i += n) {
		yield arr.slice(i, i + n)
	}
}

interface PageHeadingProps {
	pagesStore: PagesStore
	pageNumber: number
}

const PageHeading = observer(function PageHeading({ pagesStore, pageNumber }: PageHeadingProps) {
	return (
		<div className="page-heading">
			<h1>{pagesStore.get(pageNumber)?.name}</h1>
		</div>
	)
})

function clampValue(value: number, min: number, max: number, fallback: number): number {
	const valueNumber = Number(value)
	if (isNaN(valueNumber)) return fallback

	if (valueNumber < min) return min
	if (valueNumber > max) return max

	return valueNumber
}
