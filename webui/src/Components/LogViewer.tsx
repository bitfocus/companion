import { useVirtualizer } from '@tanstack/react-virtual'
import classNames from 'classnames'
import dayjs from 'dayjs'
import { Info } from 'lucide-react'
import { memo, useEffect, useMemo, useRef } from 'react'
import { useStickyScroll } from '~/Hooks/useStickyScroll.js'
import './LogViewer.css'

/** The levels both log viewers understand. Anything else renders without a badge or tint. */
const KNOWN_LEVELS = ['error', 'warn', 'info', 'debug', 'console'] as const
type KnownLevel = (typeof KNOWN_LEVELS)[number]

/** `fatal` is shown as an error; unknown levels get no badge. */
function normaliseLevel(level: string | undefined): KnownLevel | null {
	if (level === 'fatal') return 'error'
	return KNOWN_LEVELS.includes(level as KnownLevel) ? (level as KnownLevel) : null
}

export interface LogViewerLine {
	time: number | null
	level: string | undefined
	source: string | null | undefined
	message: string
	/** How many identical consecutive lines this row stands for. Omitted means one. */
	count?: number
}

export function LogLevelBadge({ level }: { level: string | undefined }): React.ReactNode {
	const known = normaliseLevel(level)
	if (!known) return null

	return <span className={classNames('log-level-badge', `log-level-badge-${known}`)}>{known}</span>
}

/** The plain notice row both viewers put at the top of the list. */
export function LogNoticeLine({ message }: { message: string }): React.JSX.Element {
	return (
		<div className="log-notice-line">
			<Info className="w-4 h-4 text-tone-info-text shrink-0" />
			<span className="break-words min-w-0 flex-1">{message}</span>
		</div>
	)
}

export interface LogLineProps {
	line: LogViewerLine
	/** dayjs format for the timestamp column. */
	timeFormat: string
	/** Right-hand actions revealed on hover (the system log's copy button). */
	actions?: React.ReactNode
}

/**
 * One row of a log. Every row has the same columns, kept even when a line has no level or source, so the
 * messages all start in the same place; and they align on their text's baseline, badge or not
 */
export const LogLine = memo(function LogLine({ line, timeFormat, actions }: LogLineProps) {
	const level = normaliseLevel(line.level)

	return (
		<div className={classNames('group log-line', level && `log-line-${level}`)}>
			<span className="text-muted shrink-0 select-none text-2xs tabular-nums whitespace-nowrap">
				{dayjs(line.time).format(timeFormat)}
			</span>

			<span className="log-line-level">
				<LogLevelBadge level={line.level} />
			</span>

			<span className="log-line-source font-semibold text-body text-2xs select-none">{line.source}</span>

			<span className="log-line-message text-body whitespace-pre-wrap break-words min-w-0 flex-1">
				{line.message}
				{!!line.count && line.count > 1 && (
					<span className="ms-2 px-1.5 py-0.5 rounded-full text-3xs font-bold bg-primary/20 text-primary border border-primary/30 select-none">
						x{line.count}
					</span>
				)}
			</span>

			{actions}
		</div>
	)
})

export interface VirtualLogListProps<TLine extends LogViewerLine> {
	lines: readonly TLine[]
	/** Rendered above the lines as row 0 — the "older logs are on disk" notice. */
	header: React.ReactNode
	renderLine: (line: TLine) => React.ReactNode
	/** Estimated row height, for the virtualizer. */
	estimateSize: number
	/** Keep the newest line in view as lines arrive. */
	autoScroll: boolean
	className: string
}

/**
 * The virtualized, sticky-scrolling list both log viewers are built on. Row 0 is the header notice;
 * every other row is one line.
 */
export function VirtualLogList<TLine extends LogViewerLine>({
	lines,
	header,
	renderLine,
	estimateSize,
	autoScroll,
	className,
}: VirtualLogListProps<TLine>): React.JSX.Element {
	const parentRef = useRef<HTMLDivElement>(null)
	const count = lines.length + 1

	// eslint-disable-next-line react-hooks/incompatible-library
	const virtualizer = useVirtualizer({
		count,
		getScrollElement: () => parentRef.current,
		estimateSize: () => estimateSize,
		overscan: 10,
	})

	const onScroll = useStickyScroll(parentRef, virtualizer, count)

	useEffect(() => {
		if (autoScroll && parentRef.current && count > 1) {
			virtualizer.scrollToIndex(count - 1, { align: 'end' })
		}
	}, [count, autoScroll, virtualizer])

	const items = virtualizer.getVirtualItems()

	// Rows are rendered separately, so share one source column width between them: the longest source seen, in
	// characters of the monospace font. It only grows, so the column doesn't jump as old lines scroll away
	const widestSourceRef = useRef(0)
	const widestSource = useMemo(() => {
		let widest = widestSourceRef.current
		for (const line of lines) {
			if (line.source && line.source.length > widest) widest = line.source.length
		}
		widestSourceRef.current = widest
		return widest
	}, [lines])

	return (
		<div
			ref={parentRef}
			className={classNames('log-viewer', className)}
			style={{ '--log-source-width': `${widestSource}ch` } as React.CSSProperties}
			onScroll={onScroll}
		>
			<div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
				<div
					style={{
						position: 'absolute',
						top: 0,
						left: 0,
						width: '100%',
						transform: `translateY(${items[0]?.start ?? 0}px)`,
					}}
				>
					{items.map((virtualRow) => (
						<div key={virtualRow.key} data-index={virtualRow.index} ref={virtualizer.measureElement}>
							{virtualRow.index === 0 ? header : renderLine(lines[virtualRow.index - 1])}
						</div>
					))}
				</div>
			</div>
		</div>
	)
}
