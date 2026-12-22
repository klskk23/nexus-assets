import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api"
import { NONE, fromNone, toNone } from "@/lib/select"
import { locale, t } from "@/i18n"
import { useStatuses } from "@/features/statuses/useStatuses"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

interface StatusCounts {
  status_counts: { status: string; count: number }[]
  total: number
}

/**
 * The list's status filter, as tabs that say how many each one holds (033
 * decisions 256 and 257).
 *
 * `filters` is the list's own query minus paging; the server ignores the status
 * in it, so every tab answers "what if I picked this one" under the other
 * filters. Under the "assets" key, so every write that refreshes the list
 * (invalidateAssets) refreshes these numbers with it.
 *
 * The tabs come from the configured statuses, not from the counts: a status
 * is a tab before the first count arrives, and a count that has not arrived
 * shows nothing rather than a zero that is not true yet.
 */
export function StatusTabs({
  value,
  onChange,
  filters,
}: {
  value: string
  onChange: (status: string) => void
  filters: URLSearchParams
}) {
  const statuses = useStatuses()
  const query = filters.toString()
  const counts = useQuery({
    queryKey: ["assets", "status-counts", query],
    queryFn: () => api.get<StatusCounts>(`/assets/status-counts?${query}`),
    placeholderData: (prev) => prev,
  })
  const byStatus = new Map(
    (Array.isArray(counts.data?.status_counts) ? counts.data.status_counts : []).map((c) => [
      c.status,
      c.count,
    ]),
  )
  const total = typeof counts.data?.total === "number" ? counts.data.total : undefined

  return (
    <Tabs value={toNone(value)} onValueChange={(v) => onChange(fromNone(v))}>
      <TabsList variant="line" aria-label={t.assets.statusTabs} className="flex-wrap">
        <Tab value={NONE} label={t.assets.allTab} count={total} />
        {statuses.statuses.map((s) => (
          <Tab key={s.key} value={s.key} label={s.label} count={byStatus.get(s.key)} />
        ))}
      </TabsList>
    </Tabs>
  )
}

function Tab({ value, label, count }: { value: string; label: string; count?: number }) {
  return (
    <TabsTrigger value={value} className="flex-none">
      {label}
      {count !== undefined && (
        <span className="text-neutral-500 text-xs tabular-nums">{count.toLocaleString(locale())}</span>
      )}
    </TabsTrigger>
  )
}
