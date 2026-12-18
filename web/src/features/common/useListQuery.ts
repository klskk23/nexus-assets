import { useCallback, useMemo } from "react"

import { useAddress } from "@/features/common/useAddress"

/**
 * The state every table page has: a search box, some filters, a page and a
 * page size -- all of it kept in the address, read on every render (`useAddress`).
 *
 * In the address because opening a record and coming back should find the list
 * as it was. Replaced rather than pushed: filtering is not a place you
 * navigate to, and pushing would make Back walk through every keystroke of the
 * search box instead of returning to the record you just opened.
 *
 * `filters` is whatever that page narrows by, keyed the way the API names it
 * (`category_id`, `status`, `role_id`), so the same object serves the address
 * and the request. An empty string means "not filtering by this" and is left
 * out of both.
 */
export interface ListQuery {
  q: string
  setQ: (q: string) => void
  filters: Record<string, string>
  setFilter: (key: string, value: string) => void
  page: number
  setPage: (page: number) => void
  pageSize: number
  setPageSize: (size: number) => void
  /** What to send to the API: the search, the filters, offset and limit. */
  params: URLSearchParams
  /** The same without paging, for an export that should follow the filters. */
  filterParams: URLSearchParams
}

export function useListQuery(initial: Record<string, string> = {}): ListQuery {
  const { searchParams, write, page, pageSize, setPage, setPageSize } = useAddress()

  const q = searchParams.get("q") ?? ""
  // Keyed by the names rather than the object, which callers write inline.
  // A default that is not "" cannot be turned off from here -- clearing the
  // key falls back to it -- and no page has one.
  const names = Object.keys(initial).join("\u0000")
  const filters = useMemo(() => {
    const out: Record<string, string> = {}
    for (const key of names ? names.split("\u0000") : []) {
      out[key] = searchParams.get(key) ?? initial[key]
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `initial` is read through `names`
  }, [searchParams, names])

  const setQ = useCallback((next: string) => write({ q: next }), [write])
  const setFilter = useCallback((key: string, value: string) => write({ [key]: value }), [write])

  const filterParams = useMemo(() => {
    const out = new URLSearchParams()
    if (q) out.set("q", q)
    for (const [key, value] of Object.entries(filters)) {
      if (value) out.set(key, value)
    }
    return out
  }, [q, filters])

  const filterKey = filterParams.toString()
  const params = useMemo(() => {
    const out = new URLSearchParams(filterKey)
    out.set("limit", String(pageSize))
    out.set("offset", String(page * pageSize))
    return out
  }, [filterKey, page, pageSize])

  return { q, setQ, filters, setFilter, page, setPage, pageSize, setPageSize, params, filterParams }
}
