import { useEffect, useRef, useState } from "react"
import { Check, Copy } from "@phosphor-icons/react"
import { Link } from "react-router"

import { api, ApiError, blockerKey, type Blocker, type Referrer } from "@/lib/api"
import type { FieldDefinitionRow } from "@/lib/metaTypes"
import { t, tConfig, tConfirm, tMeta } from "@/i18n"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { copyText } from "@/lib/clipboard"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

/** POST /fields/:id/delete-preview (032 decision 241). */
interface DeletePreview {
  field_id: string
  archived: number
  samples: { asset_id: string; name: string; value: unknown }[]
  requires_confirmation: boolean
  confirmation_token?: string
}

/** Whatever the server said is standing in the way; nothing to confirm then. */
interface Refusal {
  message: string
  referrers: Referrer[]
  blockers: Blocker[]
  total: number
}

const refusalOf = (e: ApiError): Refusal => ({
  message: e.message,
  referrers: e.referrers ?? [],
  blockers: e.blockers ?? [],
  total: e.total ?? 0,
})

const shown = (v: unknown) =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v)

/**
 * Deleting a field, by way of the preview (033 decision 252).
 *
 * The preview comes first, before anything is typed, because it is what says
 * whether there is anything to confirm at all. Three answers:
 *
 * - refused: configuration reads the field, the field still reaches devices,
 *   or values under its key may be another field's. The server's sentence says
 *   which and what to do; the list says where. No confirm button -- there is
 *   nothing here the user could agree to that would make it go through.
 * - nothing archived: the old confirmation, key typed in.
 * - archived values: the same, plus how many devices lose a value and a few of
 *   them by name. The token signed for exactly that set rides on the delete.
 *
 * A token the server no longer honours (a device changed in between) is not an
 * error to show and abandon: the dialog previews again and says the picture
 * moved, and the typed key stays.
 */
export function FieldDeleteDialog({
  field,
  onDeleted,
  onCancel,
}: {
  field: FieldDefinitionRow
  onDeleted: (purged: number) => void
  onCancel: () => void
}) {
  const text = tConfig.field
  // Bumped to ask the server again: retry after a failed load, or a stale token.
  const [round, setRound] = useState(0)
  const [preview, setPreview] = useState<DeletePreview>()
  const [refusal, setRefusal] = useState<Refusal>()
  const [error, setError] = useState<string>()
  const [stale, setStale] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [typed, setTyped] = useState("")
  const [copied, setCopied] = useState<boolean | null>(null)
  const phraseRef = useRef<HTMLElement>(null)

  useEffect(() => {
    let obsolete = false
    setLoading(true)
    api
      .post<DeletePreview>(`/fields/${field.id}/delete-preview`, {})
      .then((data) => {
        if (obsolete) return
        setPreview(data)
        setRefusal(undefined)
        setError(undefined)
      })
      .catch((e: unknown) => {
        if (obsolete) return
        setPreview(undefined)
        if (e instanceof ApiError && e.code === "reference_blocked") setRefusal(refusalOf(e))
        else setError(e instanceof ApiError ? e.message : t.common.error)
      })
      .finally(() => !obsolete && setLoading(false))
    return () => {
      obsolete = true
    }
  }, [field.id, round])

  const armed = !!preview && !loading && !pending && typed === field.key

  const confirm = async () => {
    if (!armed || !preview) return
    setPending(true)
    setError(undefined)
    try {
      const token = preview.confirmation_token
      if (token) await api.del(`/fields/${field.id}`, { confirmation_token: token })
      else await api.del(`/fields/${field.id}`)
      onDeleted(preview.archived)
    } catch (e) {
      if (e instanceof ApiError && (e.code === "impact_stale" || e.code === "confirmation_required")) {
        setStale(true)
        setRound((r) => r + 1)
      } else if (e instanceof ApiError && e.code === "reference_blocked") {
        // Something was bound or written in between and the field is no
        // longer deletable at all; show that the way the preview would have.
        setPreview(undefined)
        setRefusal(refusalOf(e))
      } else {
        setError(e instanceof ApiError ? e.message : t.common.error)
      }
    } finally {
      setPending(false)
    }
  }

  const devices = (list: { asset_id?: string; name: string; key: string; extra?: string }[], total: number) => (
    <div className="grid gap-1 text-xs">
      <p>{text.deleteDevices}</p>
      <ul className="grid gap-0.5 font-mono">
        {list.map((d) => (
          <li key={d.key}>
            {d.asset_id ? (
              <Link to={`/assets/${d.asset_id}`} className="underline-offset-2 hover:underline">
                {d.name}
              </Link>
            ) : (
              d.name
            )}
            {d.extra !== undefined && <span className="text-muted-foreground">：{d.extra}</span>}
          </li>
        ))}
      </ul>
      {total > list.length && <p className="text-muted-foreground">{text.deleteMore(total)}</p>}
    </div>
  )

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent
        tone="danger"
        className="max-h-[85vh] grid-cols-[minmax(0,1fr)] overflow-y-auto"
        onEscapeKeyDown={(e) => pending && e.preventDefault()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{text.deleteTitle}</AlertDialogTitle>
          <AlertDialogDescription>{text.deleteHint(field.label)}</AlertDialogDescription>
        </AlertDialogHeader>

        {loading && (
          <div role="status" aria-label={text.deleteChecking}>
            <Skeleton className="h-8 w-full" />
          </div>
        )}

        {stale && !loading && preview && (
          <Alert>
            <AlertDescription>{text.deleteStale}</AlertDescription>
          </Alert>
        )}

        {refusal && !loading && (
          <Alert variant="destructive">
            <AlertDescription className="grid gap-2">
              <p>{refusal.message}</p>
              {refusal.referrers.length > 0 && (
                <ul className="grid gap-0.5 text-xs">
                  {refusal.referrers.map((r) => (
                    <li key={`${r.kind}:${r.id}`}>{r.label}</li>
                  ))}
                </ul>
              )}
              {refusal.blockers.length > 0 &&
                devices(
                  refusal.blockers.map((b) => ({ asset_id: b.asset_id, name: b.name, key: blockerKey(b) })),
                  refusal.total,
                )}
            </AlertDescription>
          </Alert>
        )}

        {error && !loading && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {preview && !loading && preview.archived > 0 && (
          <Alert>
            <AlertDescription className="grid gap-2">
              <p>{text.deletePurge(preview.archived)}</p>
              {devices(
                preview.samples.map((s) => ({ asset_id: s.asset_id, name: s.name, key: s.asset_id, extra: shown(s.value) })),
                preview.archived,
              )}
            </AlertDescription>
          </Alert>
        )}

        {preview && !loading && (
          <Field className="gap-2">
            {/* The key can be copied in one press, as in every other confirm
                (docs/rules/web-tables.md): a key copied off the page by hand
                is a typo waiting to happen. */}
            <div className="flex items-center gap-2">
              <FieldLabel htmlFor="field-delete-phrase" className="block min-w-0 flex-1 leading-snug">
                {tConfirm.typeBefore}{" "}
                <code ref={phraseRef} className="text-foreground font-mono select-all">
                  {field.key}
                </code>{" "}
                {tConfirm.typeAfter}
              </FieldLabel>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-neutral-400 h-auto px-1.5 py-px text-[11px]"
                aria-label={tConfirm.copyPhrase}
                onClick={async () => setCopied(await copyText(field.key, phraseRef.current))}
              >
                {copied === true ? <Check /> : <Copy />}
                {copied === true ? tConfirm.copied : tConfirm.copy}
              </Button>
            </div>
            {copied === false && <FieldDescription>{tConfirm.copyFailed}</FieldDescription>}
            <Input
              id="field-delete-phrase"
              className="font-mono text-[13px]"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              disabled={pending}
            />
          </Field>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{tConfirm.cancel}</AlertDialogCancel>
          {error && !preview && !loading && (
            <Button variant="outline" onClick={() => setRound((r) => r + 1)}>
              {tMeta.categories.inheritance.retry}
            </Button>
          )}
          {preview && (
            <Button variant="destructive" disabled={!armed} onClick={confirm}>
              {pending && <Spinner aria-hidden />}
              {text.delete}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
