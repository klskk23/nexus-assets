import { beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Route, Routes, useLocation } from "react-router"

import { Assets } from "@/routes/Assets"
import { ApiError } from "@/lib/api"
import { renderWithProviders } from "@/test/renderWithProviders"
import { filterBy } from "@/test/filters"
import { statusRoute } from "./fixtures/statuses"

/**
 * The asset list's controls after 033 phase 3: status tabs with counts,
 * filters as chips, saved views, "/" and the keyboard on rows, the selection
 * bar on the table's edge, and a toast for every write.
 *
 * On a real memory router, with the address printed, because every one of
 * these is a question of what ends up in the address.
 */

const get = vi.fn()
const post = vi.fn()
const patch = vi.fn()
const del = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return {
    ...actual,
    api: {
      get: (p: string) => get(p),
      post: (p: string, b: unknown) => post(p, b),
      patch: (p: string, b: unknown) => patch(p, b),
      del: (p: string) => del(p),
    },
  }
})

const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", async () => {
  const actual = await vi.importActual<typeof import("sonner")>("sonner")
  return {
    ...actual,
    toast: Object.assign(vi.fn(), {
      ...actual.toast,
      success: (m: string) => toastSuccess(m),
      error: (m: string) => toastError(m),
    }),
  }
})

const device = (id: string, sn: string) => ({
  id,
  display_name: sn,
  category_id: "net",
  model_id: null,
  status: "in_stock",
  owner: { id: "u1", name: "管理员" },
  holder: { type: "entity", id: "loc", name: "上海仓库" },
  attrs: {},
  note: "",
  version: 1,
  created_at: "2026-08-28T00:00:00Z",
  updated_at: "2026-08-28T00:00:00Z",
})
const devices = [device("a1", "112394521950"), device("a2", "112394521951")]

let views: { id: string; name: string; query: string }[] = []

function route(path: string) {
  const st = statusRoute(path)
  if (st) return st
  if (path === "/categories") {
    return Promise.resolve([
      { id: "net", code: "NET", name: "网络设备", parent_id: null, path: "/net/", display_key: "" },
    ])
  }
  if (path === "/users") {
    return Promise.resolve([
      { id: "u1", email: "a@example.com", name: "管理员", auth_type: "local", status: "active" },
      { id: "u2", email: "z@example.com", name: "张三", auth_type: "local", status: "active" },
    ])
  }
  if (path === "/holders") return Promise.resolve([])
  if (path.startsWith("/fields")) return Promise.resolve({ items: [], total: 0, offset: 0, limit: 500 })
  if (path === "/me/views") return Promise.resolve(views)
  if (path.startsWith("/assets/status-counts?")) {
    // Narrowed by the owner, the way the server would be: a number that moves
    // with the other filters is the point of these tabs.
    const q = new URLSearchParams(path.split("?")[1])
    const n = q.get("owner_id") === "u2" ? 1 : 7
    return Promise.resolve({
      status_counts: [
        { status: "in_stock", count: n },
        { status: "in_use", count: 2 },
        { status: "in_repair", count: 3 },
        { status: "lost", count: 0 },
        { status: "retired", count: 0 },
      ],
      total: n + 5,
    })
  }
  if (path.startsWith("/assets?")) {
    return Promise.resolve({ items: devices, total: devices.length, offset: 0, limit: 50 })
  }
  return Promise.resolve([])
}

beforeEach(() => {
  views = []
  get.mockReset().mockImplementation(route)
  post.mockReset()
  patch.mockReset()
  del.mockReset()
  toastSuccess.mockReset()
  toastError.mockReset()
  localStorage.clear()
})

function Where() {
  const location = useLocation()
  return <output data-testid="where">{location.pathname + location.search}</output>
}

function DetailStub() {
  return <p>设备页</p>
}

function renderList(at = "/assets") {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/assets" element={<Assets />} />
        <Route path="/assets/:id" element={<DetailStub />} />
      </Routes>
      <Where />
    </>,
    { route: at },
  )
}

const address = () => new URLSearchParams(screen.getByTestId("where").textContent!.split("?")[1] ?? "")

function countsAsked() {
  return get.mock.calls
    .map((c) => String(c[0]))
    .filter((p) => p.startsWith("/assets/status-counts?"))
    .map((p) => new URLSearchParams(p.split("?")[1]))
}

describe("status tabs (033 decisions 256, 257)", () => {
  it("count every status under the other filters, and the tab picks the status", async () => {
    const user = userEvent.setup()
    renderList("/assets?status=in_use")

    const tabs = await screen.findByRole("tablist", { name: "按状态" })
    expect(await within(tabs).findByRole("tab", { name: "全部 12" })).toBeInTheDocument()
    expect(within(tabs).getByRole("tab", { name: "在库 7" })).toBeInTheDocument()
    expect(within(tabs).getByRole("tab", { name: "已签出 2" })).toHaveAttribute("aria-selected", "true")
    // A status nobody is in still has its tab, with its zero.
    expect(within(tabs).getByRole("tab", { name: "丢失 0" })).toBeInTheDocument()
    // The counts are asked without the status: each tab is "what if".
    expect(countsAsked().every((q) => !q.has("status"))).toBe(true)

    await user.click(within(tabs).getByRole("tab", { name: "维修中 3" }))
    await waitFor(() => expect(address().get("status")).toBe("in_repair"))
    await user.click(within(tabs).getByRole("tab", { name: "全部 12" }))
    await waitFor(() => expect(address().has("status")).toBe(false))
  })

  it("follow the other filters", async () => {
    const user = userEvent.setup()
    renderList()
    await screen.findByRole("tab", { name: "在库 7" })

    await filterBy(user, "负责人", "张三")
    expect(await screen.findByRole("tab", { name: "在库 1" })).toBeInTheDocument()
    expect(countsAsked().at(-1)?.get("owner_id")).toBe("u2")
  })
})

describe("filter chips (033 decision 256)", () => {
  it("shows only the filters in force, each removable", async () => {
    const user = userEvent.setup()
    renderList("/assets?category_id=net&owner_id=u2&status=in_stock&q=4D")

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "类别" })).toHaveTextContent("网络设备"),
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "负责人" })).toHaveTextContent("张三"),
    )
    // The three not in force are not drawn; "+ Filter" has them.
    expect(screen.queryByRole("combobox", { name: "厂商" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "添加筛选" }))
    const offered = (await screen.findAllByRole("option")).map((o) => o.textContent)
    expect(offered).toEqual(["持有方", "厂商", "型号"])
    await user.keyboard("{Escape}")

    await user.click(screen.getByRole("button", { name: "移除筛选：负责人" }))
    await waitFor(() => expect(address().has("owner_id")).toBe(false))
    expect(screen.queryByRole("combobox", { name: "负责人" })).not.toBeInTheDocument()
    expect(address().get("category_id")).toBe("net")

    // Clearing takes the chips and leaves what is not a chip: the status tab
    // and the search.
    await user.click(screen.getByRole("button", { name: "清除筛选" }))
    await waitFor(() => expect(address().has("category_id")).toBe(false))
    expect(address().get("status")).toBe("in_stock")
    expect(address().get("q")).toBe("4D")
  })

  it("opens a new chip's options at once, and takes the chip back if nothing is chosen", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(await screen.findByRole("button", { name: "添加筛选" }))
    await user.click(await screen.findByRole("option", { name: "类别" }))
    expect(await screen.findByRole("option", { name: "网络设备" })).toBeInTheDocument()

    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: "类别" })).not.toBeInTheDocument(),
    )
    expect(address().has("category_id")).toBe(false)
  })
})

describe("saved views (033 decision 258)", () => {
  it("saves the filters on screen, without the page, and names the view on screen", async () => {
    const user = userEvent.setup()
    post.mockImplementation((_p: string, body: { name: string; query: string }) => {
      const saved = { id: "v1", ...body }
      views = [saved]
      return Promise.resolve(saved)
    })
    renderList("/assets?status=in_repair&category_id=net&page=3")

    await user.click(await screen.findByRole("button", { name: "视图" }))
    await user.click(await screen.findByRole("menuitem", { name: "存为视图…" }))
    const dialog = await screen.findByRole("dialog", { name: "存为视图" })
    await user.type(within(dialog).getByLabelText("名称"), "维修中的网络设备")
    await user.click(within(dialog).getByRole("button", { name: "存为视图" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/me/views", {
        name: "维修中的网络设备",
        query: "category_id=net&status=in_repair",
      }),
    )
    expect(toastSuccess).toHaveBeenCalledWith("已存为视图「维修中的网络设备」")
    expect(await screen.findByRole("button", { name: "视图：维修中的网络设备" })).toBeInTheDocument()
  })

  it("keeps a refused name under the box", async () => {
    const user = userEvent.setup()
    post.mockRejectedValue(
      new ApiError(409, "unique_conflict", "已经有一个叫「在库」的视图了", {
        name: "已经有一个叫「在库」的视图了",
      }),
    )
    renderList("/assets?status=in_stock")
    await user.click(await screen.findByRole("button", { name: "视图" }))
    await user.click(await screen.findByRole("menuitem", { name: "存为视图…" }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("名称"), "在库")
    await user.click(within(dialog).getByRole("button", { name: "存为视图" }))

    expect(await within(dialog).findByText("已经有一个叫「在库」的视图了")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("名称")).toHaveAttribute("aria-invalid", "true")
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it("cannot save a list with no filters, and says why", async () => {
    const user = userEvent.setup()
    renderList("/assets?page=2")
    await user.click(await screen.findByRole("button", { name: "视图" }))
    const save = await screen.findByRole("menuitem", { name: "存为视图…" })
    expect(save).toHaveAttribute("aria-disabled", "true")
    expect(save).toHaveAttribute("title", "先选一些筛选条件，再存为视图")
  })

  it("switches the whole question, keeps the page size, and goes back to page one", async () => {
    const user = userEvent.setup()
    views = [{ id: "v1", name: "张三的", query: "owner_id=u2" }]
    renderList("/assets?status=in_stock&category_id=net&page=2&limit=100")

    await user.click(await screen.findByRole("button", { name: "视图" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "张三的" }))
    await waitFor(() => expect(address().get("owner_id")).toBe("u2"))
    expect(address().has("status")).toBe(false)
    expect(address().has("category_id")).toBe(false)
    expect(address().has("page")).toBe(false)
    expect(address().get("limit")).toBe("100")

    // The built-ins are views like any other: "mine" is the signed-in account.
    await user.click(screen.getByRole("button", { name: "视图：张三的" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "我负责的" }))
    await waitFor(() => expect(address().get("owner_id")).toBe("u1"))
  })

  it("renames and deletes the view on screen", async () => {
    const user = userEvent.setup()
    views = [{ id: "v1", name: "旧名", query: "status=lost" }]
    patch.mockImplementation((_p: string, body: { name: string }) => {
      views = [{ ...views[0], name: body.name }]
      return Promise.resolve(views[0])
    })
    del.mockImplementation(() => {
      views = []
      return Promise.resolve(undefined)
    })
    renderList("/assets?status=lost")

    await user.click(await screen.findByRole("button", { name: "视图：旧名" }))
    await user.click(await screen.findByRole("menuitem", { name: "给「旧名」改名…" }))
    const dialog = await screen.findByRole("dialog", { name: "给视图改名" })
    const box = within(dialog).getByLabelText("名称")
    await user.clear(box)
    await user.type(box, "丢了的")
    await user.click(within(dialog).getByRole("button", { name: "给视图改名" }))
    await waitFor(() => expect(patch).toHaveBeenCalledWith("/me/views/v1", { name: "丢了的" }))
    expect(toastSuccess).toHaveBeenCalledWith("视图已改名为「丢了的」")

    await user.click(await screen.findByRole("button", { name: "视图：丢了的" }))
    await user.click(await screen.findByRole("menuitem", { name: "删除「丢了的」" }))
    await user.click(await screen.findByRole("button", { name: "删除" }))
    await waitFor(() => expect(del).toHaveBeenCalledWith("/me/views/v1"))
    expect(toastSuccess).toHaveBeenCalledWith("已删除视图「丢了的」")
    expect(await screen.findByRole("button", { name: "视图" })).toBeInTheDocument()
    // The view goes; the filters it was showing stay on screen.
    expect(address().get("status")).toBe("lost")
  })
})

describe("keyboard (033 decision 260)", () => {
  it("'/' puts the cursor in the search box, except while typing elsewhere", async () => {
    const user = userEvent.setup()
    renderList()
    const search = await screen.findByLabelText("搜索或扫码")
    const row = await screen.findByRole("row", { name: /112394521950/ })
    row.focus()
    await user.keyboard("/")
    expect(search).toHaveFocus()
    expect(search).toHaveValue("")
  })

  it("does not steal '/' from another box", async () => {
    const user = userEvent.setup()
    renderList("/assets?status=lost")
    await user.click(await screen.findByRole("button", { name: "视图" }))
    await user.click(await screen.findByRole("menuitem", { name: "存为视图…" }))
    const name = within(await screen.findByRole("dialog")).getByLabelText("名称")
    await user.type(name, "a/b")
    expect(name).toHaveValue("a/b")
  })

  it("opens a row with Enter and ticks it with Space", async () => {
    const user = userEvent.setup()
    renderList("/assets?status=in_stock")
    const row = await screen.findByRole("row", { name: /112394521951/ })
    row.focus()
    await user.keyboard(" ")
    expect(within(row).getByRole("checkbox")).toBeChecked()
    expect(screen.getByText("已选 1 台")).toBeInTheDocument()

    await user.keyboard("{Enter}")
    expect(await screen.findByText("设备页")).toBeInTheDocument()
    // The list's question goes along, for the way back.
    expect(screen.getByTestId("where")).toHaveTextContent("/assets/a2?status=in_stock")
  })

  it("reaches every row by Tab", async () => {
    renderList()
    const rows = await screen.findAllByRole("row", { name: /11239452195/ })
    for (const r of rows) expect(r).toHaveAttribute("tabindex", "0")
  })
})

describe("selection bar (033 decision 259)", () => {
  it("stands under the rows, above the pager, and says how many and how to let go", async () => {
    const user = userEvent.setup()
    renderList()
    await user.click(await screen.findByRole("checkbox", { name: "选择 112394521950" }))
    const bar = screen.getByRole("region", { name: "已选 1 台" })
    const table = screen.getByRole("table")
    const pager = screen.getByLabelText(/第 1–2 条，共 2 条/)
    // In document order: table, bar, pager.
    expect(table.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(bar.compareDocumentPosition(pager) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(within(bar).getByRole("button", { name: "取消选择" }))
    expect(screen.queryByRole("region", { name: /已选/ })).not.toBeInTheDocument()
  })
})

describe("every write says so (033 decision 253, C-1)", () => {
  it("deleting one device", async () => {
    const user = userEvent.setup()
    del.mockResolvedValue(undefined)
    renderList()
    await user.pointer({
      keys: "[MouseRight]",
      target: await screen.findByRole("cell", { name: "112394521950" }),
    })
    await user.click(screen.getByRole("menuitem", { name: "删除" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.type(within(dialog).getByRole("textbox"), "112394521950")
    await user.click(within(dialog).getByRole("button", { name: "删除" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("已删除 112394521950"))
  })

  it("deleting a batch, and a refusal", async () => {
    const user = userEvent.setup()
    post.mockResolvedValueOnce({ deleted: 2 })
    renderList()
    await user.click(await screen.findByRole("checkbox", { name: "全选本页" }))
    const bar = screen.getByRole("region", { name: "已选 2 台" })
    await user.click(within(bar).getByRole("button", { name: "删除" }))
    let dialog = await screen.findByRole("alertdialog")
    await user.type(within(dialog).getByRole("textbox"), "2")
    await user.click(within(dialog).getByRole("button", { name: "删除" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("已删除 2 台设备"))

    post.mockRejectedValueOnce(new ApiError(409, "reference_blocked", "有设备正在被引用"))
    await user.click(await screen.findByRole("checkbox", { name: "全选本页" }))
    await user.click(
      within(screen.getByRole("region", { name: "已选 2 台" })).getByRole("button", { name: "删除" }),
    )
    dialog = await screen.findByRole("alertdialog")
    await user.type(within(dialog).getByRole("textbox"), "2")
    await user.click(within(dialog).getByRole("button", { name: "删除" }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("有设备正在被引用"))
  })
})
