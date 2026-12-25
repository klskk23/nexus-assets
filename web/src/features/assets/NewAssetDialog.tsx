import { WarningCircle } from "@phosphor-icons/react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useNavigate } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { invalidateAssets } from "@/features/assets/invalidateAssets"
import { api, ApiError, type FieldErrors } from "@/lib/api"
import type {
  Asset,
  AssetStatus,
  Category,
  CategorySchema,
  HolderEntity,
  User,
} from "@/lib/types"
import { t } from "@/i18n"
import { SearchSelect } from "@/features/common/SearchSelect"
import { useStatuses } from "@/features/statuses/useStatuses"
import { useAuth } from "@/features/auth/useAuth"
import { usePermissions } from "@/features/auth/usePermissions"
import { HolderCreateDialog } from "@/features/holders/HolderCreateDialog"
import { ConfirmDialog } from "@/features/common/ConfirmDialog"
import { notify } from "@/lib/notify"
import { DynamicForm } from "@/features/assets/DynamicForm"
import { effectiveValues, fieldsForModel } from "@/features/assets/modelFields"
import { ModelPicker } from "@/features/assets/ModelPicker"
import { CloneAssetPreparation, type CloneSeed } from "./CloneAssetPreparation"
import { StateBoundary } from "@/components/StateBoundary"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel, FieldSet } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"

/** Holder ids are prefixed by kind, since an account and an entity could
 *  otherwise collide in one dropdown. Radix reserves the empty string. */
const USER_PREFIX = "user:"
const ENTITY_PREFIX = "entity:"

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preselects a category; the overview's quick-entry card arrives with one. */
  initialCategoryID?: string
  cloneSourceID?: string
}

/** Each opening owns a fresh draft, independent of late reads from a closed one. */
export function NewAssetDialog({ open, onOpenChange, initialCategoryID, cloneSourceID }: Props) {
  if (!open) return null
  if (cloneSourceID) {
    return <CloneAssetPreparation key={cloneSourceID} sourceID={cloneSourceID} onOpenChange={onOpenChange}>
      {(clone) => <NewAssetForm onOpenChange={onOpenChange} clone={clone} />}
    </CloneAssetPreparation>
  }
  return <NewAssetForm onOpenChange={onOpenChange} initialCategoryID={initialCategoryID} />
}

/** Only static, effective fields participate; explicit null blocks model defaults. */
function cloneValues(values: Record<string, unknown>, fields: CategorySchema["fields"], edited = new Set<string>()) {
  return Object.fromEntries(fields.filter((f) => f.type !== "computed").flatMap((f) => {
    if (f.is_unique && !edited.has(f.key)) return [[f.key, null]]
    return Object.hasOwn(values, f.key) ? [[f.key, values[f.key]]] : []
  }))
}

/**
 * What the next device starts with after "save and add another" (034
 * decisions 273-274): every non-unique value that has one, marked as carried;
 * unique fields explicitly empty (null also keeps a model default from
 * filling them); computed fields left to the server.
 */
function carryOver(values: Record<string, unknown>, fields: CategorySchema["fields"]) {
  const next: Record<string, unknown> = {}
  const carried = new Set<string>()
  for (const f of fields) {
    if (f.type === "computed") continue
    if (f.is_unique) {
      next[f.key] = null
      continue
    }
    const v = values[f.key]
    if (v === undefined || v === null || v === "") continue
    next[f.key] = v
    carried.add(f.key)
  }
  return { values: next, carried }
}

/**
 * Records one device.
 *
 * A new device is in stock. It was reaching the ledger already checked out
 * because the status was inferred from whether a location had been picked, and
 * the picker started empty -- so the common case produced the wrong answer and
 * never said so. Status is now chosen, and starts where a new device actually
 * is.
 */
function NewAssetForm({ onOpenChange, initialCategoryID, clone }: Omit<Props, "open" | "cloneSourceID"> & { clone?: CloneSeed }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const statuses = useStatuses()
  const { user } = useAuth()

  const [categoryId, setCategoryId] = useState(clone?.asset.category_id ?? initialCategoryID ?? "")
  const [edited, setEdited] = useState(new Set<string>())
  const defaulted = useRef({ holder: false, owner: false })
  const saving = useRef(false)
  const [status, setStatus] = useState<AssetStatus>("in_stock")
  // "kind:id", so one dropdown can offer accounts and entities together.
  const [holder, setHolder] = useState("")
  const [ownerId, setOwnerId] = useState("")
  const [modelId, setModelId] = useState<string | null>(clone?.asset.model_id ?? null)
  const [values, setValues] = useState<Record<string, unknown>>(() => clone
    ? cloneValues(clone.asset.attrs, fieldsForModel(clone.schema.fields, clone.asset.model_id)) : {})
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [note, setNote] = useState(clone?.asset.note ?? "")
  const [banner, setBanner] = useState<string | null>(null)
  // The name a new holder starts with, while its dialog is open over this
  // one; null when it is not (034 decision 268).
  const [newHolderName, setNewHolderName] = useState<string | null>(null)
  const { deniedReason } = usePermissions()
  // Continuous entry (034 decisions 272-277). `session` is what this opening
  // has saved so far; `carried` the fields still holding the last device's
  // value; `typed` whether the person has entered anything since the last
  // save -- carried values do not count.
  const [session, setSession] = useState<{ id: string; display_name: string }[]>([])
  const [carried, setCarried] = useState<ReadonlySet<string>>(new Set())
  const [typed, setTyped] = useState(false)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const touch = () => setTyped(true)

  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.get<Category[]>("/categories"),
  })
  const holders = useQuery({
    queryKey: ["holders"],
    queryFn: () => api.get<HolderEntity[]>("/holders"),
  })
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => api.get<User[]>("/users"),
  })
  // The model is part of the question. A model's fields used to ride in on
  // the category's schema, which is what made attaching a model to a category
  // change that category; 026 severed it, so what a device can record is asked
  // of the device -- and the form has to say which device it is describing.
  const schema = useQuery({
    queryKey: ["schema", categoryId, modelId],
    queryFn: () =>
      api.get<CategorySchema>(
        `/categories/${categoryId}/schema${modelId ? `?model_id=${modelId}` : ""}`,
      ),
    enabled: categoryId !== "",
    initialData: clone && clone.asset.category_id === categoryId && clone.asset.model_id === modelId
      ? clone.schema : undefined,
  })

  // Every holder is on offer. A status no longer constrains the kind, so a
  // new device can start out in a company's or a department's custody just as
  // legitimately as on a warehouse shelf -- or in somebody's hands.
  const entities = holders.data ?? []
  const accounts = (users.data ?? []).filter((u) => u.status === "active")

  // Handing a device to a person answers "who is responsible" by itself.
  // Handing it to a company, a department or a warehouse does not, so those
  // cases ask -- the same split the transfer dialog makes.
  const heldByAccount = holder.startsWith(USER_PREFIX)
  const effectiveOwner = heldByAccount ? holder.slice(USER_PREFIX.length) : ownerId

  // Defaults arrive independently, once each. Neither a refetch nor a late
  // account/holder response is allowed to reset an input already touched.
  useEffect(() => {
    if (!defaulted.current.owner && user) {
      defaulted.current.owner = true
      setOwnerId(user.id)
    }
    if (!defaulted.current.holder && holders.data) {
      const stock = holders.data.find((h) => h.is_default_stock) ?? holders.data[0]
      if (stock || user) {
        defaulted.current.holder = true
        setHolder(stock ? ENTITY_PREFIX + stock.id : USER_PREFIX + user!.id)
      }
    }
  }, [holders.data, user])

  const fields = fieldsForModel(schema.data?.fields ?? [], modelId)
  const visibleValues = clone ? cloneValues(values, fields, edited) : values
  // Persist sanitation so a copied value cannot reappear when uniqueness is
  // switched off again. Manually entered values remain the operator's choice.
  useEffect(() => {
    if (!clone || !schema.data) return
    setValues((current) => {
      const next = cloneValues(current, fieldsForModel(schema.data.fields, modelId), edited)
      return JSON.stringify(current) === JSON.stringify(next) ? current : next
    })
  }, [clone, schema.data, modelId, edited])

  // The variable is whether to stay for another one; the request is the same
  // either way, so only onSuccess reads it.
  const create = useMutation<Asset, Error, boolean>({
    mutationFn: () =>
      api.post<Asset>("/assets", {
        category_id: categoryId,
        model_id: modelId,
        owner_id: effectiveOwner,
        status,
        holder_type: heldByAccount ? "user" : "entity",
        holder_id: holder.slice(holder.indexOf(":") + 1),
        attrs: effectiveValues(visibleValues, fields),
        note,
      }),
    onSuccess: (a, next) => {
      invalidateAssets(queryClient)
      if (!next) {
        toast.success(t.assets.saved)
        onOpenChange(false)
        navigate(`/assets/${a.id}`)
        return
      }
      // Stay, for the next device: the context and the non-unique values
      // carry over, the unique ones and the note start empty, and the cursor
      // goes where the next device differs.
      notify.success(t.assets.savedOne(a.display_name))
      setSession((s) => [...s, { id: a.id, display_name: a.display_name }])
      const kept = carryOver(visibleValues, fields)
      setValues(kept.values)
      setCarried(kept.carried)
      setEdited(new Set())
      setNote("")
      setFieldErrors({})
      setBanner(null)
      setTyped(false)
      setFocusKey(
        fields.find((f) => f.is_unique && f.type !== "computed")?.key ??
          fields.find((f) => f.type !== "computed")?.key ??
          null,
      )
    },
    onError: (err) => {
      const message = err instanceof ApiError ? err.message : t.common.error
      setFieldErrors(err instanceof ApiError ? err.fields ?? {} : {})
      setBanner(message)
      toast.error(message)
    },
    onSettled: () => { saving.current = false },
  })

  // After a save that stays: once the form is enabled again, put the cursor
  // on the first field that was cleared and bring it into view.
  useEffect(() => {
    if (!focusKey || create.isPending) return
    const el = document.getElementById(`field-${focusKey}`)
    el?.focus()
    el?.scrollIntoView?.({ block: "center" })
    setFocusKey(null)
  }, [focusKey, create.isPending])

  const canSave =
    categoryId !== "" && holder !== "" && effectiveOwner !== "" && !create.isPending &&
    !!schema.data && !schema.isFetching && !schema.isError
  const submit = (next: boolean) => {
    if (saving.current || !canSave) return
    saving.current = true
    setFieldErrors({})
    setBanner(null)
    create.mutate(next)
  }

  // Closing mid-session loses only the device being typed, so it asks only
  // when something has been typed for it (034 decision 277).
  const requestClose = () => {
    if (session.length > 0 && typed) setConfirmClose(true)
    else onOpenChange(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (saving.current) return
        if (next) onOpenChange(true)
        else requestClose()
      }}
    >
      <DialogContent
        showCloseButton={!create.isPending}
        className="max-h-[85vh] gap-4 overflow-y-auto sm:max-w-[560px]"
        // Ctrl+Enter, or Cmd+Enter on a Mac, saves and stays (decision 275).
        // A bare Enter does nothing here: in a note it is a new line.
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            submit(true)
          }
        }}
      >
        <DialogHeader>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <DialogTitle>{clone ? t.assets.cloneTitle : t.assets.newAsset}</DialogTitle>
            {/* What this opening has added, each a link into a new tab: the
                device being typed here is not to be lost by looking. */}
            {session.length > 0 && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="link" size="sm" className="h-auto p-0 text-[13px]">
                    {t.assets.sessionCount(session.length)}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 p-2">
                  <p className="text-neutral-500 px-2 pb-1 text-xs">{t.assets.sessionList}</p>
                  <ul className="grid max-h-60 overflow-y-auto">
                    {session.map((a) => (
                      <li key={a.id}>
                        <a
                          href={`/assets/${a.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:bg-accent block rounded-sm px-2 py-1 font-mono text-[13px]"
                        >
                          {a.display_name}
                        </a>
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
            )}
          </div>
        </DialogHeader>

        <FieldSet disabled={create.isPending}>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="new-category">{t.assets.category}</FieldLabel>
            {/* Searchable: categories grow without bound. */}
            <SearchSelect
              id="new-category"
              value={categoryId}
              onChange={(v) => {
                touch()
                setCategoryId(v)
                // The model is cleared, but not because it belongs to the
                // category -- 026 severed that. A model chosen for one kind of
                // device is simply unlikely to be right for another.
                setModelId(null)
              }}
              placeholder={t.common.select}
              options={(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            />
          </Field>

          <Field>
            <FieldLabel htmlFor="new-status">{t.assets.statusLabel}</FieldLabel>
            <Select value={status} onValueChange={(v) => { touch(); setStatus(v as AssetStatus) }}>
              <SelectTrigger id="new-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {statuses.statuses.map((s) => (
                    <SelectItem key={s.key} value={s.key}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>

          <Field>
            <FieldLabel htmlFor="new-holder">{t.assets.holder}</FieldLabel>
            {/* Searchable: holders and accounts both grow without bound. */}
            <SearchSelect
              id="new-holder"
              value={holder}
              onChange={(value) => { touch(); defaulted.current.holder = true; setHolder(value) }}
              placeholder={t.common.select}
              // A holder that does not exist yet is made from here, without
              // leaving the half-filled form (034 decisions 267-270). Not an
              // account: those take two permissions and a password.
              create={{
                label: (q) =>
                  q && !entities.some((h) => h.name === q)
                    ? t.assets.newHolderNamed(q)
                    : t.assets.newHolder,
                onCreate: (q) => setNewHolderName(entities.some((h) => h.name === q) ? "" : q),
                deniedReason: deniedReason("holder.create"),
              }}
              options={[
                // The suffix marks the default stock point, which is the one
                // row a person is looking for when they have not been told
                // where to put the device.
                ...entities.map((h) => ({
                  value: ENTITY_PREFIX + h.id,
                  label: h.name + (h.is_default_stock ? t.common.defaultStockSuffix : ""),
                })),
                ...accounts.map((u) => ({ value: USER_PREFIX + u.id, label: u.name })),
              ]}
            />
          </Field>

          {/* Not asked when a person is holding it: they are the answer. */}
          {!heldByAccount && (
            <Field>
              <FieldLabel htmlFor="new-owner">{t.assets.owner}</FieldLabel>
              <SearchSelect
                id="new-owner"
                value={ownerId}
                onChange={(value) => { touch(); defaulted.current.owner = true; setOwnerId(value) }}
                placeholder={t.common.select}
                options={accounts.map((u) => ({ value: u.id, label: u.name }))}
              />
            </Field>
          )}

          {/* A built-in like the four above it, and a sentence rather than a
              field: it belongs to the device, not to its category's schema. */}
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="new-note">{t.assets.note}</FieldLabel>
            <Textarea
              id="new-note"
              rows={2}
              value={note}
              placeholder={t.assets.notePlaceholder}
              onChange={(e) => { touch(); setNote(e.target.value) }}
            />
          </Field>
        </FieldGroup>

        {categoryId && (
          <StateBoundary isLoading={schema.isLoading} error={schema.error as Error | null} onRetry={() => schema.refetch()}>
            <div className="grid gap-4">
              <p className="text-neutral-500 text-xs">{t.assets.generatedSN}</p>
              <ModelPicker
                value={modelId}
                values={visibleValues}
                onChange={(id, patch) => {
                  touch()
                  setModelId(id)
                  // The patch was computed against the previous schema. In a
                  // clone, leave defaults to the server; the target schema will
                  // explicitly null every unique field before submission.
                  if (!clone) setValues((cur) => ({ ...cur, ...patch }))
                }}
              />
              {schema.data && (
                <DynamicForm
                  fields={fields}
                  values={visibleValues}
                  errors={fieldErrors}
                  carried={carried}
                  onChange={(k, v) => {
                    touch()
                    // Changed, so no longer the last device's value.
                    setCarried((current) => {
                      if (!current.has(k)) return current
                      const next = new Set(current)
                      next.delete(k)
                      return next
                    })
                    setEdited((current) => new Set(current).add(k))
                    setValues((cur) => ({ ...cur, [k]: v }))
                  }}
                />
              )}
            </div>
          </StateBoundary>
        )}

        </FieldSet>

        {banner && (
          <Alert variant="destructive">
            <WarningCircle />
            <AlertDescription>{banner}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" disabled={create.isPending}>{t.common.cancel}</Button>
          </DialogClose>
          {/* Beside save, chosen each time (decision 272): save still closes
              and opens the device, as it always has. */}
          <Button
            variant="secondary"
            onClick={() => submit(true)}
            disabled={!canSave}
            title={t.assets.saveAndNextShortcut}
            aria-keyshortcuts="Control+Enter Meta+Enter"
          >
            {create.isPending && create.variables === true && <Spinner aria-hidden />}
            {t.assets.saveAndNext}
          </Button>
          <Button onClick={() => submit(false)} disabled={!canSave}>
            {create.isPending && create.variables === false && <Spinner aria-hidden />}
            {create.isPending && create.variables === false ? t.assets.saving : t.assets.save}
          </Button>
        </DialogFooter>
      </DialogContent>

      {/* Over this dialog, not instead of it: everything typed above stays.
          Selected once made, and in the cache before the refetch lands, so
          the picker names it at once rather than reading "select" for a
          moment. */}
      {confirmClose && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setConfirmClose(false)}
          title={t.assets.discardTitle}
          description={t.assets.discardHint(session.length)}
          confirmLabel={t.assets.discardConfirm}
          tone="danger"
          onConfirm={() => {
            setConfirmClose(false)
            onOpenChange(false)
          }}
        />
      )}

      {newHolderName !== null && (
        <HolderCreateDialog
          holders={entities}
          initialName={newHolderName}
          onClose={() => setNewHolderName(null)}
          onCreated={(h) => {
            queryClient.setQueryData<HolderEntity[]>(["holders"], (old) => [...(old ?? []), h])
            defaulted.current.holder = true
            touch()
            setHolder(ENTITY_PREFIX + h.id)
          }}
        />
      )}
    </Dialog>
  )
}
