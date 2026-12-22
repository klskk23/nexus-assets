import { ArrowLeft, CaretDown, Printer } from "@phosphor-icons/react"
import { Hint } from "@/features/common/Hint"
import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { cn } from "cn"
import { invalidateAssets } from "@/features/assets/invalidateAssets"
import { api, ApiError, type FieldErrors } from "@/lib/api"
import { errorText, notify } from "@/lib/notify"
import { daysSince, formatDate, formatDateTime, formatRelative } from "@/lib/format"
import type { Asset, Category, CategorySchema, HolderEntity, User } from "@/lib/types"
import type { ProductModelRow } from "@/lib/metaTypes"
import { NONE } from "@/lib/select"
import type { Transfer } from "@/lib/transferTypes"
import { t, tAudit, tTransfer } from "@/i18n"
import { usePermissions } from "@/features/auth/usePermissions"
import { StatusBadge } from "@/features/statuses/StatusBadge"
import { SearchSelect } from "@/features/common/SearchSelect"
import { StateBoundary } from "@/components/StateBoundary"
import { DynamicForm } from "@/features/assets/DynamicForm"
import { attrText, effectiveValues, fieldsForModel } from "@/features/assets/modelFields"
import { MovementCell } from "@/features/transfers/MovementCell"
import { TableFrame } from "@/features/common/TableFrame"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { EditEvent } from "@/features/transfers/EditEvent"
import { ConfirmDialog } from "@/features/common/ConfirmDialog"
import { ModelPicker } from "@/features/assets/ModelPicker"
import { PrintDialog } from "@/features/print/PrintDialog"
import { usePrinting } from "@/features/print/usePrinting"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  TransferDialog,
  transferActions,
  type TransferAction,
} from "@/features/transfers/TransferDialog"
import { useStatuses } from "@/features/statuses/useStatuses"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"

interface HistoricValue {
  key: string
  value: string
  archived_at: string
}

interface DetailResponse {
  asset: Asset
  value_history: HistoricValue[]
  /** When it entered its status (033 decision 266); null when not known. */
  status_since?: string | null
  /** Where it may go from here, by the server's rule (decision 262). */
  next_statuses?: string[]
}

interface FieldGroupRow {
  id: string
  name: string
  field_ids: string[]
}

/**
 * One device, opened over the list it was clicked in.
 *
 * A dialog rather than a page of its own, but still an address: a scan that
 * hits exactly one device navigates here, recording a device lands here, and
 * the audit log's "only this object" will too. A dialog held in state has none
 * of that, and no link to send a colleague.
 *
 * Closing goes back to /assets carrying the query string, so the filters the
 * list was wearing are still on when the dialog comes off.
 */
export function AssetDetail() {
  const { id = "" } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()

  const [values, setValues] = useState<Record<string, unknown>>({})
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  // A save's failure that belongs to no single field. Inside the dialog,
  // because the dialog is where the draft is and the page behind it is
  // aria-hidden while it is open.
  const [saveError, setSaveError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Transfer | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [schemaStale, setSchemaStale] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferAction, setTransferAction] = useState<TransferAction | null>(null)
  const startMove = (action: TransferAction) => {
    setTransferAction(action)
    setTransferOpen(true)
  }
  const [note, setNote] = useState("")
  const [modelId, setModelId] = useState<string | null>(null)
  const [homeID, setHomeID] = useState(NONE)
  const [homeOwnerID, setHomeOwnerID] = useState(NONE)
  const [printing, setPrinting] = useState(false)
  const { enabled: canPrint } = usePrinting()
  const { deniedReason } = usePermissions()
  const statuses = useStatuses()

  const detail = useQuery({
    queryKey: ["asset", id],
    queryFn: () => api.get<DetailResponse>(`/assets/${id}`),
  })

  const asset = detail.data?.asset

  const timeline = useQuery({
    queryKey: ["timeline", id],
    queryFn: () => api.get<Transfer[]>(`/assets/${id}/transfers`),
  })
  // Only the newest event may still be corrected; the window closes as soon as
  // the asset moves again.
  const tailID = timeline.data?.[timeline.data.length - 1]?.id

  const holders = useQuery({
    queryKey: ["holders"],
    queryFn: () => api.get<HolderEntity[]>("/holders"),
  })
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<User[]>("/users"),
  })

  // With the device's model, for the reason above: since 026 a model's fields
  // are reached by asking about the device, not by asking its category.
  const schema = useQuery({
    queryKey: ["schema", asset?.category_id, asset?.model_id],
    queryFn: () =>
      api.get<CategorySchema>(
        `/categories/${asset!.category_id}/schema${
          asset!.model_id ? `?model_id=${asset!.model_id}` : ""
        }`,
      ),
    enabled: !!asset,
  })

  useEffect(() => {
    if (asset) {
      setValues(asset.attrs)
      setModelId(asset.model_id)
      setHomeID(asset.home_holder?.id ?? NONE)
      setHomeOwnerID(asset.home_owner?.id ?? NONE)
      setNote(asset.note ?? "")
    }
  }, [asset])

  const save = useMutation({
    onMutate: () => setSaveError(null),
    mutationFn: () =>
      api.patch<Asset>(`/assets/${id}`, {
        category_id: asset!.category_id,
        model_id: modelId,
        status: asset!.status,
        owner_id: asset!.owner?.id,
        holder_type: asset!.holder.type,
        holder_id: asset!.holder.id,
        // Sent explicitly rather than omitted: absent means "leave it alone",
        // and this form is where a home is changed.
        home_holder_type: homeID === NONE ? null : "entity",
        home_holder_id: homeID === NONE ? null : homeID,
        home_owner_id: homeOwnerID === NONE ? null : homeOwnerID,
        attrs: effectiveValues(values, fieldsForModel(schema.data?.fields ?? [], modelId)),
        note,
        version: asset!.version,
      }),
    onSuccess: (updated) => {
      setFieldErrors({})
      // Close first, then announce. The banner lives on the page, and a modal
      // marks everything behind it aria-hidden -- announcing into that is
      // announcing to nobody, and the person is left looking at the form they
      // just submitted with no sign it worked. Failures do the opposite and
      // stay: the dialog is where the field with the error is.
      setEditOpen(false)
      notify.success(
        asset && updated.display_name !== asset.display_name
          ? t.assets.snChanged(asset.display_name, updated.display_name)
          : t.assets.saved,
      )
      invalidateAssets(queryClient)
    },
    onError: (err) => {
      // W-7: every failure is said, and the dialog stays open on the draft.
      // It used to close on anything that was not about one field and report
      // on the page -- in the green "saved" banner -- and to say nothing at
      // all about a failure that was not a refusal. A field-level rejection
      // is read beside its input; anything else, a stale version included,
      // is read at the top of the dialog. Nothing is retried silently: a stale
      // version means someone else's edit would be overwritten.
      const fields = err instanceof ApiError ? (err.fields ?? {}) : {}
      setFieldErrors(fields)
      if (err instanceof ApiError && err.code === "schema_stale") setSchemaStale(true)
      setSaveError(Object.keys(fields).length > 0 ? null : errorText(err))
    },
  })

  const remove = useMutation({
    mutationFn: () =>
      api.del<void>(`/assets/${id}?confirm=${encodeURIComponent(asset!.display_name)}`),
    onSuccess: () => {
      invalidateAssets(queryClient)
      navigate({ pathname: "/assets", search: location.search }, { replace: true })
    },
    onError: notify.error,
  })

  const archived = Object.entries(asset?.archived_attrs ?? {})
  // Everything this device's category and model give it, in schema order --
  // including the derived number, which is as much a property of the device as
  // anything typed in.
  // Same query key ModelPicker uses, so opening the edit form does not refetch.
  const models = useQuery({
    queryKey: ["models"],
    queryFn: () => api.get<ProductModelRow[]>("/models"),
  })
  const model = (models.data ?? []).find((m) => m.id === asset?.model_id)
  // The line under the number reads 类别 · 型号 · 厂商 (handoff §4); the
  // category is a name here, not the id the asset carries.
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/categories"),
  })
  const categoryName = (categories.data ?? []).find((c) => c.id === asset?.category_id)?.name

  const shown = fieldsForModel(schema.data?.fields ?? [], asset?.model_id ?? null)
  const events = timeline.data ?? []

  // The attributes in blocks by field group (decision 262). A group is a
  // shortcut for binding several fields at once (016, decision 105), so it is
  // also the nearest thing this system has to "these belong together". A
  // field in two groups is drawn under the first; whatever no group claims
  // goes last, under "other" -- or, with no groups at all, in one block with
  // no subheading, which is how the page read before.
  const fieldGroups = useQuery({
    queryKey: ["field-groups", "all"],
    queryFn: () => api.get<FieldGroupRow[]>("/field-groups"),
  })
  const groupList = Array.isArray(fieldGroups.data) ? fieldGroups.data : []
  const placed = new Set<string>()
  const blocks = groupList
    .map((g) => ({
      name: g.name,
      fields: shown.filter((f) => {
        if (placed.has(f.key) || !g.field_ids.includes(f.id)) return false
        placed.add(f.key)
        return true
      }),
    }))
    .filter((b) => b.fields.length > 0)
  const ungrouped = shown.filter((f) => !placed.has(f.key))
  if (blocks.length === 0) blocks.push({ name: "", fields: ungrouped })
  else if (ungrouped.length > 0) blocks.push({ name: t.assets.otherFields, fields: ungrouped })

  // The moves the header offers (decision 262), from the statuses the server
  // says this device may go to. Checking out and returning are the two that a
  // status makes likely, so whichever of them applies is a button of its own;
  // every move, those included, is in the menu beside them. Two buttons at
  // most, then: a row of five verbs is a row nobody reads.
  const next = detail.data?.next_statuses ?? []
  const direct: TransferAction[] = [
    ...(next.includes("in_use") ? (["checkout"] as const) : []),
    ...(next.includes("in_stock") ? (["checkin"] as const) : []),
  ]
  const moveDenied = deniedReason("transfer.create")
  const since = detail.data?.status_since ?? null

  return (
    /* Handoff §4: 1100 wide at most, 30px between blocks. The cap is the
     * prototype's number (decision 215) -- a device page is read, and a
     * two-column attribute list wider than that stops reading as pairs. */
    <div className="grid gap-[30px]">
      {/* Back, and it always goes to the list -- not wherever the browser
          happened to come from. Someone who arrived from a scan, from
          finishing a form, or from the audit's "just this object" is on this
          page to read a device, and the list is the place that answers "which
          other ones". The list's filters ride along in this page's own query
          string, so handing them back is handing back what we were given.
          Nothing to restore, nothing to remember, and it survives a refresh. */}
      <Button variant="ghost" size="sm" className="w-fit" asChild>
        <Link to={{ pathname: "/assets", search: location.search }}>
          <ArrowLeft />
          {t.assets.title}
        </Link>
      </Button>
      <div>
        <StateBoundary
          isLoading={detail.isLoading}
          error={detail.error as Error | null}
          onRetry={() => detail.refetch()}
        >
          {asset && (
            <div className="grid gap-[30px]">
              <header className="grid gap-2">
                {/* pe-10 leaves room for the print button and, past it, the
                    dialog's own close button. */}
                {/* A page title, not a number in a cell: the same number set
                    inside a table stays plain, because there it is a value to
                    match character by character rather than the name of the
                    page you are on. Tabular figures either way. */}
                {/* The number and the verbs share a line: the number is what
                    you came to identify, the buttons are what you came to do,
                    and on a page this wide keeping them apart left a band of
                    nothing between them. They wrap under on a narrow panel,
                    which is the only width where the row cannot hold both. */}
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                  <h1 className="font-heading flex flex-wrap items-center gap-3 text-[30px] leading-tight">
                    <span className="tabular-nums">{asset.display_name}</span>
                    <StatusBadge status={asset.status} className="text-xs" />
                    {/* How long, beside what (decision 266): "in repair" says
                        little until it says for how long. The exact moment is
                        on hover. Absent when the server cannot say. */}
                    {since && (
                      <span
                        className="text-neutral-400 font-sans text-[13px] font-normal"
                        title={t.assets.statusSince(formatDateTime(since))}
                      >
                        · {t.assets.inStatusFor(daysSince(since))}
                      </span>
                    )}
                  </h1>
                  {/* Everything you can DO to this device, in one row, ordered by
                    how often it is done: label it, correct it, move it. The page
                    below is what the device IS; these are the verbs, and keeping
                    them together is what lets the reading part stay readable.

                    Moving is the primary because it is why this system exists.
                    The other two are outlines -- printing is occasional, editing
                    happens about once in a device's life. */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    {canPrint && (
                      <Button
                        variant="secondary"
                        disabled={deniedReason("print") !== undefined}
                        title={deniedReason("print") ?? t.print.action}
                        onClick={() => setPrinting(true)}
                      >
                        <Printer />
                        {t.print.action}
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => setEditOpen(true)}>
                      {t.assets.editAttrs}
                    </Button>
                    {/* In the header row with the other verbs, as the handoff
                        draws it (§4), and still asking for the number to be
                        typed: near enough to find, and the phrase is what keeps
                        it from being hit on the way to anything else. */}
                    <ConfirmDialog
                      trigger={
                        <Button variant="destructive" disabled={remove.isPending}>
                          {t.assets.delete}
                        </Button>
                      }
                      title={t.assets.deleteTitle}
                      description={t.assets.deleteHint(asset.display_name)}
                      confirmLabel={t.assets.delete}
                      tone="danger"
                      requirePhrase={asset.display_name}
                      onConfirm={() => remove.mutate()}
                    />
                    {direct.map((action, i) => (
                      <Button
                        key={action}
                        variant={i === 0 ? "default" : "secondary"}
                        disabled={moveDenied !== undefined}
                        title={moveDenied}
                        onClick={() => startMove(action)}
                      >
                        {tTransfer.kind[action]}
                      </Button>
                    ))}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant={direct.length === 0 ? "default" : "outline"}
                          disabled={moveDenied !== undefined}
                          title={moveDenied}
                        >
                          {tTransfer.actions.more}
                          <CaretDown />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {transferActions().map(([action, label]) => {
                          // Disabled with the reason rather than missing: the
                          // menu is also where someone learns what exists.
                          const reason =
                            action === "checkout" && !next.includes("in_use")
                              ? t.assets.terminal(statuses.label(asset.status))
                              : action === "checkin" && !next.includes("in_stock")
                                ? t.assets.terminal(statuses.label(asset.status))
                                : action === "status" && next.length === 0
                                  ? t.assets.terminal(statuses.label(asset.status))
                                  : undefined
                          return (
                            <DropdownMenuItem
                              key={action}
                              disabled={reason !== undefined}
                              title={reason}
                              onSelect={() => startMove(action)}
                            >
                              {label}
                            </DropdownMenuItem>
                          )
                        })}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                {/* Data, not prose. The mock had a sentence here explaining how
                    the number is derived -- that belongs to the entry form,
                    where somebody is deciding whether to type one. No model, no
                    line; model without a vendor, no separator left hanging. */}
                {(categoryName || model) && (
                  <p className="text-neutral-400 text-[13px]">
                    {[categoryName, model?.name, model?.vendor_name].filter(Boolean).join(" · ")}
                  </p>
                )}
              </header>

              {printing && <PrintDialog ids={[id]} onClose={() => setPrinting(false)} />}

              {/* Four facts that answer "where is it and whose is it" without
                  opening anything. They used to sit inside the transfer card,
                  which meant reading them cost finding the form that changes
                  them. On --card because this band is the one raised thing on
                  a page that is otherwise flat. */}
              <dl className="bg-card grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-[18px_24px] rounded-md p-[18px_22px] text-sm shadow-sm">
                <div>
                  <dt className="text-neutral-500 text-xs">{t.assets.currentHolder}</dt>
                  <dd className="mt-1">{asset.holder.name ?? asset.holder.id}</dd>
                </div>
                <div>
                  <dt className="text-neutral-500 text-xs">{t.assets.currentOwner}</dt>
                  <dd className="mt-1">{asset.owner?.name ?? t.common.none}</dd>
                </div>
                <div>
                  <dt className="text-neutral-500 text-xs">{t.assets.home}</dt>
                  {/* Both halves of the home, not just the place.
                   *
                   * The home owner decides who becomes responsible when this
                   * device is returned -- `destination()` hands it over with the
                   * device -- and it was editable in the form below while being
                   * printed nowhere. A person who has been made responsible by a
                   * setting nobody can see has no way to find out that they were.
                   * Under the place rather than in a fifth cell: it is the same
                   * fact, and the band answers four questions. */}
                  <dd className="mt-1">
                    {asset.home_holder?.name ?? t.assets.homeNone}
                    {asset.home_owner && (
                      <span className="text-neutral-500 block text-xs">
                        {t.assets.homeOwnerIs(asset.home_owner.name)}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-neutral-500 text-xs">{t.assets.createdAt}</dt>
                  <dd className="mt-1 tabular-nums">{formatDate(asset.created_at)}</dd>
                </div>
              </dl>

              {/* Two columns (033 decision 262): what the device is on the
                  left, what has happened to it on the right, so the two are
                  read side by side rather than one after a long scroll. One
                  column on a narrow screen, attributes first -- identity
                  before history. */}
              <div className="grid items-start gap-[30px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div className="grid content-start gap-[30px]">
              {/* What this device is, before what can be done to it (015,
                  decision 104). Read-only: editing is a button in the header
                  now, so this section has one job and does it without a form
                  in the way. Two columns of rows rather than four columns of
                  pairs -- a value belongs beside its label, and at four across
                  a long value wrapped under a short one and stopped looking
                  like a pair at all.

                  The badge on the right says why a value is the way it is:
                  unique, inherited from somewhere else, or computed and
                  therefore not typed by anyone. */}
              <section aria-label={t.assets.attrs} className="grid content-start gap-3">
                <h2 className="font-heading text-base leading-tight">{t.assets.attrs}</h2>
                {shown.length === 0 ? (
                  <div className="bg-card rounded-md p-6 shadow-sm">
                    <Empty>
                      <EmptyHeader>
                        {/* Two different reasons for an empty card, and saying
                            the wrong one sends someone to the category page to
                            add a field that is already there. */}
                        <EmptyDescription>
                          {(schema.data?.fields ?? []).length > 0
                            ? t.assets.noAttrsForModel
                            : t.assets.noAttrs}
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  </div>
                ) : (
                  /* Two columns from 340px each, 40px apart; each row 10px
                     tall on either side with a rule that fades over 24px at
                     both ends (handoff §4). */
                  <div className="grid gap-5">
                    {blocks.map((b) => (
                      <div key={b.name || "all"} className="grid gap-1">
                        {b.name && (
                          <h3 className="text-neutral-400 text-xs font-medium">{b.name}</h3>
                        )}
                        <dl className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-x-10 text-sm">
                          {b.fields.map((f) => (
                            <div
                              key={f.key}
                              className="flex items-center gap-4 bg-[linear-gradient(to_right,transparent,var(--border-muted)_24px,var(--border-muted)_calc(100%-24px),transparent)] bg-[length:100%_1px] bg-bottom bg-no-repeat py-2.5"
                            >
                              <dt className="text-neutral-500 w-[110px] shrink-0 text-[13px]">{f.label}</dt>
                              <dd
                                className={cn(
                                  "min-w-0 flex-1 break-words tabular-nums",
                                  (f.type === "computed" || f.type === "mac" || f.is_unique) && "font-mono text-[13px]",
                                )}
                              >
                                {attrText(asset.attrs[f.key])}
                              </dd>
                              {/* At most one: computed is the strongest thing to say
                                  about a value, then that it must be unique, then
                                  where it came from. Three badges on one row would
                                  be a legend, not a label. */}
                              {f.type === "computed" ? (
                                <Badge variant="outline" className="text-[10px]">{t.common.computed}</Badge>
                              ) : f.is_unique ? (
                                <Badge variant="outline" className="text-[10px]">{t.common.unique}</Badge>
                              ) : f.inherited_from ? (
                                <Badge variant="outline" className="text-[10px]">{t.common.inherited}</Badge>
                              ) : null}
                            </div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
                {/* Last in this section, after the fields, and outside the
                    field list.
                    Not in the same dl: a note has no key, no type and no
                    binding, so it is not a field, and there it would pass for
                    one -- the test below counts those pairs precisely so a
                    field cannot go missing unnoticed.
                    Here at all because reading it should not cost opening the
                    form that changes it, which is what 015 decision 104 said
                    about the values above it. Full width because it is prose,
                    and absent when empty: a labelled blank claims somebody
                    looked and had nothing to say. */}
                {asset.note && (
                  <div className="flex items-start gap-4 pt-1 text-sm">
                    <span className="text-neutral-500 w-[110px] shrink-0 text-[13px]">{t.assets.note}</span>
                    <p className="min-w-0 flex-1 break-words">{asset.note}</p>
                  </div>
                )}
              </section>

              {(detail.data?.value_history ?? []).length > 0 && (
                <section aria-label={t.assets.valueHistory} className="grid content-start gap-3">
                  <h2 className="font-heading text-base leading-tight">{t.assets.valueHistory}</h2>
                  <div className="bg-card rounded-md p-[18px_22px] shadow-sm">
                    <ul className="grid gap-1 font-mono text-sm">
                      {(detail.data?.value_history ?? []).map((h, i) => (
                        <li key={i}>
                          {h.key}: {h.value}
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}

              {/* A card, not a fold. These values are the reason a device shows
                  a field its category no longer has; hiding the explanation
                  behind a click leaves the odd thing visible and the reason for
                  it not. Chips because each is one short fact -- name and
                  value -- and a list of two-word rows was a table pretending to
                  be prose. */}
              {archived.length > 0 && (
                <section
                  aria-label={t.assets.archivedFields}
                  className="bg-card grid content-start gap-3 rounded-md p-[18px_22px] shadow-sm"
                >
                  <h2 className="font-heading flex items-center gap-2 text-base leading-tight">
                    {t.assets.archivedFields}
                    <Badge variant="outline" className="text-[10px] font-normal">
                      {t.assets.readOnly}
                    </Badge>
                  </h2>
                  <ul className="flex flex-wrap gap-2">
                    {archived.map(([k, v]) => (
                      <li key={k} className="bg-background rounded-[6px] border px-3 py-1.5 text-sm">
                        <span className="text-muted-foreground">{k}</span>
                        <span className="text-muted-foreground/60 px-1.5">·</span>
                        <span className="tabular-nums">{String(v)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
                </div>
              <section aria-label={t.assets.transfers} className="grid content-start gap-3">
                <h2 className="font-heading text-base leading-tight">{t.assets.transfers}</h2>
                <div className="grid gap-4">
                  {editing && (
                    <EditEvent event={editing} assetID={id} onClose={() => setEditing(null)} />
                  )}
                  {/* A table, like every other list here. No asset column: the
                      whole page is one device, and a column repeating its
                      number forty times says nothing forty times.

                      Correcting goes in the right-click menu rather than a
                      button in the cell -- a control inside a row fires with
                      the row, and one click gives two results. Only the last
                      event can be corrected, and the item for the others is
                      disabled rather than absent: somebody who cannot see it
                      cannot learn it exists. */}
                  <TableFrame>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{tAudit.when}</TableHead>
                          {/* Takes the slack; the two around it are short. */}
                          <TableHead className="w-full">{tAudit.change}</TableHead>
                          <TableHead>{tAudit.actor}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {events.map((ev) => (
                          <ContextMenu key={ev.id}>
                            <ContextMenuTrigger asChild>
                              <TableRow>
                                <TableCell
                                  className="text-neutral-400 whitespace-nowrap tabular-nums"
                                  title={formatDateTime(ev.created_at)}
                                >
                                  {formatRelative(ev.created_at)}
                                </TableCell>
                                <TableCell>
                                  <MovementCell event={ev} />
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  {ev.actor?.name ?? t.common.none}
                                </TableCell>
                              </TableRow>
                            </ContextMenuTrigger>
                            <ContextMenuContent>
                              <ContextMenuItem
                                disabled={ev.id !== tailID}
                                onSelect={() => setEditing(ev)}
                              >
                                {tTransfer.editTail}
                              </ContextMenuItem>
                            </ContextMenuContent>
                          </ContextMenu>
                        ))}
                      </TableBody>
                    </Table>
                  </TableFrame>
                </div>
              </section>

              </div>

              {/* Moving, behind the primary button. Not a page of its own:
                  a move is two or three fields and a note, it is done from the
                  device you are already looking at, and when it lands the state
                  and the new event are both on the page behind the dialog. An
                  address would have bought nothing and cost a navigation. */}
              <TransferDialog
                assetIDs={[id]}
                open={transferOpen}
                onOpenChange={setTransferOpen}
                initialAction={transferAction}
                onDone={(n) => {
                  notify.success(tTransfer.actions.done(n))
                  queryClient.invalidateQueries({ queryKey: ["asset", id] })
                  queryClient.invalidateQueries({ queryKey: ["timeline", id] })
                }}
              />

              {/* Editing behind a button, not a section on the page.
                  A device's model, home and field values are set about once in
                  its life; on the page they were taking the room that reading
                  the device should have, and every visit paid for an edit that
                  almost never happens. The Collapsible that used to hide half
                  of it is gone with the section -- a dialog is already the
                  "not now" state, and two layers of hiding is one too many. */}
              <Dialog open={editOpen} onOpenChange={setEditOpen}>
                <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>{t.assets.editAttrs}</DialogTitle>
                    <DialogDescription>{t.assets.editAttrsHint}</DialogDescription>
                  </DialogHeader>
                  <div className="grid gap-6">
                    {saveError && <Alert variant="destructive"><AlertDescription className="grid gap-2">
                      {saveError}
                      {schemaStale && <Button variant="outline" disabled={schema.isFetching} onClick={async () => {
                        const result = await schema.refetch()
                        if (result.isSuccess) {
                          setSchemaStale(false)
                          setSaveError(null)
                        } else {
                          setSaveError(errorText(result.error))
                        }
                      }}>
                        {schema.isFetching && <Spinner aria-hidden />}{t.assets.refreshSchema}
                      </Button>}
                    </AlertDescription></Alert>}
                    {/* A sentence that belongs to the device and to no category's
                  schema: the scratch on the lid, the trial it is out on. It
                  sits with the built-ins because that is what it is. */}
                    <Field>
                      <FieldLabel htmlFor="asset-note">{t.assets.note}</FieldLabel>
                      <Textarea
                        id="asset-note"
                        rows={2}
                        value={note}
                        placeholder={t.assets.notePlaceholder}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </Field>

                    {/* No second layer of hiding. This used to be a
                      Collapsible on the page, because the model, the home and
                      the category's fields were taking the room a movement
                      should have had. The dialog already IS the "not now"
                      state, so folding things inside it only meant two clicks
                      to reach what the dialog was opened for. */}
                    <>
                      {/* Where it belongs when it is not out. Editable here rather
                    than on the entry form: a device's home changes when it is
                    relocated for good, which is an edit, not a recording. */}
                      <FieldSet>
                        <div className="mb-3 flex items-center gap-1.5">
                          <FieldLegend variant="label" className="mb-0">
                            {t.assets.home}
                          </FieldLegend>
                          <Hint>{t.assets.homeHint}</Hint>
                        </div>
                        {/* Boxed, because the fields underneath it are not part
                          of it: with everything at one indent the model and the
                          category's own fields read as more of the home. */}
                        <FieldGroup className="grid gap-4 rounded-md border p-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="home-holder">{t.assets.homeHolder}</FieldLabel>
                            {/* Searchable: holders grow without bound. */}
                            <SearchSelect
                              id="home-holder"
                              value={homeID === NONE ? "" : homeID}
                              onChange={(v) => setHomeID(v === "" ? NONE : v)}
                              placeholder={t.assets.homeNone}
                              options={(holders.data ?? []).map((h) => ({
                                value: h.id,
                                label: h.name,
                              }))}
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="home-owner">{t.assets.homeOwner}</FieldLabel>
                            <SearchSelect
                              id="home-owner"
                              value={homeOwnerID === NONE ? "" : homeOwnerID}
                              onChange={(v) => setHomeOwnerID(v === "" ? NONE : v)}
                              placeholder={t.common.none}
                              options={(users.data ?? [])
                                .filter((u) => u.status === "active")
                                .map((u) => ({ value: u.id, label: u.name }))}
                            />
                          </Field>
                        </FieldGroup>
                      </FieldSet>

                      {/* The model and the category's own fields, under a legend
                        of their own so the group above them ends somewhere. */}
                      <FieldSet>
                        <FieldLegend variant="label">{t.assets.attrs}</FieldLegend>
                        <FieldGroup className="grid gap-4 rounded-md border p-4">
                          <ModelPicker
                            value={modelId}
                            values={values}
                            confirmOverwrite
                            onChange={(mid, patch) => {
                              setModelId(mid)
                              setValues((cur) => ({ ...cur, ...patch }))
                            }}
                          />

                          {schema.data && (
                            <DynamicForm
                              fields={fieldsForModel(schema.data.fields, asset.model_id)}
                              values={values}
                              errors={fieldErrors}
                              onChange={(k, v) => setValues((cur) => ({ ...cur, [k]: v }))}
                            />
                          )}
                        </FieldGroup>
                      </FieldSet>
                    </>

                    <DialogFooter>
                      <Button onClick={() => save.mutate()} disabled={save.isPending || schemaStale || schema.isFetching}>
                        {save.isPending && <Spinner aria-hidden />}
                        {save.isPending ? t.assets.saving : t.assets.save}
                      </Button>
                    </DialogFooter>
                  </div>
                </DialogContent>
              </Dialog>

            </div>
          )}
        </StateBoundary>
      </div>
    </div>
  )
}
