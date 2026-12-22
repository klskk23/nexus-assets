import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { Statuses } from "@/routes/Statuses"
import { Audit } from "@/routes/Audit"
import { listed } from "@/test/listing"
import { renderWithProviders } from "@/test/renderWithProviders"
import { statusList } from "./fixtures/statuses"

/**
 * W-5: the metadata tables and the audit log could be used only with a mouse.
 * A row was not a tab stop, so a keyboard never reached the click that edits
 * it or the menu that deletes it -- against the constitution's "keyboard
 * reachable". 033 decision 260.
 *
 * The context menu needs no code of its own once the row can hold focus: the
 * Menu key and Shift+F10 fire `contextmenu` at the focused element, which is
 * the event Radix listens for. Simulated here as that event on the row.
 */
const get = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return {
    ...actual,
    api: { get: (p: string) => get(p), post: vi.fn(), patch: vi.fn(), del: vi.fn() },
  }
})

beforeEach(() => {
  get.mockReset()
})

describe("metadata tables (CrudPage)", () => {
  beforeEach(() => {
    get.mockImplementation((p: string) =>
      Promise.resolve(p === "/status-usage" ? {} : listed(statusList, p)),
    )
  })

  it("puts every row in the tab order and opens it with Enter", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Statuses />)
    const row = (await screen.findByText("维修中")).closest("tr")!
    expect(row).toHaveAttribute("tabindex", "0")

    row.focus()
    expect(row).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
  })

  it("opens the row's menu from the focused row", async () => {
    renderWithProviders(<Statuses />)
    const row = (await screen.findByText("维修中")).closest("tr")!
    row.focus()
    fireEvent.contextMenu(document.activeElement!)
    expect(await screen.findByRole("menu")).toBeInTheDocument()
  })
})

describe("audit log", () => {
  const entry = {
    id: 2,
    actor_id: "u-admin",
    actor_name: "管理员",
    action: "update",
    target_type: "field",
    target_id: "sn",
    before: { label: "旧" },
    after: { label: "新" },
    created_at: "2026-08-28T09:00:00Z",
  }
  beforeEach(() => {
    get.mockImplementation((p: string) =>
      Promise.resolve(
        p.startsWith("/users")
          ? [{ id: "u-admin", email: "a@x.com", name: "管理员", auth_type: "local", status: "active" }]
          : { items: [entry], total: 1, offset: 0, limit: 50 },
      ),
    )
  })

  it("opens the before and after with Enter on a focused row", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Audit />)
    const row = await screen.findByRole("row", { name: /管理员/ })
    expect(row).toHaveAttribute("tabindex", "0")
    row.focus()
    await user.keyboard("{Enter}")
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(/新/)).toBeInTheDocument()
  })
})
