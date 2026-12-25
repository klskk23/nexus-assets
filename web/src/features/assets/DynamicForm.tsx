import { t } from "@/i18n"
import { useState } from "react"
import { Input } from "@/components/ui/input"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import type { BoundField } from "@/lib/types"
import type { FieldErrors } from "@/lib/api"

interface Props {
  fields: BoundField[]
  values: Record<string, unknown>
  errors?: FieldErrors
  onChange: (key: string, value: unknown) => void
  /**
   * Fields whose value was carried over from the device recorded just before
   * (034 decision 274). Marked, so a value that does not fit this one is
   * noticed; the caller drops a key once its field is changed.
   */
  carried?: ReadonlySet<string>
}

/**
 * Renders the entry form from the category schema.
 *
 * Nothing here knows which fields exist: the shape comes entirely from
 * /categories/:id/schema, which is what lets an administrator add an
 * information item without a frontend change.
 */
export function DynamicForm({ fields, values, errors, onChange, carried }: Props) {
  return (
    <div className="grid gap-5">
      {fields.map((f) => (
        <FieldRow
          key={f.key}
          field={f}
          value={values[f.key]}
          error={errors?.[f.key]}
          onChange={onChange}
          carried={carried?.has(f.key) ?? false}
        />
      ))}
    </div>
  )
}

function FieldRow({
  field,
  value,
  error,
  onChange,
  carried,
}: {
  field: BoundField
  value: unknown
  error?: string
  onChange: (key: string, value: unknown) => void
  carried: boolean
}) {
  const id = `field-${field.key}`
  // A computed field keeps its explanation as a description for screen
  // readers even though sighted readers now get it inside the empty box.
  const hintID = field.type === "computed" ? `${id}-hint` : undefined
  const describedBy = [error ? `${id}-error` : null, hintID].filter(Boolean).join(" ") || undefined

  return (
    // data-invalid marks the whole field; the control carries aria-invalid, so
    // the styling and the accessibility signal cannot drift apart.
    <Field data-invalid={error ? true : undefined}>
      <div className="flex items-center gap-2">
        <FieldLabel htmlFor={id}>
          {field.label}
          {field.required && <span className="ml-1 text-destructive">*</span>}
        </FieldLabel>
        {field.inherited_from && <Badge variant="secondary">{t.common.inherited}</Badge>}
        {field.is_unique && <Badge variant="outline">{t.common.unique}</Badge>}
        {carried && (
          <Badge variant="secondary" className="text-neutral-400 font-normal">
            {t.assets.carried}
          </Badge>
        )}
      </div>

      <FieldControl id={id} field={field} value={value} invalid={!!error} describedBy={describedBy} onChange={onChange} />

      {hintID && (
        <FieldDescription id={hintID} className="sr-only">
          {t.common.computedHint}
        </FieldDescription>
      )}
      {error && (
        <FieldError id={`${id}-error`} role="alert">
          {error}
        </FieldError>
      )}
    </Field>
  )
}

function FieldControl({
  id,
  field,
  value,
  describedBy,
  invalid,
  onChange,
}: {
  id: string
  field: BoundField
  value: unknown
  describedBy?: string
  invalid: boolean
  onChange: (key: string, value: unknown) => void
}) {
  const str = value === undefined || value === null ? "" : String(value)

  switch (field.type) {
    case "computed":
      // The box is empty and cannot be typed in, so the box is where the
      // reason belongs -- a line under it was one more row to scroll past
      // for something the empty box could say itself.
      return (
        <Input
          id={id}
          value={str}
          placeholder={t.common.computedHint}
          readOnly
          disabled
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        />
      )

    case "boolean":
      return (
        <Checkbox
          id={id}
          checked={str === "true"}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onCheckedChange={(v) => onChange(field.key, v === true ? "true" : "false")}
        />
      )

    case "number":
      return (
        <Input
          id={id}
          type="number"
          value={str}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(field.key, e.target.value)}
        />
      )

    case "date":
      return (
        <Input
          id={id}
          type="date"
          value={str}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(field.key, e.target.value)}
        />
      )

    default:
      return (
        <Input
          id={id}
          value={str}
          placeholder={field.options.regex_hint}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(field.key, e.target.value)}
        />
      )
  }
}

/** Small controlled-state helper so pages do not each reimplement it. */
export function useAttrState(initial: Record<string, unknown> = {}) {
  const [values, setValues] = useState<Record<string, unknown>>(initial)
  const set = (key: string, value: unknown) => setValues((v) => ({ ...v, [key]: value }))
  return { values, set, setValues }
}
