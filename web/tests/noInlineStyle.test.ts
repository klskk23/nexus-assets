import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/**
 * Constitution III: no inline `style` in application code (review C-2).
 *
 * The vendored shadcn components are exempt -- Progress positions its
 * indicator with a transform, Radix places popovers -- and that is where a
 * computed style belongs when one is unavoidable: in the one component that
 * owns it, not spread across the pages that use it.
 */
describe("inline styles", () => {
  it("appear nowhere outside components/ui", () => {
    const root = join(import.meta.dirname, "..", "src")
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
      )
    const found = walk(root)
      .filter((f) => !f.includes("components/ui/"))
      .filter((f) => /\bstyle=\{/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(root.length + 1))
    expect(found).toEqual([])
  })
})
