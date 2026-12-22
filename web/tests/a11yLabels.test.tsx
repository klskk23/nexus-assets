import { describe, expect, it, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { render, screen } from "@testing-library/react"

import { Pager } from "@/features/common/Pager"
import { Spinner } from "@/components/ui/spinner"
import { Button } from "@/components/ui/button"

/**
 * W-12: shadcn's English accessibility labels. The pager's landmark was
 * read out as "pagination" and every spinner as "Loading" -- and a spinner
 * inside a button lent that word to the button, so a screen reader heard
 * "Loading 导出" for the export button while it worked.
 */
describe("labels the platform reads out (W-12)", () => {
  it("names the pager in the interface's language", () => {
    render(<Pager page={0} pageSize={20} total={100} onPage={vi.fn()} onPageSize={vi.fn()} />)
    expect(screen.getByRole("navigation", { name: "分页" })).toBeInTheDocument()
  })

  it("names a spinner in the interface's language", () => {
    render(<Spinner />)
    expect(screen.getByRole("status")).toHaveAccessibleName("加载中…")
  })

  it("keeps a hidden spinner out of its button's name", () => {
    render(
      <Button>
        <Spinner aria-hidden />
        导出
      </Button>,
    )
    expect(screen.getByRole("button")).toHaveAccessibleName("导出")
  })

  // A spinner beside a button's own words says nothing the words do not, and
  // would put itself into the button's name: each one is either hidden or
  // labelled with what it is waiting for.
  it("has no spinner in the source that is neither hidden nor labelled", () => {
    const root = join(import.meta.dirname, "..", "src")
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
      )
    const bare: string[] = []
    for (const file of walk(root)) {
      if (file.endsWith("components/ui/spinner.tsx")) continue
      for (const m of readFileSync(file, "utf8").matchAll(/<Spinner\b[^>]*\/>/g)) {
        if (!/aria-hidden|aria-label/.test(m[0])) bare.push(`${file.slice(root.length + 1)}: ${m[0]}`)
      }
    }
    expect(bare).toEqual([])
  })
})
