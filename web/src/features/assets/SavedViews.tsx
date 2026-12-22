import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BookmarkSimple, WarningCircle } from "@phosphor-icons/react"

import { api, ApiError } from "@/lib/api"
import { errorText, notify } from "@/lib/notify"
import { t } from "@/i18n"
import { useAuth } from "@/features/auth/useAuth"
import { canonicalFilters } from "@/features/common/useAddress"
import { ConfirmDialog } from "@/features/common/ConfirmDialog"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export interface SavedView {
  id: string
  name: string
  query: string
  created_at: string
  updated_at: string
}

export const VIEWS_KEY = ["me", "views"]

/**
 * Saved views on the asset list (033 decision 258): a name for a set of
 * filters, kept on the account so it is there on the next machine too.
 *
 * Two are built in -- "mine" and "in repair" -- because they are the two
 * questions asked often enough to deserve no setup. The rest are the
 * person's own. A view is the list's own query string, so applying one is
 * putting it back in the address and nothing else; the menu knows which one
 * is on screen by comparing the address with each, spelled canonically.
 *
 * Rename and delete act on the view that is on screen. Offering them for
 * every view in the menu would make each row a menu of its own, and the
 * view someone wants to change is nearly always the one they are looking at.
 */
export function SavedViews({
  current,
  onApply,
}: {
  /** The list's address as it stands. */
  current: URLSearchParams
  onApply: (query: string) => void
}) {
  const { user } = useAuth()
  const views = useQuery({
    queryKey: VIEWS_KEY,
    queryFn: () => api.get<SavedView[]>("/me/views"),
  })
  const mine = Array.isArray(views.data) ? views.data : []

  const builtins = [
    ...(user ? [{ id: "mine", name: t.assets.views.mine, query: `owner_id=${user.id}` }] : []),
    { id: "in-repair", name: t.assets.views.inRepair, query: "status=in_repair" },
  ]

  const here = canonicalFilters(current)
  const isHere = (query: string) => here !== "" && canonicalFilters(query) === here
  const active = mine.find((v) => isHere(v.query))
  const activeName = active?.name ?? builtins.find((b) => isHere(b.query))?.name

  const [editing, setEditing] = useState<"save" | "rename" | null>(null)
  const [removing, setRemoving] = useState<SavedView | null>(null)

  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: (v: SavedView) => api.del<void>(`/me/views/${v.id}`),
    onSuccess: (_, v) => {
      queryClient.invalidateQueries({ queryKey: VIEWS_KEY })
      notify.success(t.assets.views.didRemove(v.name))
    },
    onError: notify.error,
  })

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            <BookmarkSimple />
            {activeName ? t.assets.views.current(activeName) : t.assets.views.menu}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel>{t.assets.views.builtin}</DropdownMenuLabel>
          <DropdownMenuGroup>
            {builtins.map((b) => (
              <DropdownMenuCheckboxItem
                key={b.id}
                checked={isHere(b.query)}
                onSelect={() => onApply(b.query)}
              >
                {b.name}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t.assets.views.saved}</DropdownMenuLabel>
          <DropdownMenuGroup>
            {mine.length === 0 ? (
              <DropdownMenuItem disabled>{t.assets.views.none}</DropdownMenuItem>
            ) : (
              mine.map((v) => (
                <DropdownMenuCheckboxItem
                  key={v.id}
                  checked={active?.id === v.id}
                  onSelect={() => onApply(v.query)}
                >
                  {v.name}
                </DropdownMenuCheckboxItem>
              ))
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {/* Disabled rather than hidden, with the reason on it. */}
            <DropdownMenuItem
              disabled={here === ""}
              title={here === "" ? t.assets.views.needFilters : undefined}
              onSelect={() => setEditing("save")}
            >
              {t.assets.views.save}
            </DropdownMenuItem>
            {active && (
              <>
                <DropdownMenuItem onSelect={() => setEditing("rename")}>
                  {t.assets.views.rename(active.name)}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(active)}>
                  {t.assets.views.remove(active.name)}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {editing && (
        <ViewNameDialog
          mode={editing}
          view={editing === "rename" ? active : undefined}
          query={here}
          onClose={() => setEditing(null)}
        />
      )}

      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t.assets.views.removeTitle}
          description={t.assets.views.removeHint(removing.name)}
          confirmLabel={t.assets.delete}
          tone="danger"
          onConfirm={() => {
            remove.mutate(removing)
            setRemoving(null)
          }}
        />
      )}
    </>
  )
}

/**
 * Names a new view, or renames the one on screen. A refusal about the name --
 * taken, too long -- stays under the box; anything else is said above the
 * buttons, inside the dialog, where the person is looking.
 */
function ViewNameDialog({
  mode,
  view,
  query,
  onClose,
}: {
  mode: "save" | "rename"
  view?: SavedView
  query: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(view?.name ?? "")
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const submit = useMutation({
    mutationFn: () =>
      mode === "save"
        ? api.post<SavedView>("/me/views", { name, query })
        : api.patch<SavedView>(`/me/views/${view!.id}`, { name }),
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: VIEWS_KEY })
      notify.success(
        mode === "save" ? t.assets.views.didSave(saved.name) : t.assets.views.didRename(saved.name),
      )
      onClose()
    },
    onError: (e) => {
      const field = e instanceof ApiError ? e.fields?.name : undefined
      setNameError(field ?? null)
      setError(field ? null : errorText(e))
    },
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {mode === "save" ? t.assets.views.saveTitle : t.assets.views.renameTitle}
          </DialogTitle>
          {mode === "save" && <DialogDescription>{t.assets.views.saveHint}</DialogDescription>}
        </DialogHeader>
        <form
          id="view-name-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit.mutate()
          }}
        >
          <Field data-invalid={nameError ? true : undefined}>
            <FieldLabel htmlFor="view-name">{t.assets.views.name}</FieldLabel>
            <Input
              id="view-name"
              autoFocus
              value={name}
              maxLength={40}
              aria-invalid={nameError ? true : undefined}
              onChange={(e) => {
                setName(e.target.value)
                setNameError(null)
              }}
            />
            {nameError && <FieldError>{nameError}</FieldError>}
          </Field>
        </form>
        {error && (
          <Alert variant="destructive">
            <WarningCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">{t.common.cancel}</Button>
          </DialogClose>
          <Button
            type="submit"
            form="view-name-form"
            disabled={name.trim() === "" || submit.isPending}
          >
            {mode === "save" ? t.assets.views.saveTitle : t.assets.views.renameTitle}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
