import { useCallback } from "react"
import { useSearchParams, type URLSearchParamsInit } from "react-router"

import { PAGE_SIZES } from "@/features/common/Pager"

/** A change to the address: a value sets the key, "" or null takes it out. */
export type AddressPatch = Record<string, string | null | undefined>

/**
 * A table page's state, kept in the address and nowhere else (033 decision 255).
 *
 * The pages used to copy the address into useState on the first render and
 * then write the copy back from an effect. Two defects came from the copy:
 *
 * - W-2: "a different question goes back to page one" was an effect on the
 *   filters, and effects run on mount too -- so arriving at `?page=3` from a
 *   device page asked for page one first and then wrote page one back.
 * - W-4: the copy was read once. A link to the same page with a different
 *   query (the sidebar's plain `/assets` while filtered) changed the address
 *   and nothing else; the next render wrote the old filters straight back.
 *
 * Here every value is read from the address on every render, so there is
 * nothing to fall out of step, and the page goes back to one in the same write
 * that changes the question -- an event, not an effect -- unless the write is
 * the paging itself.
 *
 * Replaced, never pushed: narrowing a list is not a place you go, and Back
 * should leave the page rather than undo one keystroke at a time.
 */
export function useAddress() {
  const [searchParams, setSearchParams] = useSearchParams()

  const write = useCallback(
    (patch: AddressPatch, { keepPage = false }: { keepPage?: boolean } = {}) => {
      // One call per event. react-router hands the updater the address as of
      // the last render, so two writes in one handler would each start from
      // the same place and the second would undo the first.
      setSearchParams(
        (prev): URLSearchParamsInit => {
          const next = new URLSearchParams(prev)
          for (const [key, value] of Object.entries(patch)) {
            if (value === null || value === undefined || value === "") next.delete(key)
            else next.set(key, value)
          }
          if (!keepPage) next.delete("page")
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  /**
   * Swaps the whole question for another one -- a saved view. The page size
   * stays: it is how this person likes to read, not part of what they asked.
   * The page goes, as with any change of question.
   */
  const replaceFilters = useCallback(
    (query: string) => {
      setSearchParams(
        (prev): URLSearchParamsInit => {
          const next = new URLSearchParams(query)
          next.delete("page")
          const limit = prev.get("limit")
          if (limit) next.set("limit", limit)
          else next.delete("limit")
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const page = readPage(searchParams)
  const pageSize = readPageSize(searchParams)
  // Only what differs from the default goes in, so a plain list has a plain
  // address.
  const setPage = useCallback(
    (n: number) => write({ page: n > 0 ? String(n) : null }, { keepPage: true }),
    [write],
  )
  const setPageSize = useCallback(
    (n: number) => write({ limit: n !== PAGE_SIZES[0] ? String(n) : null }),
    [write],
  )

  return { searchParams, write, replaceFilters, page, pageSize, setPage, setPageSize }
}

export function readPage(searchParams: URLSearchParams): number {
  const n = Number(searchParams.get("page"))
  return Number.isInteger(n) && n > 0 ? n : 0
}

export function readPageSize(searchParams: URLSearchParams): number {
  const n = Number(searchParams.get("limit"))
  return PAGE_SIZES.includes(n) ? n : PAGE_SIZES[0]
}

/** Keys that place the reader in a list rather than say what the list is. */
const PLACEMENT = ["page", "limit", "new"]

/**
 * A list's question in one canonical spelling: placement and empty values
 * out, keys sorted. Two addresses that ask the same thing compare equal --
 * which is how the views menu knows which saved view is the one on screen.
 * The server stores a view the same way (internal/views NormaliseQuery).
 */
export function canonicalFilters(query: string | URLSearchParams): string {
  const params = new URLSearchParams(query)
  const out = new URLSearchParams()
  for (const [key, value] of params) {
    if (!PLACEMENT.includes(key) && value !== "") out.append(key, value)
  }
  out.sort()
  return out.toString()
}
