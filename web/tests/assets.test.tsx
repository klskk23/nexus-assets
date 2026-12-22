import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, screen, waitFor, within } from "@testing-library/react"
import { invalidateSchema } from "@/features/categories/invalidateSchema"
import userEvent from "@testing-library/user-event"

import { Assets } from "@/routes/Assets"
import type { FieldDefinitionRow } from "@/lib/metaTypes"
import { renderWithProviders } from "@/test/renderWithProviders"
import { FOLD_ABOVE } from "@/features/common/useFoldable"
import { chooseFromMenu, openMenu } from "@/test/menu"
import { statusRoute } from "./fixtures/statuses"
import { chooseByLabel } from "@/test/choose"
import { filterBy } from "@/test/filters"
import { stubDownloads, type Downloads } from "@/test/downloads"

const navigate = vi.fn()
import { useLocation, useNavigationType } from "react-router"

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router")
  return { ...actual, useNavigate: () => navigate }
})

const get = vi.fn()
const post = vi.fn()
const del = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return {
    ...actual,
    api: {
      get: (p: string) => get(p),
      post: (p: string, b: unknown) => post(p, b),
      patch: vi.fn(),
      del: (p: string) => del(p),
    },
  }
})

/**
 * Runs an export and returns what was asked for.
 *
 * The export is a dialog now: a category is what decides the columns, so it is
 * chosen there rather than taken from whatever the list happened to show.
 */
async function exportQuery(
  user: ReturnType<typeof userEvent.setup>,
  dl: Downloads,
): Promise<URLSearchParams> {
  await user.click(screen.getByRole("button", { name: "导出 CSV" }))
  const dialog = await screen.findByRole("dialog")
  await chooseByLabel(user, "资产类别", "网络设备")
  await user.click(within(dialog).getByRole("button", { name: "导出" }))
  await waitFor(() => expect(dl.urls.some((u) => u.includes("/export.csv"))).toBe(true))
  const url = dl.urls.find((u) => u.includes("/export.csv"))!
  return new URLSearchParams(url.split("?")[1])
}

const categories = [
  { id: "net", code: "NET", name: "网络设备", parent_id: null, path: "/net/", display_key: "" },
  { id: "srv", code: "SRV", name: "服务器", parent_id: null, path: "/srv/", display_key: "" },
]

const schema = {
  category: categories[0],
  fields: [
    { id: "f1", key: "mac", label: "基准 MAC", type: "mac", options: {}, is_unique: true, required: true, sort: 10 },
    { id: "f2", key: "firmware", label: "固件版本", type: "text", options: {}, is_unique: false, required: false, sort: 20 },
  ],
}

// A category with entirely different fields, which is what makes a column
// chosen under one of them meaningless under the other.
const serverSchema = {
  category: categories[1],
  fields: [
    { id: "f3", key: "rack", label: "机柜位", type: "text", options: {}, is_unique: false, required: false, sort: 10 },
  ],
}

const page = {
  items: [
    {
      id: "a1",
      display_name: "112394521950",
      category_id: "net",
      model_id: "m1",
      status: "in_stock",
      owner: { id: "u1", name: "管理员" },
      holder: { type: "entity", id: "loc", name: "上海仓库" },
      attrs: { mac: "001A2B3C4D5E", firmware: "2.1.3" },
      note: "屏幕左下角有划痕",
      version: 1,
      created_at: "2026-08-28T00:00:00Z",
      updated_at: "2026-08-28T00:00:00Z",
    },
  ],
  total: 1,
  offset: 0,
  limit: 50,
}

const users = [
  { id: "u1", email: "a@example.com", name: "管理员", auth_type: "local", status: "active" },
  { id: "u2", email: "z@example.com", name: "张三", auth_type: "local", status: "active" },
  { id: "u3", email: "g@example.com", name: "离职的", auth_type: "local", status: "disabled" },
]

const holders = [
  {
    id: "loc", type: "location", name: "上海仓库",
    parent_id: null, note: "", is_default_stock: true,
  },
  {
    id: "co", type: "company", name: "XX 集团",
    parent_id: null, note: "", is_default_stock: false,
  },
]

function route(path: string) {
  const st = statusRoute(path)
  if (st) return st

  if (path === "/capabilities") return Promise.resolve({ printing: true })
  if (path === "/print/presets") return Promise.resolve({ presets: [] })
  if (path === "/categories") return Promise.resolve(categories)
  // The whole library, which is what the column picker reads when no category
  // narrows the list. Absent from this mock, the picker had nothing to offer
  // and the test below could not see what it was asserting about.
  if (path.startsWith("/fields")) {
    return Promise.resolve({
      items: [...schema.fields, ...serverSchema.fields],
      total: 3,
      offset: 0,
      limit: 500,
    })
  }
  if (path === "/holders") return Promise.resolve(holders)
  if (path === "/users") return Promise.resolve(users)
  if (path === "/models") {
    return Promise.resolve([
      { id: "m1", name: "SDWAN-X100", vendor_name: "Acme", category_ids: ["net"], attr_defaults: {} },
    ])
  }
  if (path.includes("/schema")) {
    return Promise.resolve(path.includes("/srv/") ? serverSchema : schema)
  }
  if (path.startsWith("/assets")) return Promise.resolve(page)
  return Promise.resolve([])
}

describe("Assets list", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset()
    post.mockReset()
    get.mockImplementation(route)
    localStorage.clear()
  })

  it("drops a selected withdrawn column and its archived value after shared schema invalidation", async () => {
    const user = userEvent.setup()
    const { client } = renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)
    await filterBy(user, "类别", "网络设备")
    await user.click(screen.getByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "固件版本" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "固件版本" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "2.1.3" })).toBeInTheDocument()
    get.mockImplementation((path: string) => {
      if (path.includes("/schema")) return Promise.resolve({ ...schema, fields: [schema.fields[0]] })
      if (path.startsWith("/assets")) return Promise.resolve({ ...page, items: [{ ...page.items[0], attrs: { mac: "001A2B3C4D5E" }, archived_attrs: { firmware: "2.1.3" } }] })
      return route(path)
    })
    await act(async () => { await invalidateSchema(client) })
    await waitFor(() => expect(screen.queryByRole("columnheader", { name: "固件版本" })).not.toBeInTheDocument())
    expect(screen.queryByRole("columnheader", { name: "firmware" })).not.toBeInTheDocument()
    expect(screen.queryByRole("cell", { name: "2.1.3" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "显示列" }))
    expect(screen.queryByRole("menuitemcheckbox", { name: "固件版本" })).not.toBeInTheDocument()
  })

  it("clones only the right-clicked row without navigating or writing", async () => {
    const user = userEvent.setup()
    get.mockImplementation((p: string) => p === "/assets/a1"
      ? Promise.resolve({ asset: page.items[0], value_history: [] }) : route(p))
    renderWithProviders(<Assets />)
    await user.pointer({ keys: "[MouseRight]", target: await screen.findByRole("cell", { name: "112394521950" }) })
    await user.click(screen.getByRole("menuitem", { name: "克隆" }))
    expect(await screen.findByRole("dialog", { name: "克隆设备" })).toBeInTheDocument()
    expect(await screen.findByRole("textbox", { name: "固件版本" })).toHaveValue("2.1.3")
    expect(get).toHaveBeenCalledWith("/assets/a1")
    expect(post).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })

  it("keeps clone visible but disabled with the missing create permission explained", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />, { permissions: [] })
    await user.pointer({ keys: "[MouseRight]", target: await screen.findByRole("cell", { name: "112394521950" }) })
    const clone = screen.getByRole("menuitem", { name: "克隆" })
    expect(clone).toHaveAttribute("aria-disabled", "true")
    expect(clone.getAttribute("title")).toContain("录入")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("does not offer a single-row clone while any asset is selected", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const cell = await screen.findByRole("cell", { name: "112394521950" })
    await user.click(screen.getByRole("checkbox", { name: "选择 112394521950" }))
    await user.pointer({ keys: "[MouseRight]", target: cell })
    expect(screen.queryByRole("menuitem", { name: "克隆" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "克隆" })).not.toBeInTheDocument()
  })

  it("focuses the search box on mount so a scanner can type straight away", async () => {
    renderWithProviders(<Assets />)
    await waitFor(() => expect(screen.getByLabelText(/搜索或扫码/)).toHaveFocus())
  })

  // The list is read across categories whenever the filter is off, and a
  // number alone does not say what kind of thing it is on.
  it("names each device's category", async () => {
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })
    expect(within(row).getByText("网络设备")).toBeInTheDocument()
  })

  // The picker offers this category's fields, so a choice made under one
  // category is meaningless under the next -- it used to come back anyway, as
  // a header with the raw key on it and an empty cell in every row.
  it("keeps each category's columns to itself", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "类别", "网络设备")
    await user.click(await screen.findByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "固件版本" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "固件版本" })).toBeInTheDocument()

    await filterBy(user, "类别", "服务器")
    await waitFor(() =>
      expect(screen.queryByRole("columnheader", { name: "固件版本" })).not.toBeInTheDocument(),
    )
    // Nor under its raw key, which is what a header with no field behind it
    // fell back to.
    expect(screen.queryByRole("columnheader", { name: "firmware" })).not.toBeInTheDocument()

    // Back where it was chosen, it is still chosen.
    await filterBy(user, "类别", "网络设备")
    expect(await screen.findByRole("columnheader", { name: "固件版本" })).toBeInTheDocument()
  })

  it("locks a category's field columns when the list is not narrowed to one", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "类别", "网络设备")
    await user.click(await screen.findByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "固件版本" }))
    await user.keyboard("{Escape}")
    await screen.findByRole("columnheader", { name: "固件版本" })

    await filterBy(user, "类别", "全部类别")
    await waitFor(() =>
      expect(screen.queryByRole("columnheader", { name: "固件版本" })).not.toBeInTheDocument(),
    )
    // Offered, and locked, and saying why. A field bound to some categories
    // belongs to some of the rows, so over a list of every category it would
    // be a column of blanks -- the same argument 015 decision 103 makes about
    // a model's field, applied to the case 026 created by widening the pool.
    //
    // Locked rather than absent, which is this product's rule everywhere: a
    // control that vanishes leaves nobody anything to read.
    await user.click(screen.getByRole("button", { name: "显示列" }))
    const locked = screen.getByRole("menuitemcheckbox", { name: "固件版本" })
    expect(locked).toHaveAttribute("aria-disabled", "true")
    expect(locked).toHaveAttribute("title", expect.stringContaining("先选一个类别"))
    expect(screen.getByRole("menuitemcheckbox", { name: "持有方" })).toBeInTheDocument()
  })

  // The library grows without bound and this menu is read by scanning it.
  // Same threshold and the same condition as the rails in 025: the row that
  // opens the rest says how many are behind it, so nobody is left wondering
  // whether their field is missing or merely hidden.
  it("字段列过多时折叠，并给一个展开全部", async () => {
    const many = Array.from({ length: FOLD_ABOVE + 4 }, (_, i) => ({
      id: `x${i}`, key: `k${i}`, label: `字段${i}`, type: "text",
      options: {}, is_unique: false, required: false, sort: i,
    }))
    get.mockImplementation((p: string) =>
      p.startsWith("/fields")
        ? Promise.resolve({ items: many, total: many.length, offset: 0, limit: 500 })
        : route(p),
    )
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await user.click(await screen.findByRole("button", { name: "显示列" }))
    expect(screen.queryByRole("menuitemcheckbox", { name: `字段${FOLD_ABOVE}` })).not.toBeInTheDocument()

    const more = screen.getByRole("menuitem", { name: new RegExp(String(many.length)) })
    await user.click(more)
    expect(
      await screen.findByRole("menuitemcheckbox", { name: `字段${FOLD_ABOVE}` }),
    ).toBeInTheDocument()
  })

  it("shows the total and the fixed columns", async () => {
    renderWithProviders(<Assets />)
    expect(await screen.findByLabelText(/共 1 条/)).toBeInTheDocument()
    const row = screen.getByRole("row", { name: /112394521950/ })
    expect(within(row).getByText("在库")).toBeInTheDocument()
    expect(within(row).getByText("上海仓库")).toBeInTheDocument()
    expect(within(row).getByText("管理员")).toBeInTheDocument()
  })

  it("passes the category filter and the descendants switch to the query", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "类别", "网络设备")
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(expect.stringContaining("include_descendants=true")),
    )

    await user.click(screen.getByLabelText("含子类别"))
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(expect.stringContaining("include_descendants=false")),
    )
  })

  it("adds a custom-field column and remembers the choice in localStorage", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "类别", "网络设备")
    await user.click(await screen.findByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "固件版本" }))

    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: "固件版本" })).toBeInTheDocument(),
    )
    expect(screen.getByRole("cell", { name: "2.1.3" })).toBeInTheDocument()
    // Remembered against the category it was chosen under.
    expect(JSON.parse(localStorage.getItem("nexus.assetColumns")!).net).toContain("firmware")

    // The menu stays open: picking columns is several decisions in a row, and
    // closing after each one would make it one trip per column.
    await user.click(screen.getByRole("menuitemcheckbox", { name: "固件版本" }))
    await waitFor(() =>
      expect(screen.queryByRole("columnheader", { name: "固件版本" })).not.toBeInTheDocument(),
    )
  })

  it("jumps straight to the device when the search hits exactly one", async () => {
    get.mockImplementation((p: string) =>
      p.startsWith("/assets") ? Promise.resolve({ ...page, exact_match_id: "a1" }) : route(p),
    )
    renderWithProviders(<Assets />)
    // A bare address, deliberately: a scan did not come from a filter, so
    // there is none to hand back when the detail page's Back is pressed.
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/assets/a1"))
  })

  it("shows an empty state rather than a blank page", async () => {
    get.mockImplementation((p: string) =>
      p.startsWith("/assets") ? Promise.resolve({ items: [], total: 0, offset: 0, limit: 50 }) : route(p),
    )
    renderWithProviders(<Assets />)
    expect(await screen.findByText("还没有任何资产")).toBeInTheDocument()
  })

  it("shows an error state with a retry affordance", async () => {
    get.mockImplementation((p: string) =>
      p.startsWith("/assets") ? Promise.reject(new Error("网络不可用")) : route(p),
    )
    renderWithProviders(<Assets />)
    expect(await screen.findByRole("alert")).toHaveTextContent("网络不可用")
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument()
  })
})

// Before this the list fetched one server-default page and stopped: the total
// said 1,847 and there was no way to reach the 51st device.
describe("Assets paging", () => {
  const many = { ...page, total: 137 }

  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation((p: string) =>
      p.startsWith("/assets") ? Promise.resolve(many) : route(p),
    )
    localStorage.clear()
  })

  function lastAssetCall() {
    const calls = get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith("/assets"))
    return new URLSearchParams(calls[calls.length - 1].split("?")[1])
  }

  it("asks for twenty rows by default", async () => {
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 137 条/)

    expect(lastAssetCall().get("limit")).toBe("20")
    expect(lastAssetCall().get("offset")).toBe("0")
    expect(screen.getByLabelText("第 1–20 条，共 137 条")).toBeInTheDocument()
  })

  it("moves through the pages", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 137 条/)

    await user.click(screen.getByRole("link", { name: "7" }))
    await waitFor(() => expect(lastAssetCall().get("offset")).toBe("120"))
    expect(screen.getByLabelText("第 121–137 条，共 137 条")).toBeInTheDocument()

    await user.click(screen.getByRole("link", { name: "上一页" }))
    await waitFor(() => expect(lastAssetCall().get("offset")).toBe("100"))
  })

  // The accessible name comes from an aria-label we pass, so it stayed right
  // while the words on screen were shadcn's own English literals.
  it("writes the page links in the reader's language, not the component's", async () => {
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 137 条/)

    expect(screen.getByRole("link", { name: "上一页" })).toHaveTextContent("上一页")
    expect(screen.getByRole("link", { name: "下一页" })).toHaveTextContent("下一页")
  })

  it("offers 10, 20, 50 and 100 rows a page", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 137 条/)

    await user.click(screen.getByRole("combobox", { name: "每页" }))
    const sizes = (await screen.findAllByRole("option")).map((o) => o.textContent)
    expect(sizes).toEqual(["20 / 页", "50 / 页", "100 / 页"])

    await user.click(screen.getByRole("option", { name: "100 / 页" }))
    await waitFor(() => expect(lastAssetCall().get("limit")).toBe("100"))
  })

  // Page 7 of a different question is not a place anyone meant to be.
  it("returns to the first page when the filter changes", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 137 条/)

    await user.click(screen.getByRole("link", { name: "2" }))
    await waitFor(() => expect(lastAssetCall().get("offset")).toBe("20"))

    await user.click(await screen.findByRole("tab", { name: /^在库/ }))
    await waitFor(() => expect(lastAssetCall().get("offset")).toBe("0"))
  })

  // A CSV of whichever page you happened to be looking at would be a trap.
  it("keeps paging out of the export", async () => {
    const dl = stubDownloads()
    try {
      const user = userEvent.setup()
      renderWithProviders(<Assets />)
      await screen.findByLabelText(/共 137 条/)
      await user.click(screen.getByRole("link", { name: "2" }))

      const params = await exportQuery(user, dl)
      expect(params.get("limit")).toBeNull()
      expect(params.get("offset")).toBeNull()
    } finally {
      dl.restore()
    }
  })

  it("draws no pager when everything fits on one page", async () => {
    get.mockImplementation(route)
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)
    expect(screen.queryByRole("link", { name: "下一页" })).not.toBeInTheDocument()
  })
})


// The list could already be filtered by owner through the API; the filter bar
// simply never offered it.
describe("Assets owner filter", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation(route)
    localStorage.clear()
  })

  it("filters by owner", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "负责人", "张三")
    await waitFor(() => {
      const asked = get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith("/assets"))
      expect(new URLSearchParams(asked[asked.length - 1].split("?")[1]).get("owner_id")).toBe("u2")
    })
  })

  // A disabled account cannot be given new devices, so offering it as a filter
  // would only ever return what somebody left behind.
  it("offers only active accounts", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await user.click(screen.getByRole("button", { name: "添加筛选" }))
    await user.click(await screen.findByRole("option", { name: "负责人" }))
    await screen.findByRole("combobox", { name: "负责人" })
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent)
    expect(names).toContain("张三")
    expect(names).not.toContain("离职的")
  })

  // Export follows the filters, and this is one of them.
  it("carries the owner into the export", async () => {
    const dl = stubDownloads()
    try {
      const user = userEvent.setup()
      renderWithProviders(<Assets />)
      await screen.findByLabelText(/共 1 条/)

      await filterBy(user, "负责人", "张三")
      expect((await exportQuery(user, dl)).get("owner_id")).toBe("u2")
    } finally {
      dl.restore()
    }
  })
})

describe("Assets holder filter", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation(route)
    localStorage.clear()
  })

  it("filters by holder, sending the kind alongside the id", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "持有方", "XX 集团")
    await waitFor(() => {
      const asked = get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith("/assets"))
      const q = new URLSearchParams(asked[asked.length - 1].split("?")[1])
      expect(q.get("holder_id")).toBe("co")
      // Without the kind an id could match an account and an entity alike.
      expect(q.get("holder_type")).toBe("entity")
    })
  })

  /*
   * The holders page links in with the subtree flag set, and the list has to
   * ask for the same thing.
   *
   * Found by walking through it: the pane said "see the 3 devices here" and
   * the list showed none, because this page read every other filter out of the
   * address and dropped this one. That is 024's defect exactly -- a number and
   * a list disagreeing, with no explanation on either screen -- and 026's
   * lesson repeated: a contract the frontend never caught up with.
   */
  it("从持有方页带着「含下级」进来时，照样问服务端要含下级", async () => {
    renderWithProviders(<Assets />, {
      route: "/assets?holder_type=entity&holder_id=co&holder_include_descendants=true",
    })
    await screen.findByLabelText(/共 1 条/)

    const asked = get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith("/assets"))
    const q = new URLSearchParams(asked[asked.length - 1].split("?")[1])
    expect(q.get("holder_id")).toBe("co")
    expect(q.get("holder_include_descendants")).toBe("true")
  })

  // Picking one by hand means that one. Inheriting the flag from a link would
  // quietly widen a question the person just narrowed.
  it("手选另一个持有方时，不继承「含下级」", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />, {
      route: "/assets?holder_type=entity&holder_id=co&holder_include_descendants=true",
    })
    await screen.findByLabelText(/共 1 条/)

    await filterBy(user, "持有方", "上海仓库")
    await waitFor(() => {
      const asked = get.mock.calls.map((c) => c[0] as string).filter((p) => p.startsWith("/assets"))
      const q = new URLSearchParams(asked[asked.length - 1].split("?")[1])
      expect(q.get("holder_id")).toBe("loc")
      expect(q.get("holder_include_descendants")).toBeNull()
    })
  })

  it("carries the holder into the export", async () => {
    const dl = stubDownloads()
    try {
      const user = userEvent.setup()
      renderWithProviders(<Assets />)
      await screen.findByLabelText(/共 1 条/)

      await filterBy(user, "持有方", "上海仓库")
      expect((await exportQuery(user, dl)).get("holder_id")).toBe("loc")
    } finally {
      dl.restore()
    }
  })
})

describe("Assets row gestures", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation(route)
    localStorage.clear()
  })

  // The row carried the pointer cursor while only the number cell listened, so
  // four columns out of five looked clickable and were not.
  it("opens the device from anywhere in the row", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })

    for (const cell of ["在库", "上海仓库", "管理员"]) {
      navigate.mockReset()
      await user.click(within(row).getByText(cell))
      expect(navigate).toHaveBeenCalledWith({ pathname: "/assets/a1", search: "" })
    }
  })

  // Ticking a row is a different act from opening it, so the checkbox keeps
  // the click to itself.
  it("does not open the device when the checkbox is ticked", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })

    await user.click(within(row).getByRole("checkbox"))
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.getByText("已选 1 台")).toBeInTheDocument()
  })

  // The same actions the selection bar offers, on one device, without ticking
  // it first.
  it("offers the transfer actions and delete on right-click", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })

    await openMenu(user, row)
    for (const label of ["签出", "归还", "转移", "改负责人", "改状态", "删除"]) {
      expect(screen.getByRole("menuitem", { name: label })).toBeInTheDocument()
    }
  })


  it("starts a transfer for the row it was opened on", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })

    await chooseFromMenu(user, row, "改状态")
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("已选 1 台")
    // Opening a dialog must not have navigated away underneath it.
    expect(navigate).not.toHaveBeenCalled()
  })

  it("deletes one device only after its number has been typed out", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521950/ })

    await chooseFromMenu(user, row, "删除")
    const dialog = await screen.findByRole("alertdialog")
    const confirm = within(dialog).getByRole("button", { name: "删除" })
    expect(confirm).toBeDisabled()

    await user.type(within(dialog).getByRole("textbox"), "112394521950")
    await user.click(confirm)
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith("/assets/a1?confirm=112394521950"),
    )
  })
})

// A single device, without ticking it first: the same reason every other row
// action lives on this menu.
describe("printing one row", () => {
  it("prints the device the menu was opened on", async () => {
    post.mockResolvedValue({
      batches: [
        {
          category_id: "net", category_name: "网络设备", count: 1,
          preset_id: "p1", preset_name: "编号标签", numbers: ["112394521950"],
        },
      ],
    })
    const user = userEvent.setup()
    renderWithProviders(<Assets />)

    const row = await screen.findByRole("row", { name: /112394521950/ })
    await chooseFromMenu(user, row, "打印标签")

    // The confirmation is about that one device, and nothing has printed yet.
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(/1 台设备/)).toBeInTheDocument()
    expect(post).toHaveBeenCalledWith("/print", { ids: ["a1"], dry_run: true })
  })

  it("offers nothing to print when no print service is configured", async () => {
    get.mockImplementation((p: string) =>
      p === "/capabilities" ? Promise.resolve({ printing: false }) : route(p),
    )
    const user = userEvent.setup()
    renderWithProviders(<Assets />)

    const row = await screen.findByRole("row", { name: /112394521950/ })
    const menu = await openMenu(user, row)
    expect(within(menu).queryByRole("menuitem", { name: "打印标签" })).not.toBeInTheDocument()
  })
})

describe("Assets column picker", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation(route)
    localStorage.clear()
  })

  // What a fresh browser shows. The vendor is off by default: it matters when
  // two suppliers sell the same model, which is real but not the common case.
  it("shows the built-in columns it should, and not the vendor", async () => {
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    for (const name of ["编号", "类别", "状态", "持有方", "型号", "负责人", "备注"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole("columnheader", { name: "厂商" })).not.toBeInTheDocument()
  })

  it("adds the vendor when it is ticked, and remembers it", async () => {
    const user = userEvent.setup()
    const { unmount } = renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await user.click(screen.getByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "厂商" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "厂商" })).toBeInTheDocument()

    // The choice is per person and per browser, so it survives a reload.
    unmount()
    renderWithProviders(<Assets />)
    expect(await screen.findByRole("columnheader", { name: "厂商" })).toBeInTheDocument()
  })

  it("takes a built-in column away again", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await user.click(screen.getByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "备注" }))
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("columnheader", { name: "备注" })).not.toBeInTheDocument(),
    )
    // The number stays whatever is ticked: it is what the row is read by.
    expect(screen.getByRole("columnheader", { name: "编号" })).toBeInTheDocument()
  })

  it("names the model and its vendor from the model list", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)

    await user.click(screen.getByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "厂商" }))
    await user.keyboard("{Escape}")

    const row = screen.getByRole("row", { name: /112394521950/ })
    expect(within(row).getByText("SDWAN-X100")).toBeInTheDocument()
    expect(within(row).getByText("Acme")).toBeInTheDocument()
  })
})

describe("Assets filters in the address", () => {
  beforeEach(() => {
    navigate.mockReset()
    get.mockReset().mockImplementation(route)
    localStorage.clear()
  })

  /**
   * Shows the router's address and how the last change got there. The tests
   * run on a memory router, so window.location says nothing -- and the page
   * should not be reading it either.
   */
  function Address() {
    const location = useLocation()
    const how = useNavigationType()
    return (
      <>
        <span data-testid="address">{location.search}</span>
        <span data-testid="how">{how}</span>
      </>
    )
  }

  /** What the list is asking the server for, which is what the address mirrors. */
  function asked() {
    const calls = get.mock.calls
      .map((args) => String(args[0]))
      .filter((p) => p.startsWith("/assets?"))
    return new URLSearchParams(calls[calls.length - 1].split("?")[1])
  }

  // Opening a device and coming back used to find the list wide open again:
  // the filters were read from the address once and never written to it, so
  // there was nothing to come back to.
  it("writes the filters into the address", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <>
        <Assets />
        <Address />
      </>,
    )
    await screen.findByLabelText(/共 1 条/)

    await user.type(screen.getByLabelText(/搜索或扫码/), "4D5E")
    await filterBy(user, "类别", "网络设备")
    await user.click(await screen.findByRole("tab", { name: /^在库/ }))

    // The address is the router's, not the browser's: the tests run on a
    // memory router, and the app should not be reading window.location either.
    await waitFor(() => {
      expect(asked().get("q")).toBe("4D5E")
      expect(asked().get("category_id")).toBe("net")
      expect(asked().get("status")).toBe("in_stock")
    })
    expect(screen.getByTestId("address")).toHaveTextContent("q=4D5E")
  })

  it("reads them back, so returning to the list finds it as it was", async () => {
    renderWithProviders(<Assets />, {
      route: "/assets?q=4D5E&category_id=net&status=in_stock",
    })

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "类别" })).toHaveTextContent("网络设备"),
    )
    expect(screen.getByLabelText(/搜索或扫码/)).toHaveValue("4D5E")
    expect(screen.getByRole("tab", { name: /^在库/ })).toHaveAttribute("aria-selected", "true")
    // And the list is asked the same question the address describes.
    await waitFor(() => expect(asked().get("q")).toBe("4D5E"))
  })

  // Filtering is not a place you navigate to: pushing would make Back walk
  // through every keystroke instead of returning to the device you opened.
  it("replaces rather than pushes", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <>
        <Assets />
        <Address />
      </>,
    )
    await screen.findByLabelText(/共 1 条/)

    await user.type(screen.getByLabelText(/搜索或扫码/), "abc")
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("q=abc"))

    // Filtering is not a place you navigate to: pushing would make Back walk
    // through every keystroke instead of returning to the device you opened.
    expect(screen.getByTestId("how")).toHaveTextContent("REPLACE")
  })
})

// A model field's column is meaningless until the rows are devices that have
// the field, so the model filter is what unlocks it (015, decision 103).
/** Shows the address the router is on, which is where filter state belongs. */
function Address() {
  const location = useLocation()
  return <output data-testid="address">{location.search}</output>
}

describe("Assets model filter", () => {
  const models = [
    { id: "m1", name: "SDWAN-X100", vendor_name: "Acme", category_ids: ["net"], attr_defaults: {} },
    { id: "m-dell", name: "Latitude 5420", vendor_name: "Dell", category_ids: ["net"], attr_defaults: {} },
  ]
  const withModelField = {
    category: categories[0],
    fields: [
      ...schema.fields,
      {
        id: "f9", key: "servicetag", label: "ServiceTag", type: "text",
        options: {}, is_unique: false, required: false, sort: 30,
        model_ids: ["m-dell"],
      },
    ],
  }

  beforeEach(() => {
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/models") return Promise.resolve(models)
      if (p.startsWith("/fields")) {
        return Promise.resolve({ items: withModelField.fields, total: 3, offset: 0, limit: 200 })
      }
      return route(p)
    })
  })

  it("carries the chosen model into the query and the address", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <>
        <Assets />
        <Address />
      </>,
    )
    await filterBy(user, "类别", "网络设备")
    await filterBy(user, "型号", "Dell Latitude 5420")

    await waitFor(() =>
      expect(get.mock.calls.some((c) => String(c[0]).includes("model_id=m-dell"))).toBe(true),
    )
    // The address is where filters live, so returning from a device finds the
    // list as it was.
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("model_id=m-dell"))
  })

  // Locked rather than hidden: a control that disappears leaves nobody
  // anything to read about why.
  it("locks the model field's column until that model is chosen", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await filterBy(user, "类别", "网络设备")

    await user.click(await screen.findByRole("button", { name: "显示列" }))
    expect(await screen.findByRole("menuitemcheckbox", { name: "ServiceTag" })).toHaveAttribute(
      "aria-disabled",
      "true",
    )
    // A category field beside it stays available throughout.
    expect(screen.getByRole("menuitemcheckbox", { name: "固件版本" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    )

    await user.keyboard("{Escape}")
    await filterBy(user, "型号", "Dell Latitude 5420")
    await user.click(screen.getByRole("button", { name: "显示列" }))
    expect(await screen.findByRole("menuitemcheckbox", { name: "ServiceTag" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    )
  })

  // Clearing the filter moves the ground out from under a chosen column; it
  // has to go, or the table grows a header with nothing behind it.
  it("takes the column back when the model filter is cleared", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await filterBy(user, "类别", "网络设备")
    await filterBy(user, "型号", "Dell Latitude 5420")

    await user.click(await screen.findByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "ServiceTag" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "ServiceTag" })).toBeInTheDocument()

    await filterBy(user, "型号", "全部型号")
    await waitFor(() =>
      expect(screen.queryByRole("columnheader", { name: "ServiceTag" })).not.toBeInTheDocument(),
    )
  })
})

describe("Assets columns from direct device bindings", () => {
  // Match /fields, not /categories/:id/schema?model_id=...: vendor inheritance
  // must be resolved by the picker rather than pre-expanded by the fixture.
  const fields: FieldDefinitionRow[] = [
    { id: "fv", key: "vendor_tag", label: "Vendor tag", type: "text", options: {},
      is_unique: false, required: false, searchable: false, category_ids: [],
      model_ids: [], vendor_ids: ["v-dell"], group_ids: [], binding_mode: "device" },
    { id: "fb", key: "shared_tag", label: "Shared tag", type: "text", options: {},
      is_unique: false, required: false, searchable: false, category_ids: [],
      model_ids: ["m-dell"], vendor_ids: ["v-dell"], group_ids: [], binding_mode: "device" },
    { id: "fm", key: "model_tag", label: "Model tag", type: "text", options: {},
      is_unique: false, required: false, searchable: false, category_ids: [],
      model_ids: ["m-dell"], vendor_ids: [], group_ids: [], binding_mode: "device" },
  ]

  beforeEach(() => {
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/vendors") return Promise.resolve([
        { id: "v-dell", name: "Dell", model_count: 2 },
        { id: "v-acme", name: "Acme", model_count: 1 },
      ])
      if (p === "/models") return Promise.resolve([
        { id: "m-dell", name: "Latitude", vendor_id: "v-dell", vendor_name: "Dell", attr_defaults: {} },
        { id: "m-other", name: "OptiPlex", vendor_id: "v-dell", vendor_name: "Dell", attr_defaults: {} },
        { id: "m-acme", name: "Router", vendor_id: "v-acme", vendor_name: "Acme", attr_defaults: {} },
        { id: "m-none", name: "Unbranded", attr_defaults: {} },
      ])
      if (p.startsWith("/fields")) return Promise.resolve({
        items: [...schema.fields, ...fields], total: 5, offset: 0, limit: 200,
      })
      return route(p)
    })
  })

  it.each([
    [false, "厂商", "Dell"],
    [true, "厂商", "Dell"],
    [false, "型号", "Dell Latitude"],
    [true, "型号", "Dell Latitude"],
    [false, "型号", "Dell OptiPlex"],
    [true, "型号", "Dell OptiPlex"],
  ] as const)("unlocks inherited columns (category=%s, %s=%s)", async (category, filter, value) => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    if (category) await filterBy(user, "类别", "网络设备")
    await filterBy(user, filter, value)
    await user.click(screen.getByRole("button", { name: "显示列" }))
    for (const name of ["Vendor tag", "Shared tag"]) {
      const item = await screen.findByRole("menuitemcheckbox", { name })
      expect(item).not.toHaveAttribute("aria-disabled", "true")
      await user.click(item)
      expect(await screen.findByRole("columnheader", { name })).toBeInTheDocument()
    }
    const direct = screen.getByRole("menuitemcheckbox", { name: "Model tag" })
    if (value === "Dell OptiPlex") {
      expect(direct).toHaveAttribute("aria-disabled", "true")
    } else {
      expect(direct).not.toHaveAttribute("aria-disabled", "true")
      await user.click(direct)
      expect(await screen.findByRole("columnheader", { name: "Model tag" })).toBeInTheDocument()
    }
  })

  it("locks device fields without a matching filter and explains the right binding kind", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await user.click(screen.getByRole("button", { name: "显示列" }))
    const vendor = await screen.findByRole("menuitemcheckbox", { name: "Vendor tag" })
    expect(vendor).toHaveAttribute("aria-disabled", "true")
    expect(vendor).toHaveAttribute("title", "先按型号或厂商筛一下，才能显示只属于那些设备的字段列")
    expect(screen.getByRole("menuitemcheckbox", { name: "固件版本" })).toHaveAttribute("aria-disabled", "true")
    await user.keyboard("{Escape}")
    for (const model of ["Acme Router", "Unbranded"]) {
      await filterBy(user, "型号", model)
      await user.click(screen.getByRole("button", { name: "显示列" }))
      for (const name of ["Vendor tag", "Shared tag", "Model tag"]) {
        expect(screen.getByRole("menuitemcheckbox", { name })).toHaveAttribute("aria-disabled", "true")
      }
      await user.keyboard("{Escape}")
    }
  })

  it("keeps inherited columns for a sibling model but hides them after the vendor filter is cleared", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await filterBy(user, "厂商", "Dell")
    await user.click(screen.getByRole("button", { name: "显示列" }))
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Shared tag" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "Shared tag" })).toBeInTheDocument()
    await filterBy(user, "型号", "Dell OptiPlex")
    expect(screen.getByRole("columnheader", { name: "Shared tag" })).toBeInTheDocument()
    await filterBy(user, "型号", "全部型号")
    expect(screen.getByRole("columnheader", { name: "Shared tag" })).toBeInTheDocument()
    await filterBy(user, "厂商", "全部厂商")
    expect(screen.queryByRole("columnheader", { name: "Shared tag" })).not.toBeInTheDocument()
    await filterBy(user, "厂商", "Dell")
    expect(await screen.findByRole("columnheader", { name: "Shared tag" })).toBeInTheDocument()
  })
})

// "Show me every Dell we own" used to mean picking their models off the list
// one at a time and remembering which ones were theirs (016).
describe("Assets vendor filter", () => {
  const vendors = [
    { id: "v-dell", name: "Dell", model_count: 1 },
    { id: "v-acme", name: "Acme", model_count: 1 },
  ]

  beforeEach(() => {
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/vendors") return Promise.resolve(vendors)
      return route(p)
    })
  })

  it("carries the chosen vendor into the query and the address", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <>
        <Assets />
        <Address />
      </>,
    )
    await screen.findByLabelText(/共 1 条/)
    await filterBy(user, "厂商", "Dell")

    await waitFor(() => {
      const asked = get.mock.calls
        .map((args) => String(args[0]))
        .filter((p) => p.startsWith("/assets?"))
      expect(asked[asked.length - 1]).toContain("vendor_id=v-dell")
    })
    expect(screen.getByTestId("address")).toHaveTextContent("vendor_id=v-dell")
  })

  // It is not narrowed by category: which supplier made a device is not a
  // question about a branch of the tree.
  // Both, with no category. The model filter used to wait for one because a
  // model belonged to categories; 026 severed that, and "which Dell laptops do
  // we have" stopped needing a category picked first.
  it("offers both the vendor and the model filter before any category is chosen", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await user.click(await screen.findByRole("button", { name: "添加筛选" }))
    expect(await screen.findByRole("option", { name: "厂商" })).toBeInTheDocument()
    expect(screen.getByRole("option", { name: "型号" })).toBeInTheDocument()
  })

  // One direction only. A control that fills itself in when you touch another
  // one is a control that changed without being asked, and clearing the vendor
  // would then owe an answer about whether the model clears with it.
  it("厂商缩小型号候选，但选型号不反向填厂商", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)
    const openModels = async () => {
      await user.click(screen.getByRole("button", { name: "添加筛选" }))
      await user.click(await screen.findByRole("option", { name: "型号" }))
      await screen.findByRole("combobox", { name: "型号" })
    }

    await openModels()
    const before = screen.getAllByRole("option").length
    // Closed without a choice, the chip goes: a filter that filters nothing
    // is not one.
    await user.keyboard("{Escape}")
    await waitFor(() =>
      expect(screen.queryByRole("combobox", { name: "型号" })).not.toBeInTheDocument(),
    )

    await filterBy(user, "厂商", "Acme")
    await openModels()
    expect(screen.getAllByRole("option").length).toBeLessThan(before)
    await user.keyboard("{Escape}")
    expect(screen.getByRole("combobox", { name: "厂商" })).toHaveTextContent("Acme")
  })

  // Expanding a group gives its fields to whatever was bound, and after that
  // no edge is left between a device and the group -- so there is nothing for
  // an asset filter to filter by (decision 105).
  // The bug this covers: a field bound to a vendor had a reach set of that
  // vendor's models, and the column only unlocked once one model was named.
  // Filtering by the vendor leaves nothing but its devices on screen, which is
  // exactly the condition the rule is about.
  it("unlocks a vendor's field column once that vendor is chosen", async () => {
    const withVendorField = {
      category: categories[0],
      fields: [
        ...schema.fields,
        {
          id: "f9", key: "servicetag", label: "ServiceTag", type: "text",
          options: {}, is_unique: false, required: false, sort: 30,
          // /fields reports direct bindings, not the schema's expanded reach set.
          category_ids: [], model_ids: [], vendor_ids: ["v-dell"], binding_mode: "device",
        },
      ],
    }
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/vendors") return Promise.resolve(vendors)
      if (p === "/models") {
        return Promise.resolve([
          { id: "m-dell", name: "Latitude 5420", vendor_id: "v-dell", vendor_name: "Dell", category_ids: ["net"], attr_defaults: {} },
        ])
      }
      if (p.startsWith("/fields")) {
        return Promise.resolve({ items: withVendorField.fields, total: 3, offset: 0, limit: 200 })
      }
      return route(p)
    })

    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await filterBy(user, "类别", "网络设备")

    await user.click(await screen.findByRole("button", { name: "显示列" }))
    expect(await screen.findByRole("menuitemcheckbox", { name: "ServiceTag" })).toHaveAttribute(
      "aria-disabled",
      "true",
    )

    await user.keyboard("{Escape}")
    await filterBy(user, "厂商", "Dell")
    await user.click(screen.getByRole("button", { name: "显示列" }))
    expect(await screen.findByRole("menuitemcheckbox", { name: "ServiceTag" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    )

    // And it can actually be ticked, which is what was impossible.
    await user.click(screen.getByRole("menuitemcheckbox", { name: "ServiceTag" }))
    await user.keyboard("{Escape}")
    expect(await screen.findByRole("columnheader", { name: "ServiceTag" })).toBeInTheDocument()
  })

  it("has no field-group filter", async () => {
    renderWithProviders(<Assets />)
    await screen.findByLabelText(/共 1 条/)
    expect(screen.queryByRole("combobox", { name: "字段组" })).not.toBeInTheDocument()
  })
})

/**
 * The selection model.
 *
 * All of it turns on one decision: what is ticked is a set of device ids, not
 * a set of row positions. Filtering and paging both renumber the rows, so a
 * position-keyed selection quietly retargets itself -- and the operation this
 * page offers on a selection is a delete.
 */
describe("Assets selection", () => {
  const threePages = {
    ...page,
    items: [1, 2, 3, 4, 5].map((n) => ({
      ...page.items[0],
      id: `a${n}`,
      display_name: `11239452195${n}`,
    })),
    total: 40,
  }

  beforeEach(() => {
    navigate.mockReset()
    get.mockReset()
    post.mockReset()
    get.mockImplementation((path: string) =>
      path.startsWith("/assets") ? Promise.resolve(threePages) : route(path),
    )
    localStorage.clear()
  })

  it("ticks the whole page from the header, and offers the rest", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByRole("row", { name: /112394521951/ })

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }))

    // Every row on the page, and a strip offering the other 35.
    for (const n of [1, 2, 3, 4, 5]) {
      const row = screen.getByRole("row", { name: new RegExp(`11239452195${n}`) })
      expect(within(row).getByRole("checkbox")).toBeChecked()
    }
    expect(
      screen.getByRole("button", { name: "选中符合当前筛选的全部 40 条" }),
    ).toBeInTheDocument()
  })

  // N is the total the list already reports. Selecting them needs their ids,
  // and the server caps a page at 200, so this walks the pages -- but only
  // when asked, never on render.
  it("selects every matching device, not only the ones on screen", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByRole("row", { name: /112394521951/ })

    await user.click(screen.getByRole("checkbox", { name: "全选本页" }))
    await user.click(screen.getByRole("button", { name: "选中符合当前筛选的全部 40 条" }))

    // The bar counts devices, not visible rows: five are on screen.
    expect(await screen.findByText(/已选 5 台/)).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith(expect.stringContaining("limit=200"))
  })

  it("extends a range with Shift, and takes one back the same way", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByRole("row", { name: /112394521951/ })

    const box = (n: number) =>
      within(screen.getByRole("row", { name: new RegExp(`11239452195${n}`) })).getByRole("checkbox")

    await user.click(box(2))
    await user.keyboard("{Shift>}")
    await user.click(box(5))
    await user.keyboard("{/Shift}")
    for (const n of [2, 3, 4, 5]) expect(box(n)).toBeChecked()
    expect(box(1)).not.toBeChecked()

    // Back down the same run: Shift-clicking a ticked row un-ticks the range,
    // which is the half that gets forgotten.
    await user.keyboard("{Shift>}")
    await user.click(box(4))
    await user.keyboard("{/Shift}")
    for (const n of [2, 3, 4]) expect(box(n)).not.toBeChecked()
    expect(box(5)).toBeChecked()
  })

  // The reason the set is keyed by id. Somebody gathering forty devices out of
  // six hundred searches several times to find them.
  it("keeps what is ticked when the filter changes", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await screen.findByRole("row", { name: /112394521951/ })

    const box = (n: number) =>
      within(screen.getByRole("row", { name: new RegExp(`11239452195${n}`) })).getByRole("checkbox")
    await user.click(box(2))
    await user.click(box(3))
    expect(await screen.findByText(/已选 2 台/)).toBeInTheDocument()

    await filterBy(user, "类别", "服务器")

    // Still two, and the bar has not quietly recounted what is on screen.
    expect(await screen.findByText(/已选 2 台/)).toBeInTheDocument()
  })

  it("shows no selection bar until something is ticked", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const first = await screen.findByRole("row", { name: /112394521951/ })

    expect(screen.queryByText(/已选/)).not.toBeInTheDocument()
    await user.click(within(first).getByRole("checkbox"))
    expect(await screen.findByText(/已选 1 台/)).toBeInTheDocument()
  })

  // The developer's own complaint was how many clicks one device cost. Ticking
  // it in order to untick it afterwards was two of them.
  it("acts on one device without ticking it, and without opening it", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521951/ })

    expect(within(row).getByRole("checkbox")).not.toBeChecked()
    await user.click(within(row).getByRole("button", { name: "打印这一台的标签" }))

    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    // The button sits inside the row's own click target: without
    // stopPropagation this would also have opened the device behind it.
    // (The row itself is aria-hidden by now -- the dialog covers it -- which is
    // why what it looked like beforehand is asserted beforehand.)
    expect(navigate).not.toHaveBeenCalled()
  })

  // Icon buttons with no accessible name are buttons a keyboard user cannot
  // tell apart, and there are three of them on every row.
  it("names every row action", async () => {
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521951/ })

    for (const name of ["打印这一台的标签", "变更这一台的状态", "查看这一台的详情"]) {
      expect(within(row).getByRole("button", { name })).toBeInTheDocument()
    }
  })
  // One right-click cannot mean two things. The row menu acts on the device
  // under the cursor and the bulk bar acts on whatever is ticked; with a
  // selection standing, right-clicking a ticked row and getting an action for
  // only that row is the kind of thing you find out about afterwards. The bar
  // is on screen by then and carries the same verbs.
  it("stops offering the single-device menu once anything is selected", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    const row = await screen.findByRole("row", { name: /112394521951/ })

    const menu = await openMenu(user, row)
    expect(within(menu).getAllByRole("menuitem").length).toBeGreaterThan(0)
    await user.keyboard("{Escape}")

    await user.click(within(row).getByRole("checkbox"))
    await user.pointer({ target: row, keys: "[MouseRight]" })
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })
})

/**
 * Importing opens from where the devices are.
 *
 * It was a page on the navigation bar, which put a rare job beside the eleven
 * things people do daily. It is an act, not a place: you are looking at this
 * list when a spreadsheet of new devices arrives.
 */
describe("导入的入口", () => {
  it("资产页有导入按钮，点开是对话框", async () => {
    const user = userEvent.setup()
    renderWithProviders(<Assets />)
    await user.click(await screen.findByRole("button", { name: "批量导入" }))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
  })

  it("没有 import 权限时按钮禁用并说明缺什么", async () => {
    renderWithProviders(<Assets />, { permissions: [] })
    const b = await screen.findByRole("button", { name: "批量导入" })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute("title", expect.stringContaining("导入"))
  })
})
