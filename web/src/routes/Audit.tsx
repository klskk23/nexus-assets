import { CalendarBlank } from "@phosphor-icons/react"
import { formatDate, formatDateTime, formatRelative } from "@/lib/format"
import { useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import type { DateRange } from "react-day-picker"
import { enUS, zhCN } from "react-day-picker/locale"

import { api } from "@/lib/api"
import type { User } from "@/lib/types"
import { NONE, fromNone, toNone } from "@/lib/select"
import { cn } from "cn"
import { getLang, tAudit } from "@/i18n"
import { StateBoundary } from "@/components/StateBoundary"
import { SearchSelect } from "@/features/common/SearchSelect"
import { ListToolbar } from "@/features/common/ListToolbar"
import { PageHeader } from "@/features/common/PageHeader"
import { AuditTabs } from "@/features/audit/AuditTabs"
import { Pager } from "@/features/common/Pager"
import { useAddress } from "@/features/common/useAddress"
import { TableFrame } from "@/features/common/TableFrame"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

interface Entry {
  id: number
  actor_id: string
  actor_name: string
  action: string
  target_type: string
  target_id: string
  target_label?: string
  before?: unknown
  after?: unknown
  created_at: string
}

interface Page {
  items: Entry[]
  total: number
  offset: number
  limit: number
}

/**
 * Turns a picked day into the RFC3339 the API expects.
 *
 * The end of the range covers the whole day, or today's entries vanish the
 * moment someone filters "up to today".
 */
function toRFC3339(day: Date, endOfDay: boolean): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
  return `${date}T${endOfDay ? "23:59:59" : "00:00:00"}Z`
}

/**
 * The day a `from`/`to` in the address names, as a local date.
 *
 * Only the date part: the time and the `Z` are how the server is asked, and
 * reading them back as UTC put a day picked west of Greenwich on the day
 * before it.
 */
function dayOf(text: string): Date {
  const [y, m, d] = text.slice(0, 10).split("-").map(Number)
  return new Date(y, m - 1, d)
}

function dayText(d: Date): string {
  return formatDate(d)
}

export function Audit() {
  // The filters live in the address, so leaving this page and coming back
  // finds the same question rather than the whole log again. Same reason as
  // the asset list: a narrowing somebody built by hand should survive a trip
  // somewhere else.
  //
  // Read from the address on every render (033 decision 255, `useAddress`):
  // a copy taken once zeroed the page on arrival (W-2) and ignored a link
  // that changed only the query.
  const { searchParams, write, page, pageSize, setPage, setPageSize } = useAddress()
  const q = searchParams.get("q") ?? ""
  const setQ = (v: string) => write({ q: v })
  const targetType = searchParams.get("target_type") ?? ""
  const setTargetType = (v: string) => write({ target_type: v })
  const targetID = searchParams.get("target_id") ?? ""
  const setTargetID = (v: string) => write({ target_id: v })
  const actorID = searchParams.get("actor_id") ?? ""
  // The name the row menu came from, for an actor the account list no longer
  // has -- a deleted account still leaves its changes behind, which is the
  // point of an audit trail.
  const actorName = searchParams.get("actor_name") ?? ""
  const setActor = (id: string, name: string) => write({ actor_id: id, actor_name: name })
  const action = searchParams.get("action") ?? ""
  const setAction = (v: string) => write({ action: v })
  const fromText = searchParams.get("from")
  const toText = searchParams.get("to")
  const range = useMemo<DateRange | undefined>(
    () => (fromText ? { from: dayOf(fromText), to: toText ? dayOf(toText) : undefined } : undefined),
    [fromText, toText],
  )
  // The end only once one was picked: the first click of a range is its start,
  // and writing the start as the end too would make the picker think the range
  // was already complete.
  const setRange = (r: DateRange | undefined) =>
    write({
      from: r?.from ? toRFC3339(r.from, false) : null,
      to: r?.to ? toRFC3339(r.to, true) : null,
    })
  // The entry whose values are on screen. A dialog rather than an expanded
  // row: JSON needs a width no other column wants, and the row underneath it
  // still has to be readable when you close it.
  const [detail, setDetail] = useState<Entry | null>(null)

  const params = new URLSearchParams()
  if (q.trim()) params.set("q", q.trim())
  if (targetType) params.set("target_type", targetType)
  if (targetID) params.set("target_id", targetID)
  if (actorID) params.set("actor_id", actorID)
  if (action) params.set("action", action)
  if (range?.from) params.set("from", toRFC3339(range.from, false))
  // One picked day is a range of one, not a range with no end.
  if (range?.from) params.set("to", toRFC3339(range.to ?? range.from, true))
  const filterKey = params.toString()

  const listParams = new URLSearchParams(filterKey)
  listParams.set("limit", String(pageSize))
  listParams.set("offset", String(page * pageSize))
  const listKey = listParams.toString()

  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<User[]>("/users"),
  })

  const query = useQuery({
    queryKey: ["audit", listKey],
    queryFn: () => api.get<Page>(`/audit?${listKey}`),
    // The table keeps its rows while the next page loads, so paging does not
    // blink the whole screen back to a skeleton.
    placeholderData: (prev) => prev,
  })

  // Everything except the object filter has a control of its own; that one is
  // reachable only from a row menu, so it says so and can be undone.
  const knownActors = users.data ?? []
  const actorMissing = actorID !== "" && !knownActors.some((u) => u.id === actorID)

  const rangeText = !range?.from
    ? tAudit.anyDate
    : range.to && range.to.getTime() !== range.from.getTime()
      ? `${dayText(range.from)} – ${dayText(range.to)}`
      : dayText(range.from)

  const describe = (e: Entry) =>
    `${formatDateTime(e.created_at)} · ${e.actor_name} · ` +
    `${tAudit.actions[e.action] ?? e.action} · ${tAudit.targets[e.target_type] ?? e.target_type} ` +
    `${e.target_label ?? e.target_id}`

  return (
    <div className="grid gap-[22px]">
      <PageHeader title={tAudit.title} hint={tAudit.hint}>
        <AuditTabs current="audit" />
      </PageHeader>

      <div className="grid gap-[22px]">
        {/* One row, the same one every table page wears. Every control carries
            its own "all of them" wording, so the labels are for screen readers
            rather than a second tier of text. */}
        <ListToolbar
          q={q}
          onQ={setQ}
          searchHint={tAudit.searchHint}
          filters={
            <>
              <Field className="w-auto">
                <FieldLabel htmlFor="au-type" className="sr-only">
                  {tAudit.targetType}
                </FieldLabel>
                <Select value={toNone(targetType)} onValueChange={(v) => setTargetType(fromNone(v))}>
                  <SelectTrigger id="au-type" className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={NONE}>{tAudit.allTypes}</SelectItem>
                      {Object.entries(tAudit.targets).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="w-auto">
                <FieldLabel htmlFor="au-action" className="sr-only">
                  {tAudit.action}
                </FieldLabel>
                <Select value={toNone(action)} onValueChange={(v) => setAction(fromNone(v))}>
                  <SelectTrigger id="au-action" className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={NONE}>{tAudit.allActions}</SelectItem>
                      {Object.entries(tAudit.actions).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="w-auto">
                <FieldLabel htmlFor="au-actor" className="sr-only">
                  {tAudit.actor}
                </FieldLabel>
                {/* Searchable: accounts grow without bound. An actor who no
                    longer appears in the account list still has to be offered,
                    or the filter in the address would silently show as "all". */}
                <SearchSelect
                  id="au-actor"
                  className="w-40"
                  value={actorID}
                  // Picked by hand from the account list, which names them;
                  // a name carried in from a row menu belonged to that row.
                  onChange={(v) => setActor(v, "")}
                  placeholder={tAudit.allActors}
                  options={[
                    ...knownActors.map((u) => ({ value: u.id, label: u.name })),
                    ...(actorMissing ? [{ value: actorID, label: actorName || actorID }] : []),
                  ]}
                />
              </Field>

              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    aria-label={tAudit.dateRange}
                    className="justify-start font-normal"
                  >
                    <CalendarBlank />
                    {rangeText}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="range"
                    autoFocus
                    numberOfMonths={2}
                    // Reopening the picker lands on the range you chose, not on
                    // today -- otherwise a filter set last March is one month button
                    // at a time away from being read back.
                    defaultMonth={range?.from}
                    selected={range}
                    onSelect={setRange}
                    locale={getLang() === "zh" ? zhCN : enUS}
                  />
                  {range?.from && (
                    <div className="border-t p-2">
                      <Button variant="ghost" size="sm" onClick={() => setRange(undefined)}>
                        {tAudit.clearDates}
                      </Button>
                    </div>
                  )}
                </PopoverContent>
              </Popover>

              {targetID && <Badge variant="outline">{tAudit.onlyTarget(targetID)}</Badge>}
              {/* One verb for every narrowing at once (030, handoff §12). It
                  used to clear only the object filter, which is the one with
                  no control of its own; the others still had theirs, but five
                  resets for one question is four too many. */}
              {(q || targetType || targetID || actorID || action || range?.from) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    write({
                      q: null, target_type: null, target_id: null, actor_id: null,
                      actor_name: null, action: null, from: null, to: null,
                    })
                  }
                >
                  {tAudit.clearFilters}
                </Button>
              )}
            </>
          }
          actions={
            <span className="text-neutral-500 text-xs">
              {tAudit.total(query.data?.total ?? 0)}
            </span>
          }
        />

        <StateBoundary
          isLoading={query.isLoading}
          error={query.error as Error | null}
          isEmpty={query.data?.items.length === 0}
          emptyTitle={tAudit.empty}
          emptyHint={tAudit.emptyHint}
          onRetry={() => query.refetch()}
        >
          <>
            <TableFrame
              footer={
                <Pager
                  page={page}
                  pageSize={pageSize}
                  total={query.data?.total ?? 0}
                  onPage={setPage}
                  onPageSize={setPageSize}
                />
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tAudit.when}</TableHead>
                    <TableHead>{tAudit.actor}</TableHead>
                    <TableHead>{tAudit.action}</TableHead>
                    <TableHead className="w-full">{tAudit.target}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(query.data?.items ?? []).map((e) => {
                    const hasChange = e.before != null || e.after != null
                    return (
                      <ContextMenu key={e.id}>
                        <ContextMenuTrigger asChild>
                          {/* An audit entry cannot be edited or deleted -- it is
                              the record. So the row opens the values and the menu
                              narrows the question rather than acting on it. */}
                          <TableRow
                            className={cn(hasChange && "cursor-pointer", "focus-visible:-outline-offset-2")}
                            onClick={() => hasChange && setDetail(e)}
                            // Every row is a tab stop: each has a menu even
                            // when it has no before and after (W-5).
                            tabIndex={0}
                            onKeyDown={(ev) => {
                              if (ev.key !== "Enter" || ev.target !== ev.currentTarget || !hasChange) return
                              ev.preventDefault()
                              setDetail(e)
                            }}
                          >
                            <TableCell
                              className="text-neutral-400 tabular-nums whitespace-nowrap"
                              title={formatDateTime(e.created_at)}
                            >
                              {formatRelative(e.created_at)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">{e.actor_name}</TableCell>
                            <TableCell>
                              <Badge variant="secondary">
                                {tAudit.actions[e.action] ?? e.action}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {tAudit.targets[e.target_type] ?? e.target_type}
                              <span className="text-neutral-500 ml-2 text-xs">
                                {e.target_label ?? e.target_id}
                              </span>
                            </TableCell>
                          </TableRow>
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          <ContextMenuItem disabled={!hasChange} onSelect={() => setDetail(e)}>
                            {tAudit.viewChanges}
                          </ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem onSelect={() => setTargetType(e.target_type)}>
                            {tAudit.onlyThisType}
                          </ContextMenuItem>
                          <ContextMenuItem onSelect={() => setTargetID(e.target_id)}>
                            {tAudit.onlyThisTarget}
                          </ContextMenuItem>
                          <ContextMenuItem
                            onSelect={() => setActor(e.actor_id, e.actor_name)}
                          >
                            {tAudit.onlyThisActor}
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    )
                  })}
                </TableBody>
              </Table>
            </TableFrame>

          </>
        </StateBoundary>
      </div>

      <Dialog open={detail !== null} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>{tAudit.changeTitle}</DialogTitle>
            <DialogDescription>{detail ? describe(detail) : ""}</DialogDescription>
          </DialogHeader>
          {/* Old above new, each behind its own label and its own rule.
           *
           * Deliberately not the red-and-green a diff usually wears. Colour in
           * this application means status -- eight palettes an administrator
           * configures -- and a green block here would be borrowing a meaning
           * it does not have, next to chips that do have it. The label says
           * which is which, the old value is set back in the muted tone, and
           * the rule down the left is what the eye catches first. None of that
           * is colour doing the work, which is what FR-005 asks for. */}
          <div className="grid max-h-[60vh] gap-4 overflow-y-auto text-xs">
            {detail?.before != null && (
              <div className="border-border border-l-2 pl-3">
                <p className="text-muted-foreground mb-1">{tAudit.before}</p>
                <pre className="border-neutral-700 bg-well text-neutral-400 overflow-x-auto rounded-md border-l-2 p-3 text-xs">
                  {JSON.stringify(detail.before, null, 2)}
                </pre>
              </div>
            )}
            {detail?.after != null && (
              <div className="border-primary border-l-2 pl-3">
                <p className="text-muted-foreground mb-1">{tAudit.after}</p>
                <pre className="border-primary bg-well overflow-x-auto rounded-md border-l-2 p-3 text-xs">
                  {JSON.stringify(detail.after, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
