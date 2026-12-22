import type { ReactNode } from "react"
import { Link } from "react-router"
import { CaretDown, CaretRight } from "@phosphor-icons/react"

import { cn } from "cn"
import { TruncatedTip, useTruncated } from "./Ellipsis"

interface Props {
  to: string
  label: string
  /** Shown at the end of the row. Written out at 0 -- a blank reads as
   *  "not loaded", which is a different answer from "none". */
  count?: number | string
  depth?: number
  selected?: boolean
  /** Present only on a node that has children to hide. */
  folded?: boolean
  onFold?: () => void
  foldLabel?: string
  children?: ReactNode
}

/**
 * One line in a left-hand rail: a name, maybe a number, maybe a twisty.
 *
 * The row is the link, so nothing clickable goes inside it -- one click must
 * not produce two answers. The fold control is the exception and it earns it
 * by sitting outside the link rather than within: it is a separate button
 * beside the row, not a control in a cell (docs/rules/web-tables.md).
 *
 * Shared by the four rails rather than copied into each: what a row looks
 * like is one decision, and it had already drifted between two of them by the
 * time the third arrived.
 *
 * Handoff §5: 6px 10px, indented 16px per level, 13.5px; children in the
 * muted tone; the active row wears the same bed and text as the active nav
 * entry; the count 12px in neutral-500.
 */
export function RailRow({
  to,
  label,
  count,
  depth = 0,
  selected = false,
  folded,
  onFold,
  foldLabel,
}: Props) {
  const { ref, isTruncated } = useTruncated<HTMLSpanElement>()

  // 16px a level, as fixed spacers rather than a computed margin (C-2: no
  // inline style). A category tree has no depth limit, so this is not a
  // lookup of a few margin classes; it is one w-4 per level.
  const indent = Array.from({ length: depth }, (_, i) => (
    <span key={i} aria-hidden className="w-4 shrink-0" />
  ))

  return (
    <div className="flex items-center">
      {folded === undefined ? (
        /* The fold control's width, held open on rows that have none.
         *
         * Without it a leaf and a foldable node at the same depth start 24px
         * apart, and a rail whose roots are a mix of the two -- which is every
         * holder rail, where a company has children and a standalone warehouse
         * does not -- reads as two ragged columns. The indent is supposed to
         * mean depth and nothing else. */
        <>
          {indent}
          <span aria-hidden className="size-6 shrink-0" />
        </>
      ) : (
        <>
          {indent}
          <button
            type="button"
            onClick={onFold}
            aria-label={foldLabel}
            aria-expanded={!folded}
            className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md"
          >
            {folded ? <CaretRight className="size-3.5" /> : <CaretDown className="size-3.5" />}
          </button>
        </>
      )}
      <TruncatedTip text={label} isTruncated={isTruncated}>
        <Link
          to={to}
          aria-current={selected ? "true" : undefined}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1.5 pr-2.5 pl-2.5 text-[13.5px] transition-colors",
            selected
              ? "bg-selected text-selected-foreground"
              : "hover:bg-accent hover:text-foreground",
            !selected && depth > 0 && "text-neutral-400",
          )}
        >
          {/* The trigger is the link, not this span: a span is not a tab stop,
              so a keyboard would never open a tooltip hung on it -- and giving
              it one would put a stop on every row of the rail. */}
          <span ref={ref} className="min-w-0 flex-1 truncate">
            {label}
          </span>
          {count !== undefined && (
            <span className="text-neutral-500 shrink-0 text-xs tabular-nums">{count}</span>
          )}
        </Link>
      </TruncatedTip>
    </div>
  )
}

/** A heading in a rail. Not a link -- it is not a thing you can open. */
export function RailHeading({ children }: { children: ReactNode }) {
  return (
    <div className="text-neutral-500 px-2.5 pt-3 pb-1 text-[11px] tracking-[0.06em]">{children}</div>
  )
}
