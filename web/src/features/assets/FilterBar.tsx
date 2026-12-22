import { useState, type ReactNode } from "react"
import { Plus, X } from "@phosphor-icons/react"

import { t } from "@/i18n"
import { SearchSelect, type SearchOption } from "@/features/common/SearchSelect"
import { Button } from "@/components/ui/button"
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/** One way the list can be narrowed, other than status and search. */
export interface FilterDimension {
  /** The control's id, and what the add menu keys it by. */
  id: string
  /** What it is: "类别". The chip's visible label and the picker's name. */
  label: string
  /** The picker's "any" row: "全部类别". Choosing it removes the filter. */
  placeholder: string
  value: string
  onChange: (value: string) => void
  options: SearchOption[]
  /** Sits right after the chip while the filter is on: "含子类别". */
  extra?: ReactNode
}

/**
 * The asset list's filters as chips (033 decision 256).
 *
 * Five pickers stood in a row whether anyone was using them or not, and the
 * one that mattered was the one nobody could find. Now only the filters in
 * force take room: each is a chip that says what it is, shows its value, can
 * be changed in place and removed with its ✕. "+ Filter" lists the rest; the
 * one picked appears as a chip with its options already open, and closing
 * them without a choice takes it away again -- an empty chip would be a
 * filter that filters nothing.
 *
 * The chip's picker is the same SearchSelect as before, named by the visible
 * label, so "the category filter" is still one control a person or a test can
 * find by its name.
 */
export function FilterBar({
  dimensions,
  onClearAll,
}: {
  dimensions: FilterDimension[]
  onClearAll: () => void
}) {
  // The one just added and not yet given a value. Not in the address: until
  // it has a value it is not a filter, only an open menu.
  const [adding, setAdding] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const shown = dimensions.filter((d) => d.value !== "" || d.id === adding)
  const rest = dimensions.filter((d) => d.value === "" && d.id !== adding)
  const anyOn = dimensions.some((d) => d.value !== "")

  return (
    <>
      {shown.map((d) => (
        <div key={d.id} className="flex items-center gap-2">
          <ButtonGroup>
            <ButtonGroupText asChild className="text-neutral-400 h-[30px] px-2.5 text-[13px] font-normal">
              <Label htmlFor={d.id}>{d.label}</Label>
            </ButtonGroupText>
            <SearchSelect
              id={d.id}
              className="h-[30px] max-w-56"
              value={d.value}
              onChange={d.onChange}
              placeholder={d.placeholder}
              options={d.options}
              defaultOpen={d.id === adding}
              onOpenChange={(open) => {
                if (!open && d.id === adding) setAdding(null)
              }}
            />
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t.assets.removeFilter(d.label)}
              onClick={() => {
                if (d.id === adding) setAdding(null)
                d.onChange("")
              }}
            >
              <X />
            </Button>
          </ButtonGroup>
          {d.value !== "" && d.extra}
        </div>
      ))}

      {rest.length > 0 && (
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={t.assets.addFilterLabel}>
              <Plus />
              {t.assets.addFilter}
            </Button>
          </PopoverTrigger>
          {/* Focus does not go back to "+ Filter" on close: the chip that
              was just added has opened its own options, and that is where the
              next keystroke belongs. */}
          <PopoverContent
            className="w-48 p-0"
            align="start"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <Command>
              <CommandInput placeholder={t.assets.filterSearch} />
              <CommandList>
                <CommandEmpty>{t.common.noMatches}</CommandEmpty>
                <CommandGroup>
                  {rest.map((d) => (
                    <CommandItem
                      key={d.id}
                      value={d.label}
                      onSelect={() => {
                        setMenuOpen(false)
                        setAdding(d.id)
                      }}
                    >
                      {d.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}

      {anyOn && (
        <Button
          variant="ghost"
          size="sm"
          className="text-neutral-400"
          onClick={() => {
            setAdding(null)
            onClearAll()
          }}
        >
          {t.assets.clearFilters}
        </Button>
      )}
    </>
  )
}
