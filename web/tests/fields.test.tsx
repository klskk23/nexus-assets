import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { Fields } from "@/routes/Fields"
import { listed } from "@/test/listing"
import { renderWithProviders } from "@/test/renderWithProviders"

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

const fields = [
  {
    id: "f1", key: "mac", label: "基准 MAC", type: "mac", options: {}, is_unique: true,
    category_ids: ["net"], model_ids: [], vendor_ids: [],
  },
  { id: "f2", key: "firmware", label: "固件版本", type: "text", options: {}, is_unique: false },
  { id: "f3", key: "tunnels", label: "隧道数", type: "number", options: {}, is_unique: false },
]

// f1 is in both groups on purpose: many-to-many is the shape of
// field_group_members, and it is what the tree has to survive.
const groups = [
  { id: "g-net", name: "网络参数", field_ids: ["f1", "f2"] },
  { id: "g-common", name: "通用", field_ids: ["f1"] },
]

const categories = [
  { id: "net", code: "NET", name: "网络设备", parent_id: null, path: "/net/", display_key: "" },
]
const productModels = [
  { id: "m1", category_ids: ["net"], name: "Latitude 5420", vendor_id: "v-lenovo", vendor_name: "Dell", attr_defaults: {} },
]
const vendors = [{ id: "v-dell", name: "Dell", model_count: 1 }]

function route(p: string) {
  if (p.startsWith("/field-groups")) return Promise.resolve(listed(groups, p))
  if (p === "/categories") return Promise.resolve(categories)
  if (p === "/models") return Promise.resolve(productModels)
  if (p === "/vendors") return Promise.resolve(vendors)
  if (p.startsWith("/fields")) {
    return Promise.resolve({ items: fields, total: fields.length, offset: 0, limit: 500 })
  }
  return Promise.resolve([])
}

beforeEach(() => {
  get.mockReset().mockImplementation(route)
  post.mockReset().mockResolvedValue({})
  patch.mockReset().mockResolvedValue({})
  del.mockReset().mockResolvedValue(undefined)
})

function openAt(id?: string, opts: Record<string, unknown> = {}) {
  return renderWithProviders(<Fields />, {
    route: id ? `/fields/${id}` : "/fields",
    path: ["/fields", "/fields/:id"],
    ...opts,
  })
}

/**
 * Fields and their groups on one page.
 *
 * A field belongs to any number of groups, so it appears under each of them.
 * The repetition is allowed to show because selection carries the information
 * back -- the address names the field, not the row, so every copy lights up and
 * the reader sees that it sits in two groups.
 */
describe("字段页的树", () => {
  it("refetches effective schemas after creating a group with bindings", async () => {
    let changed = false
    get.mockImplementation((p: string) => p === "/observe-schema" ? Promise.resolve({ value: changed ? "新字段集" : "旧字段集" }) : route(p))
    post.mockImplementation(async () => { changed = true; return {} })
    function Observer() { const query = useQuery({ queryKey: ["category-schema", "net"], queryFn: () => api.get<{ value: string }>("/observe-schema") }); return <output>{query.data?.value}</output> }
    const user = userEvent.setup()
    renderWithProviders(<><Fields /><Observer /></>)
    await screen.findByText("旧字段集")
    await user.click(screen.getByRole("button", { name: "新建字段组" }))
    await user.type(screen.getByRole("textbox", { name: "组名" }), "新组")
    await user.click(screen.getByRole("checkbox", { name: "网络设备" }))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "新建字段组" }))
    expect(await screen.findByText("新字段集")).toBeInTheDocument()
  })
  it("组是父节点，未分组的在一个标题下", async () => {
    openAt()
    await screen.findByRole("link", { name: /网络参数/ })
    expect(screen.getByText("未分组")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /隧道数/ })).toBeInTheDocument()
  })

  it("属于两个组的字段在树上出现两次，且同时高亮", async () => {
    openAt("f1")
    const copies = await screen.findAllByRole("link", { name: /基准 MAC/ })
    expect(copies).toHaveLength(2)
    for (const c of copies) expect(c).toHaveAttribute("aria-current", "true")
  })

  // Flattening removes the groups, and with them the only thing the repeat was
  // carrying.
  it("搜索之后只出现一次", async () => {
    const user = userEvent.setup()
    openAt()
    await screen.findByRole("link", { name: /网络参数/ })
    await user.type(screen.getByLabelText(/名称|键/), "MAC")
    await waitFor(() =>
      expect(screen.getAllByRole("link", { name: /基准 MAC/ })).toHaveLength(1),
    )
  })

  it("字段行带绑定数，0 也写出来", async () => {
    openAt()
    const mac = (await screen.findAllByRole("link", { name: /基准 MAC/ }))[0]
    expect(mac).toHaveTextContent("1")
    expect(screen.getByRole("link", { name: /隧道数/ })).toHaveTextContent("0")
  })

  it("选中字段是字段详情，选中组是组详情", async () => {
    const { unmount } = openAt("f1")
    expect(await screen.findByRole("heading", { name: "基准 MAC" })).toBeInTheDocument()
    // Where it is bound, which used to need the edit dialog.
    expect(screen.getByText("网络设备")).toBeInTheDocument()
    unmount()

    openAt("g-net")
    expect(await screen.findByRole("heading", { name: "网络参数" })).toBeInTheDocument()
    expect(screen.getByRole("row", { name: /固件版本/ })).toBeInTheDocument()
  })

  it("新建字段与新建组是两个按钮", async () => {
    const user = userEvent.setup()
    openAt()
    await screen.findByRole("link", { name: /网络参数/ })

    await user.click(screen.getByRole("button", { name: /新建字段组/ }))
    const dialog = await screen.findByRole("dialog")
    await user.type(within(dialog).getByLabelText("组名"), "采购")
    await user.click(within(dialog).getByRole("button", { name: "新建字段组" }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/field-groups",
        expect.objectContaining({ name: "采购", field_ids: [] }),
      ),
    )
  })

  it("没有 schema.manage 时两个新建都禁用并说明", async () => {
    openAt(undefined, { permissions: [] })
    await screen.findByRole("link", { name: /网络参数/ })
    for (const name of [/新建字段$/, /新建字段组/]) {
      const b = screen.getByRole("button", { name })
      expect(b).toBeDisabled()
      expect(b).toHaveAttribute("title", expect.stringContaining("管理类别与字段"))
    }
  })

  it("右栏没有破坏性动作", async () => {
    openAt("f1")
    await screen.findByRole("heading", { name: "基准 MAC" })
    expect(screen.queryByRole("button", { name: /删除/ })).not.toBeInTheDocument()
  })
})

/*
 * Whether the asset search can find a device by this field.
 *
 * The pane has to print the **effective** answer, not the stored flag:
 * `Findable()` on the server is `Searchable || IsUnique`, and the field form
 * ticks the box and locks it for a unique field. Reading the raw flag would
 * put 否 on a field the search does find -- the worst kind of wrong, because
 * the reader would go looking for why their search is broken.
 */
describe("字段详情里的可搜索", () => {
  const searchable = [
    { ...fields[0], searchable: false }, // 唯一，开关为假 —— 仍然可搜
    { ...fields[1], searchable: true },
    { ...fields[2], searchable: false },
  ]

  beforeEach(() => {
    get.mockImplementation((p: string) =>
      p.startsWith("/fields")
        ? Promise.resolve({ items: searchable, total: searchable.length, offset: 0, limit: 500 })
        : route(p),
    )
  })

  it("自己勾了就写「是」", async () => {
    openAt("f2")
    const label = await screen.findByText("可搜索")
    expect(label.parentElement).toHaveTextContent("是")
  })

  it("没勾就写「否」", async () => {
    openAt("f3")
    const label = await screen.findByText("可搜索")
    expect(label.parentElement).toHaveTextContent("否")
  })

  /*
   * The one worth having. A unique field is findable whatever its own switch
   * says, and the pane says which of the two it is -- somebody who drops
   * uniqueness on this field would otherwise watch it quietly stop being
   * findable with nothing on screen having warned them.
   */
  it("唯一字段即使开关为假，也写「是（唯一字段自带）」", async () => {
    openAt("f1")
    const label = await screen.findByText("可搜索")
    expect(label.parentElement).toHaveTextContent("是（唯一字段自带）")
  })
})

// Deleting the open field used to leave the page on its address, so the right
// pane said 「找不到这一项」 about something the user had just removed on
// purpose. The address goes back to the list instead.
describe("删除当前打开的字段", () => {
  it("回到字段列表，不停在已删除的地址上", async () => {
    let gone = false
    get.mockImplementation((p: string) => {
      if (p.startsWith("/fields") && gone) {
        const left = fields.filter((f) => f.id !== "f2")
        return Promise.resolve({ items: left, total: left.length, offset: 0, limit: 500 })
      }
      return route(p)
    })
    post.mockResolvedValue({ field_id: "f2", archived: 0, samples: [], requires_confirmation: false })
    del.mockImplementation(() => {
      gone = true
      return Promise.resolve(undefined)
    })
    const user = userEvent.setup()
    openAt("f2")

    await user.click(await screen.findByRole("button", { name: "编辑字段" }))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "删除字段" }))
    const confirm = await screen.findByRole("alertdialog")
    await user.type(await within(confirm).findByRole("textbox"), "firmware")
    await user.click(within(confirm).getByRole("button", { name: "删除字段" }))

    await waitFor(() => expect(del).toHaveBeenCalledWith("/fields/f2"))
    // The front door: the first entry of the rail, which is a group.
    expect(await screen.findByRole("heading", { name: "网络参数" })).toBeInTheDocument()
    expect(screen.queryByText("找不到这一项")).not.toBeInTheDocument()
  })
})
