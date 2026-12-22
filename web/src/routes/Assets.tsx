import { ArrowsLeftRight, Info, DotsThreeVertical, Printer, MagnifyingGlass } from "@phosphor-icons/react"
import { useEffect, useRef, useState } from "react"
import { useNavigate, useNavigationType } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { invalidateAssets } from "@/features/assets/invalidateAssets"
import { api } from "@/lib/api"
import { notify } from "@/lib/notify"
import type {
  Asset,
  AssetPage,
  BoundField,
  Category,
  CategorySchema,
  HolderEntity,
  User,
} from "@/lib/types"
import type { FieldDefinitionRow, ProductModelRow, VendorRow } from "@/lib/metaTypes"
import type { ListPage } from "@/features/metadata/CrudPage"
import { modelLabel } from "@/lib/metaTypes"
import { cn } from "cn"
import { t, tImport, tTransfer } from "@/i18n"
import { StatusBadge } from "@/features/statuses/StatusBadge"
import { StateBoundary } from "@/components/StateBoundary"
import { Ellipsis } from "@/features/common/Ellipsis"
import {
  BUILTIN_COLUMNS,
  useBuiltinColumns,
  useColumnSelection,
} from "@/features/assets/useColumns"
import { ActionBar } from "@/features/assets/ActionBar"
import { PrintDialog } from "@/features/print/PrintDialog"
import { usePrinting } from "@/features/print/usePrinting"
import { PageHeader } from "@/features/common/PageHeader"
import { Pager } from "@/features/common/Pager"
import { ConfirmDialog } from "@/features/common/ConfirmDialog"
import {
  TransferDialog,
  transferActions,
  type TransferAction,
} from "@/features/transfers/TransferDialog"
import { usePermissions } from "@/features/auth/usePermissions"
import { ExportDialog } from "@/features/assets/ExportDialog"
import { NewAssetDialog } from "@/features/assets/NewAssetDialog"
import { FilterBar, type FilterDimension } from "@/features/assets/FilterBar"
import { SavedViews } from "@/features/assets/SavedViews"
import { StatusTabs } from "@/features/assets/StatusTabs"
import { FOLD_ABOVE } from "@/features/common/useFoldable"
import { useAddress } from "@/features/common/useAddress"
import { useComposedInput } from "@/features/common/useComposedInput"
import { ImportDialog } from "@/features/import/ImportDialog"
import { TableFrame } from "@/features/common/TableFrame"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useSelection } from "@/features/assets/useSelection"
import { SelectAllBanner } from "@/features/assets/SelectAllBanner"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

/** Offered page sizes. The first is the default. */
/**
 * The page numbers to draw: always the first and last, always the current and
 * its neighbours, an ellipsis for whatever is skipped. `null` marks a gap.
 *
 * A row of ten thousand buttons is not navigation, and neither is a bare
 * "next" -- somebody looking for the end of the list needs to be able to jump.
 */
/** Renders one custom attribute. Booleans read as words, not as true/false. */
function cellText(v: unknown): string {
  if (v === true) return t.common.yes
  if (v === false) return t.common.no
  return String(v ?? "")
}

export function Assets() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const searchRef = useRef<HTMLInputElement>(null)

  // Every filter is read from the address on every render (033 decision 255):
  // the overview and the holder page link here with one already chosen, a
  // device page links back with the ones it was opened from, and the sidebar's
  // plain /assets means none. A copy in useState read the address once and
  // wrote itself back from then on, which is what W-2 and W-4 were.
  const { searchParams, write, replaceFilters, page, pageSize, setPage, setPageSize } =
    useAddress()
  const q = searchParams.get("q") ?? ""
  const setQ = (next: string) => write({ q: next })
  const search = useComposedInput(q, setQ)
  // Not in the address: how much of a menu is open is a posture in one
  // visit, not a place to share. Same judgement 025 made about folding.
  const [showAllFields, setShowAllFields] = useState(false)
  const [importing, setImporting] = useState(false)
  const categoryId = searchParams.get("category_id") ?? ""
  // Models used to belong to categories, and a model chosen under the old one
  // filtered the list down to nothing, so changing the category drops it --
  // in the same write, not in an effect that would also fire on arrival.
  // The subtree switch goes with the category it qualified.
  const setCategoryId = (v: string) =>
    write({ category_id: v, model_id: null, ...(v ? {} : { include_descendants: null }) })
  const includeDescendants = searchParams.get("include_descendants") !== "false"
  const setIncludeDescendants = (v: boolean) => write({ include_descendants: v ? null : "false" })
  const status = searchParams.get("status") ?? ""
  const setStatus = (v: string) => write({ status: v })
  const ownerId = searchParams.get("owner_id") ?? ""
  const setOwnerId = (v: string) => write({ owner_id: v })
  const holderId = searchParams.get("holder_id") ?? ""
  /**
   * Whether the holder filter means "here" or "here and everything below".
   *
   * The holders page links in with it set -- a company's pane says "see the 42
   * devices here" and the list on the other end has to count the same 42.
   * Not surfaced as a control: the filter bar's holder picker has always meant
   * "this one holder", so picking one by hand drops it.
   */
  const holderDescendants = searchParams.get("holder_include_descendants") === "true"
  const setHolderId = (v: string) => write({ holder_id: v, holder_include_descendants: null })
  // Which model the list is looking at. Filter values are never persisted
  // across sessions; only the choice of columns is (015, decision 103). It is
  // also what unlocks a model field's column.
  const modelId = searchParams.get("model_id") ?? ""
  const setModelId = (v: string) => write({ model_id: v })
  // The whole fleet from one supplier (016). Not narrowed by category.
  const vendorId = searchParams.get("vendor_id") ?? ""
  const setVendorId = (v: string) => write({ vendor_id: v })
  const { keys: chosenColumns, toggle } = useColumnSelection(categoryId)
  const { can, deniedReason } = usePermissions()
  // The built-ins are the same everywhere, so their selection is not per
  // category the way the field columns are.
  const builtins = useBuiltinColumns()
  const selection = useSelection()
  // The row menu prints one device; the bar prints the ticked ones. Two states
  // because they are two acts, and a menu that printed the selection would be
  // a surprise for anyone who right-clicked a row they had not ticked.
  const [printingOne, setPrintingOne] = useState<string | null>(null)
  const { enabled: printing } = usePrinting()
  // The overview's quick-entry card links here with `new=1` and a category
  // already picked. Taken once and then out of the address: a dialog is not a
  // place, and leaving it there would reopen it on every return.
  const [creating, setCreating] = useState(searchParams.get("new") === "1")
  useEffect(() => {
    if (searchParams.has("new")) write({ new: null }, { keepPage: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arrival only
  }, [])
  const [cloneSourceID, setCloneSourceID] = useState<string | undefined>()
  const [exporting, setExporting] = useState(false)
  // A context menu closes as it fires, so what it starts is parked here and
  // rendered outside the table.
  const [rowTransfer, setRowTransfer] = useState<{ id: string; action: TransferAction } | null>(
    null,
  )
  const [deleting, setDeleting] = useState<Asset | null>(null)

  const removeOne = useMutation({
    mutationFn: (a: Asset) =>
      api.del<void>(`/assets/${a.id}?confirm=${encodeURIComponent(a.display_name)}`),
    onSuccess: (_, a) => {
      setDeleting(null)
      invalidateAssets(queryClient)
      notify.success(t.assets.deleted(a.display_name))
    },
    onError: notify.error,
  })

  // A barcode scanner types into whatever has focus. Without this the operator
  // has to click the box first, and "the scanner just works" stops being true.
  // Selected as well: coming Back from a scanned device finds its number still
  // in the box, and the next scan has to replace it rather than append to it.
  useEffect(() => {
    searchRef.current?.focus()
    searchRef.current?.select()
  }, [])

  // "/" puts the cursor in the search box from anywhere on the page (033
  // decision 260) -- except where "/" is something being typed: another box,
  // a text area, an open dialog's field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return
      e.preventDefault()
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  // Export takes the filters and nothing else: a CSV of whichever page you
  // happened to be looking at would be a trap.
  const params = new URLSearchParams()
  if (q) params.set("q", q)
  if (categoryId) {
    params.set("category_id", categoryId)
    params.set("include_descendants", String(includeDescendants))
  }
  if (status) params.set("status", status)
  if (ownerId) params.set("owner_id", ownerId)
  if (modelId) params.set("model_id", modelId)
  if (vendorId) params.set("vendor_id", vendorId)
  if (holderId) {
    // The kind travels with the id: the server filters on the pair, and an id
    // without one would match a user and an entity that happened to share it.
    params.set("holder_type", "entity")
    params.set("holder_id", holderId)
    if (holderDescendants) params.set("holder_include_descendants", "true")
  }

  // What the status tabs count under: everything but the status itself, which
  // each tab supplies for its own number.
  const countParams = new URLSearchParams(params)
  countParams.delete("status")

  const listParams = new URLSearchParams(params)
  listParams.set("limit", String(pageSize))
  listParams.set("offset", String(page * pageSize))

  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/categories"),
  })

  const categoryName = (id: string) =>
    (categories.data ?? []).find((c) => c.id === id)?.name ?? t.common.none

  // One query for the whole page rather than a lookup per row: the list shows
  // a model by name and by who makes it, and both live on the model.
  const models = useQuery({
    queryKey: ["models"],
    queryFn: () => api.get<ProductModelRow[]>("/models"),
  })
  // These lists answer in two shapes by design -- an array when asked plainly,
  // an envelope when asked with paging (decision 92) -- and this page asks
  // plainly. Normalising once means a cache entry filled by some other caller
  // cannot turn a filter into a crash.
  const modelList = Array.isArray(models.data) ? models.data : []
  const vendors = useQuery({
    queryKey: ["vendors"],
    queryFn: () => api.get<VendorRow[]>("/vendors"),
  })
  const vendorList = Array.isArray(vendors.data) ? vendors.data : []
  const modelOf = (id: string | null) =>
    id === null ? undefined : modelList.find((m) => m.id === id)

  /** What one built-in column reads for one device. */
  const builtinCell = (key: (typeof BUILTIN_COLUMNS)[number], a: Asset) => {
    switch (key) {
      // Named, not the id: the list is read across categories whenever the
      // filter is off.
      case "category":
        return categoryName(a.category_id)
      case "status":
        return <StatusBadge status={a.status} />
      case "holder":
        return a.holder.name ?? t.common.none
      case "model":
        return modelOf(a.model_id)?.name ?? ""
      case "vendor":
        return modelOf(a.model_id)?.vendor_name ?? ""
      case "owner":
        return a.owner?.name ?? t.common.none
      case "note":
        return a.note
    }
  }

  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<User[]>("/users"),
  })

  const holders = useQuery({
    queryKey: ["holders"],
    queryFn: () => api.get<HolderEntity[]>("/holders"),
  })

  const schema = useQuery({
    queryKey: ["schema", categoryId],
    queryFn: () => api.get<CategorySchema>(`/categories/${categoryId}/schema`),
    enabled: categoryId !== "",
  })
  // Without a category there is still a column menu to fill. It used to be
  // empty, because the only source of fields was a category's schema and that
  // query did not even run -- so "show me every Dell device and its firmware
  // version" had no way to be asked. The whole library instead; the unlock
  // rule below is what keeps a model's field from becoming a column of blanks.
  const library = useQuery({
    queryKey: ["fields", "all"],
    queryFn: () => api.get<ListPage<FieldDefinitionRow>>("/fields?limit=500"),
  })

  const assets = useQuery({
    queryKey: ["assets", listParams.toString()],
    queryFn: () => api.get<AssetPage>(`/assets?${listParams.toString()}`),
    placeholderData: (prev) => prev,
  })

  // The list's own address goes along, so the device page's way back returns
  // to this page of this question (decision 263).
  const openDevice = (id: string) =>
    navigate({ pathname: `/assets/${id}`, search: searchParams.toString() })

  // In display order: the range gesture counts rows as they are seen, and the
  // header checkbox means "this page", not "everything loaded".
  const pageIds = (assets.data?.items ?? []).map((a) => a.id)

  // A unique exact hit means the operator scanned a specific device.
  //
  // Except on the way Back (033 decision 254, W-1). The list is restored from
  // the address with the scanned number still in it, the cached answer still
  // says "exactly one", and following it again bounced the operator straight
  // back onto the device they had just left -- Back could never reach the
  // list. So a search that arrived by Back is not followed; the first change
  // to it is, including the same number scanned again over the selection.
  // And never an answer left over from the previous search: placeholder data
  // is the last question's, and its exact hit is not this one's.
  const navigationType = useNavigationType()
  const arrivedWith = useRef(navigationType === "POP" && q !== "" ? q : null)
  useEffect(() => {
    if (arrivedWith.current !== null && arrivedWith.current !== q) arrivedWith.current = null
    const id = assets.data?.exact_match_id
    if (!id || assets.isPlaceholderData || arrivedWith.current === q) return
    navigate(`/assets/${id}`)
  }, [assets.data?.exact_match_id, assets.isPlaceholderData, q, navigate])

  // The category's own fields plus every device-side field there is.
  //
  // A category's schema stopped carrying its models' fields in 026, so taking
  // the pool from it alone would have quietly removed those columns the moment
  // a category was picked -- the opposite of what this round was for. The
  // device-side half comes from the library, where a row already says which
  // models and vendors it is bound to, and the unlock rule below is what keeps
  // it from becoming a column of blanks.
  const isDeviceField = (f: FieldDefinitionRow | BoundField) =>
    (f.model_ids ?? []).length > 0 || (f.vendor_ids ?? []).length > 0
  const deviceFields = (library.data?.items ?? []).filter(isDeviceField)
  const available = (
    categoryId !== ""
      ? [...(schema.data?.fields ?? []), ...deviceFields]
      : (library.data?.items ?? [])
  ).filter((f) => f.type !== "computed")
  // A device field's column says nothing until the rows are devices that have
  // the field, so it unlocks only once a filter has narrowed to those (015,
  // decision 103). Locked rather than hidden, and with the reason on it: a
  // control that vanishes leaves nobody anything to read.
  //
  // The vendor filter narrows just as well as the model filter, and until 016
  // there was nothing else to narrow by. A field bound to Dell was reachable
  // only by picking one Dell model at a time -- with the vendor chosen, every
  // row on screen is one of its devices, which is exactly the condition this
  // rule is about.
  // The fields the chosen category's chain carries. Empty with no category,
  // which is the point: without one, the rows come from everywhere.
  const chainKeys = new Set((schema.data?.fields ?? []).map((f) => f.key))

  const unlocked = (f: FieldDefinitionRow | BoundField) => {
    const models = f.model_ids ?? []
    const vendors = f.vendor_ids ?? []
    if (!isDeviceField(f)) {
      // A category-bound field belongs to some categories, not all -- so it
      // unlocks on the same terms a model-bound one does: once the list is
      // narrowed to rows that have it.
      //
      // This used to be an unconditional yes, and was right while the pool of
      // fields came from the chosen category's own schema: everything in it
      // was on that chain by construction. 026 made the pool the whole library
      // so that a vendor filter alone could offer its columns, and left this
      // line standing on an invariant that had gone -- which put every
      // category's fields on offer over a list of every category's devices.
      return categoryId !== "" && chainKeys.has(f.key)
    }
    if (modelId !== "") {
      // /fields lists direct bindings. Unlike the resolved schema, model_ids
      // does not include models inheriting the field through their vendor.
      const modelVendor = modelList.find((m) => m.id === modelId)?.vendor_id
      return models.includes(modelId) || (modelVendor !== undefined && vendors.includes(modelVendor))
    }
    if (vendorId === "") return false
    // Bound to this vendor: every row the filter leaves has the field. Or
    // bound to one of its models directly, which is still a row on screen.
    return (
      vendors.includes(vendorId) ||
      models.some((id) => modelList.find((m) => m.id === id)?.vendor_id === vendorId)
    )
  }
  // Only what this category actually has, and only what applies right now.
  // The stored choice is per category already, but a field can be unbound
  // after it was chosen, the schema has not arrived yet on the first render
  // after a category change, and now the model filter can move out from under
  // a chosen column -- every one of those leaves a header with no field behind
  // it, which is a column of empty cells.
  const extraColumns = chosenColumns.filter((k) =>
    available.some((f) => f.key === k && unlocked(f)),
  )
  const total = assets.data?.total ?? 0

  // Owned by the page, placed by the frame: it stands at the table's bottom
  // edge (decision 259) rather than floating over the page.
  const actionBar = (
    <ActionBar
      selected={selection.ids}
      onClear={selection.clear}
      onDone={notify.success}
      onError={notify.error}
      onExport={() => setExporting(true)}
    />
  )

  // The five filters that are not status or search, in the order "+ Filter"
  // offers them. Each value is read from the address, as before; the chip
  // only changes where the control stands.
  const dimensions: FilterDimension[] = [
    {
      id: "category",
      label: t.assets.category,
      placeholder: t.assets.allCategories,
      value: categoryId,
      onChange: setCategoryId,
      // The row leads with the name and searches the path too: a category's
      // own name is short and repeats across the tree, and what people
      // remember is where it sits.
      options: (categories.data ?? []).map((c) => ({ value: c.id, label: c.name, keywords: c.path })),
      extra: (
        <Field orientation="horizontal" className="w-auto">
          <Checkbox
            id="descendants"
            checked={includeDescendants}
            onCheckedChange={(v) => setIncludeDescendants(v === true)}
          />
          <FieldLabel htmlFor="descendants">{t.assets.includeDescendants}</FieldLabel>
        </Field>
      ),
    },
    {
      id: "owner",
      label: t.assets.owner,
      placeholder: t.assets.allOwners,
      value: ownerId,
      onChange: setOwnerId,
      options: (users.data ?? [])
        .filter((u) => u.status === "active" || u.id === ownerId)
        .map((u) => ({ value: u.id, label: u.name })),
    },
    {
      id: "holder",
      label: t.assets.holderFilter,
      placeholder: t.assets.allHolders,
      value: holderId,
      onChange: setHolderId,
      // Arriving from the holders page means "here and below"; the chip says
      // so, or its count would not match the one on the page it came from.
      options: (holders.data ?? []).map((h) => ({
        value: h.id,
        label: h.id === holderId && holderDescendants ? t.assets.holderWithDescendants(h.name) : h.name,
      })),
    },
    {
      id: "vendor",
      label: t.assets.vendorFilter,
      placeholder: t.assets.allVendors,
      value: vendorId,
      onChange: setVendorId,
      options: vendorList.map((v) => ({ value: v.id, label: v.name })),
    },
    {
      // Not inside a category: 026 severed models from categories. The vendor
      // narrows it instead -- one direction only, because a control that
      // fills itself in when you touch another one changed without being
      // asked.
      id: "model",
      label: t.assets.modelFilter,
      placeholder: t.assets.allModels,
      value: modelId,
      onChange: setModelId,
      options: modelList
        .filter((m) => vendorId === "" || m.vendor_id === vendorId)
        .map((m) => ({
          value: m.id,
          label: modelLabel(m),
          // Model names carry part numbers, and people search by the maker as
          // often as by the number.
          keywords: m.vendor_name,
        })),
    },
  ]

  return (
    <div className="grid gap-[22px]">
      <PageHeader title={t.assets.title}>
        {/* Not a link: every credential this app has travels in a header, and
            a plain download navigation carries none of them. */}
        {/* Beside export, because they are the same job in two directions and
            importing is not a place to navigate to. */}
        <Button
          variant="outline"
          onClick={() => setImporting(true)}
          disabled={deniedReason("import") !== undefined}
          title={deniedReason("import")}
        >
          {tImport.title}
        </Button>
        <Button
          variant="outline"
          onClick={() => setExporting(true)}
          disabled={deniedReason("export") !== undefined}
          title={deniedReason("export") ?? tImport.exportHint}
        >
          {tImport.export}
        </Button>
        <Button
          onClick={() => { setCloneSourceID(undefined); setCreating(true) }}
          disabled={deniedReason("asset.create") !== undefined}
          title={deniedReason("asset.create")}
        >
          {t.assets.newAsset}
        </Button>
      </PageHeader>

      {/* The list is one thing seen in three parts: the controls that narrow
          it, the rows, and the pager under them. */}
      <div className="grid gap-[22px]">
        {/* Two rows (033 decision 256). The tabs say what state the devices
            are in and how many of each, under every other filter; the views
            menu sits at their end because a view usually picks a tab too.
            Below, the search -- still the first thing on the page, because a
            scanner types into whatever has focus -- and the filters in force
            as chips, with "+ Filter" for the rest. */}
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <StatusTabs value={status} onChange={setStatus} filters={countParams} />
          <SavedViews current={searchParams} onApply={replaceFilters} />
        </div>
        <div className="-mt-2.5 flex flex-wrap items-center gap-2 [&_[data-slot=button][role=combobox]]:h-[34px]">
          <Field className="w-[260px]">
            <FieldLabel htmlFor="q" className="sr-only">
              {t.assets.search}
            </FieldLabel>
            <InputGroup className="h-[34px] w-full">
              <InputGroupAddon className="pl-2.5">
                <MagnifyingGlass className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                id="q"
                ref={searchRef}
                placeholder={t.assets.searchPlaceholder}
                aria-keyshortcuts="/"
                {...search}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupText
                  aria-hidden
                  className="border-border text-neutral-500 rounded-sm border px-1.5 font-mono text-[11px] leading-4"
                >
                  {t.assets.searchShortcut}
                </InputGroupText>
              </InputGroupAddon>
            </InputGroup>
          </Field>

          <FilterBar
            dimensions={dimensions}
            onClearAll={() =>
              write({
                category_id: null,
                include_descendants: null,
                owner_id: null,
                holder_id: null,
                holder_include_descendants: null,
                vendor_id: null,
                model_id: null,
              })
            }
          />

          {/* The column picker used to be a bordered box of checkboxes standing
              between the filters and the table, as tall as it had fields. It is
              a menu on the table's own bar now: a category with twelve fields no
              longer pushes the rows off the screen. */}
          {/* Always here, not only once a category is chosen: the built-in
              columns exist on every device, so there is something to choose even
              under "all categories". */}
          {/* The range at the row's end (handoff §3), 12px: how many the
              filters left, said where the filters are. */}
          <span className="text-neutral-500 ml-auto text-xs tabular-nums whitespace-nowrap">
            {t.assets.rangeShort(
              total === 0 ? 0 : page * pageSize + 1,
              Math.min((page + 1) * pageSize, total),
              total,
            )}
          </span>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t.assets.columns}>
                <DotsThreeVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>{t.assets.columns}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {BUILTIN_COLUMNS.map((k) => (
                  <DropdownMenuCheckboxItem
                    key={k}
                    checked={builtins.shows(k)}
                    // Kept open: choosing columns is a handful of decisions in a
                    // row, and closing after each one makes it four trips.
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={() => builtins.toggle(k)}
                  >
                    {t.assets.columnLabels[k]}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
              {available.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{t.assets.fieldColumns}</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    {/* Long lists fold. The library grows without bound and
                        this menu is read by scanning it, which stops working
                        somewhere around the point where it fills its own
                        height. Same threshold and the same argument as the
                        rails in 025 -- and the same condition on it: the row
                        that opens the rest says how many are behind it, so
                        nobody is left guessing whether their field is missing
                        or merely hidden. */}
                    {(showAllFields ? available : available.slice(0, FOLD_ABOVE)).map((f) => (
                      <DropdownMenuCheckboxItem
                        key={f.key}
                        checked={extraColumns.includes(f.key)}
                        disabled={!unlocked(f)}
                        title={
                          unlocked(f)
                            ? undefined
                            : isDeviceField(f)
                              ? t.assets.modelColumnLocked
                              : t.assets.categoryColumnLocked
                        }
                        onSelect={(e) => e.preventDefault()}
                        onCheckedChange={() => toggle(f.key)}
                      >
                        {f.label}
                      </DropdownMenuCheckboxItem>
                    ))}
                    {!showAllFields && available.length > FOLD_ABOVE && (
                      <DropdownMenuItem
                        onSelect={(e) => {
                          e.preventDefault()
                          setShowAllFields(true)
                        }}
                      >
                        {t.assets.showAllColumns(available.length)}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <StateBoundary
          isLoading={assets.isLoading}
          error={assets.error as Error | null}
          isEmpty={assets.data?.items.length === 0}
          emptyTitle={t.assets.empty}
          emptyHint={t.assets.emptyHint}
          onRetry={() => assets.refetch()}
        >
          <>
            <TableFrame
              bar={actionBar}
              footer={
                <Pager
                  page={page}
                  pageSize={pageSize}
                  total={total}
                  onPage={setPage}
                  onPageSize={setPageSize}
                />
              }
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    {/* The row rule is a background on the tr, and a sticky cell's
                        own opaque ground covers it -- so each sticky cell draws
                        the same 1px line on top of its ground: fading in under
                        the checkbox (the row's 48px fade starts there), full
                        under the number, fading out under the actions. */}
                    <TableHead className="bg-well sticky left-0 z-[2] w-10 bg-[linear-gradient(to_right,transparent,var(--border))] bg-[length:100%_1px] bg-bottom bg-no-repeat">
                      <Checkbox
                        aria-label={t.assets.selectPage}
                        checked={
                          selection.pageAllSelected(pageIds)
                            ? true
                            : selection.pageSomeSelected(pageIds)
                              ? "indeterminate"
                              : false
                        }
                        onCheckedChange={() => selection.togglePage(pageIds)}
                      />
                    </TableHead>
                    {/* The number is not optional: it is what a row is read by
                        and what the click opens -- so it is pinned beside the
                        checkbox rather than allowed to scroll away, and the two
                        of them carry the shadow that says the rest slides
                        underneath. */}
                    <TableHead className="bg-well sticky left-10 z-[2] bg-[linear-gradient(var(--border),var(--border))] bg-[length:100%_1px] bg-bottom bg-no-repeat shadow-[14px_0_14px_-14px_rgba(0,0,0,.55)]">
                      {t.assets.sn}
                    </TableHead>
                    {BUILTIN_COLUMNS.filter(builtins.shows).map((k) => (
                      <TableHead key={k}>{t.assets.columnLabels[k]}</TableHead>
                    ))}
                    {extraColumns.map((k) => (
                      <TableHead key={k}>
                        {available.find((f) => f.key === k)?.label ?? k}
                      </TableHead>
                    ))}
                    {/* The row actions. No heading text: three icon buttons that
                        appear on hover are not a column of data, and a label over
                        them would claim they are. */}
                    <TableHead className="bg-well sticky right-0 z-[2] w-px bg-[linear-gradient(to_right,var(--border),transparent)] bg-[length:100%_1px] bg-bottom bg-no-repeat shadow-[-14px_0_14px_-14px_rgba(0,0,0,.55)]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(assets.data?.items ?? []).map((a, i) => (
                    <ContextMenu key={a.id}>
                      {/* No row menu while a selection stands. The menu acts
                          on this one device and the bar below acts on the N
                          that are ticked, and one right-click cannot mean
                          both -- right-clicking a ticked row and getting an
                          action for only that row is the kind of thing you
                          find out about afterwards. Bulk actions remain on
                          the bar; clone is intentionally single-device only. */}
                      <ContextMenuTrigger asChild disabled={selection.ids.length > 0}>
                        {/* The whole row opens the device. It used to carry the
                            pointer cursor while only the number cell listened,
                            so four columns out of five looked clickable and
                            were not. */}
                        <TableRow
                          className="group/row cursor-pointer focus-visible:-outline-offset-2"
                          data-state={selection.has(a.id) ? "selected" : undefined}
                          aria-selected={selection.has(a.id)}
                          // A stop of its own, so the list works without a
                          // mouse (033 decision 260): Enter opens the device,
                          // Space ticks it. Only when the row itself has focus
                          // -- a key pressed on the checkbox or a button in it
                          // is that control's.
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === "Enter") {
                              e.preventDefault()
                              openDevice(a.id)
                            } else if (e.key === " ") {
                              e.preventDefault()
                              selection.toggle(a.id, i)
                            }
                          }}
                          onClick={() => openDevice(a.id)}
                        >
                          <TableCell
                            className="bg-well group-hover/row:bg-[var(--row-hover)] group-data-[state=selected]/row:bg-[var(--row-selected)] group-data-[state=selected]/row:group-hover/row:bg-[var(--row-selected)] sticky left-0 z-[1] bg-[linear-gradient(to_right,transparent,var(--border-muted))] bg-[length:100%_1px] bg-bottom bg-no-repeat"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Checkbox
                              aria-label={t.common.selectOne(a.display_name)}
                              checked={selection.has(a.id)}
                              // The modifier has to be read here rather than from
                              // the cell: onCheckedChange carries no event, and a
                              // handler on the parent runs after Radix has already
                              // toggled, so the range and the tick cancel out.
                              // Radix composes this before its own and skips that
                              // one when the default is prevented, which is what
                              // keeps a Shift-click from also toggling the row.
                              onClick={(e) => {
                                if (!e.shiftKey) return
                                e.preventDefault()
                                selection.extendTo(a.id, i, pageIds)
                              }}
                              onCheckedChange={() => selection.toggle(a.id, i)}
                            />
                          </TableCell>
                          <TableCell className="bg-well group-hover/row:bg-[var(--row-hover)] group-data-[state=selected]/row:bg-[var(--row-selected)] group-data-[state=selected]/row:group-hover/row:bg-[var(--row-selected)] sticky left-10 z-[1] font-mono text-[13px] bg-[linear-gradient(var(--border-muted),var(--border-muted))] bg-[length:100%_1px] bg-bottom bg-no-repeat shadow-[14px_0_14px_-14px_rgba(0,0,0,.55)]">
                            {a.display_name}
                          </TableCell>
                          {BUILTIN_COLUMNS.filter(builtins.shows).map((k) => (
                            <TableCell
                              key={k}
                              // A note is a sentence, so it is cut off or one
                              // long one sets the width of every column beside
                              // it. The whole of it is on hover -- mouse only,
                              // since a cell is not a tab stop and giving fifty
                              // rows one each is a worse trade. Whoever needs it
                              // without a mouse opens the device, where the note
                              // is written out in full.
                              className={cn(
                                k === "note" && "text-neutral-400 max-w-[220px]",
                                k === "vendor" && "text-neutral-400",
                              )}
                            >
                              {k === "note" && a.note ? (
                                <Ellipsis text={a.note} />
                              ) : (
                                builtinCell(k, a)
                              )}
                            </TableCell>
                          ))}
                          {extraColumns.map((k) => (
                            <TableCell key={k}>{cellText(a.attrs[k])}</TableCell>
                          ))}
                          {/* One device, no ticking first. The developer's own
                              complaint was the number of clicks a single device
                              cost, and ticking it only to untick it afterwards
                              was two of them.

                              stopPropagation on every one: these sit inside the
                              row's own click target, and without it a print would
                              also open the device behind the dialog. Each carries
                              an aria-label -- an icon button with no accessible
                              name is a button a keyboard user cannot identify.
                              Always drawn (033 T036): appearing on hover left
                              nothing to find for whoever was not hovering, and
                              a touch screen never hovers. */}
                          <TableCell
                            className="bg-well group-hover/row:bg-[var(--row-hover)] group-data-[state=selected]/row:bg-[var(--row-selected)] group-data-[state=selected]/row:group-hover/row:bg-[var(--row-selected)] sticky right-0 z-[1] w-px bg-[linear-gradient(to_right,var(--border-muted),transparent)] bg-[length:100%_1px] bg-bottom bg-no-repeat shadow-[-14px_0_14px_-14px_rgba(0,0,0,.55)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-end gap-1">
                              {printing && (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={t.assets.rowPrint}
                                  disabled={!can("print")}
                                  onClick={() => setPrintingOne(a.id)}
                                >
                                  <Printer />
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={t.assets.rowTransfer}
                                disabled={!can("transfer.create")}
                                onClick={() => setRowTransfer({ id: a.id, action: "checkout" })}
                              >
                                <ArrowsLeftRight />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={t.assets.rowDetail}
                                onClick={() => openDevice(a.id)}
                              >
                                <Info />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      </ContextMenuTrigger>
                      {/* Single-device actions, including clone. Bulk actions
                          stay on the selection bar; cloning is never a batch. */}
                      <ContextMenuContent>
                        <ContextMenuItem
                          disabled={!can("asset.create")}
                          title={deniedReason("asset.create")}
                          onSelect={() => { setCloneSourceID(a.id); setCreating(true) }}
                        >
                          {t.assets.clone}
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        {transferActions().map(([action, label]) => (
                          <ContextMenuItem
                            key={action}
                            // Disabled rather than hidden: a colleague who cannot
                            // see the item has no way to learn it exists.
                            disabled={!can("transfer.create")}
                            onSelect={() => setRowTransfer({ id: a.id, action })}
                          >
                            {label}
                          </ContextMenuItem>
                        ))}
                        {/* One device, without ticking it first -- the same
                            reason every other action is on this menu. */}
                        {printing && (
                          <ContextMenuItem
                            disabled={!can("print")}
                            onSelect={() => setPrintingOne(a.id)}
                          >
                            {t.print.action}
                          </ContextMenuItem>
                        )}
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          variant="destructive"
                          disabled={!can("asset.delete")}
                          onSelect={() => setDeleting(a)}
                        >
                          {t.assets.delete}
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  ))}
                </TableBody>
              </Table>
            </TableFrame>

            {/* Only once the whole page is ticked. Twenty rows out of six hundred
                is a deliberate act that needs no offer; a full page is the gesture
                that usually means "and the rest as well". */}
            {selection.pageAllSelected(pageIds) && (
              <SelectAllBanner
                params={params}
                total={assets.data?.total ?? 0}
                selectedCount={selection.ids.length}
                onSelectAll={selection.add}
              />
            )}
          </>
        </StateBoundary>
      </div>

      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      <ExportDialog
        open={exporting}
        onOpenChange={setExporting}
        params={params}
        categoryId={categoryId}
        includeDescendants={includeDescendants}
        selected={selection.ids}
      />

      <NewAssetDialog
        open={creating}
        onOpenChange={setCreating}
        cloneSourceID={cloneSourceID}
        initialCategoryID={searchParams.get("category_id") ?? undefined}
      />

      {/* With no rows there is no table to stand under, and a selection made
          under another filter would otherwise be invisible -- and the row menu
          stays off while one stands. */}
      {assets.data?.items.length === 0 && actionBar}

      {printingOne && <PrintDialog ids={[printingOne]} onClose={() => setPrintingOne(null)} />}

      {/* Driven by the context menu, which has already closed by the time
          either of these should appear. */}
      <TransferDialog
        assetIDs={rowTransfer ? [rowTransfer.id] : []}
        open={rowTransfer !== null}
        onOpenChange={(open) => !open && setRowTransfer(null)}
        initialAction={rowTransfer?.action ?? null}
        onDone={(n) => {
          notify.success(tTransfer.actions.done(n))
          setRowTransfer(null)
        }}
      />

      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t.assets.deleteTitle}
          description={t.assets.deleteHint(deleting.display_name)}
          confirmLabel={t.assets.delete}
          tone="danger"
          requirePhrase={deleting.display_name}
          onConfirm={() => removeOne.mutate(deleting)}
        />
      )}

      {/* /assets/:id renders here: one device, in a dialog over this list. */}
    </div>
  )
}
