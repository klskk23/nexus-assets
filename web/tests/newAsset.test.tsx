import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { NewAssetDialog } from "@/features/assets/NewAssetDialog"
import { renderWithProviders } from "@/test/renderWithProviders"
import { ApiError } from "@/lib/api"
import { statusRoute } from "./fixtures/statuses"
import { chooseByLabel } from "@/test/choose"

const toastSuccess = vi.fn()
vi.mock("sonner", async () => {
  const actual = await vi.importActual<typeof import("sonner")>("sonner")
  return {
    ...actual,
    toast: Object.assign(vi.fn(), { ...actual.toast, success: (m: string) => toastSuccess(m) }),
  }
})

const navigate = vi.fn()
vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router")
  return { ...actual, useNavigate: () => navigate }
})

const get = vi.fn()
const post = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return {
    ...actual,
    api: { get: (p: string) => get(p), post: (p: string, b: unknown) => post(p, b), patch: vi.fn(), del: vi.fn() },
  }
})

const categories = [
  { id: "rt", code: "RT", name: "SDWAN 路由器", parent_id: null, path: "/rt/", display_key: "" },
]
const schema = {
  category: categories[0],
  fields: [
    { id: "f1", key: "mac", label: "基准 MAC", type: "mac", options: {}, is_unique: true, required: true, sort: 10 },
  ],
}
const withLocation = [
  { id: "loc", type: "location", name: "上海仓库", parent_id: null, note: "", is_default_stock: true },
  { id: "loc2", type: "location", name: "北京仓库", parent_id: null, note: "", is_default_stock: false },
]
const me = { id: "u1", email: "a@example.com", name: "管理员", auth_type: "local", status: "active" }
const users = [
  me,
  { id: "u2", email: "z@example.com", name: "张三", auth_type: "local", status: "active" },
  { id: "u3", email: "g@example.com", name: "离职的", auth_type: "local", status: "disabled" },
]

function route(path: string, holders: unknown[] = withLocation) {
  const st = statusRoute(path)
  if (st) return st

  if (path === "/categories") return Promise.resolve(categories)
  if (path === "/holders") return Promise.resolve(holders)
  if (path === "/users") return Promise.resolve(users)
  if (path === "/me") return Promise.resolve(me)
  if (path === "/models") return Promise.resolve([])
  if (path.includes("/schema")) return Promise.resolve(schema)
  return Promise.resolve([])
}

beforeEach(() => {
  // Recording a device needs somebody signed in: they are the default owner.
  localStorage.setItem("nexus.token", "t")
  navigate.mockReset()
  get.mockReset().mockImplementation((p: string) => route(p))
  post.mockReset().mockResolvedValue({ id: "a1", display_name: "112394521950" })
})

describe("NewAssetDialog", () => {
  it("removes a withdrawn input after schema refresh and never submits its stale draft value", async () => {
    const user = userEvent.setup()
    const { client } = renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await user.type(await screen.findByRole("textbox", { name: /基准 MAC/ }), "001A2B3C4D5E")
    get.mockImplementation((p: string) => p.includes("/schema") ? Promise.resolve({ ...schema, fields: [] }) : route(p))
    await act(async () => { await client.invalidateQueries({ queryKey: ["schema"] }) })
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /基准 MAC/ })).not.toBeInTheDocument())
    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(post).toHaveBeenCalledWith("/assets", expect.objectContaining({ attrs: {} })))
  })
  // The status used to be inferred from whether a location had been picked,
  // and the picker started empty -- so recording a device that was sitting in
  // the warehouse produced "已签出" and never said so.
  it("starts in stock, at the default stock point", async () => {
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )
    expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库")
  })

  it("records the chosen status and holder", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )

    await chooseByLabel(user, "持有方", /北京仓库/)
    await chooseByLabel(user, "负责人", "张三")
    await user.type(await screen.findByLabelText(/基准 MAC/), "001A2B3C4D5E")
    await user.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/assets",
        expect.objectContaining({
          category_id: "rt",
          status: "in_stock",
          holder_type: "entity",
          holder_id: "loc2",
          owner_id: "u2",
        }),
      ),
    )
  })

  // Handing a device to a person answers "who is responsible" by itself, so
  // the question is not asked -- and the answer sent is that person.
  // A note is worth most at the moment a device is recorded -- "arrived with a
  // dented case" is written then or never.
  it("takes a note while the device is being recorded", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )

    await user.type(await screen.findByLabelText(/基准 MAC/), "001A2B3C4D5E")
    await user.type(screen.getByLabelText("备注"), "到货时外壳有凹痕")
    await user.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/assets",
        expect.objectContaining({ note: "到货时外壳有凹痕" }),
      ),
    )
  })

  it("asks for no owner when a person is holding it", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库"),
    )
    expect(screen.getByRole("combobox", { name: "负责人" })).toBeInTheDocument()

    await chooseByLabel(user, "持有方", "张三")
    expect(screen.queryByRole("combobox", { name: "负责人" })).not.toBeInTheDocument()

    await user.type(await screen.findByLabelText(/基准 MAC/), "001A2B3C4D5E")
    await user.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/assets",
        expect.objectContaining({ holder_type: "user", holder_id: "u2", owner_id: "u2" }),
      ),
    )
  })

  // A disabled account can neither hold a device nor be answerable for one.
  it("offers only active accounts", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库"),
    )

    await user.click(screen.getByRole("combobox", { name: "持有方" }))
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent)
    expect(names).toContain("张三")
    expect(names).not.toContain("离职的")
  })

  it("lets the status be something other than in stock", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )

    await chooseByLabel(user, "状态", "维修中")
    await user.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/assets", expect.objectContaining({ status: "in_repair" })),
    )
  })

  // No status constrains the kind of holder any more, so everything on file is
  // on offer -- a device can start out in a company's custody or in a person's.
  it("offers every holder and every account, whatever the status", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )

    await user.click(screen.getByRole("combobox", { name: "持有方" }))
    const options = await screen.findAllByRole("option")
    for (const o of options) {
      expect(o).not.toHaveAttribute("aria-disabled", "true")
    }
    const names = options.map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(["北京仓库", "管理员", "张三"]))
  })

  // A fresh install has no holders at all, and the first device still has to
  // be recordable -- held by the person recording it.
  it("falls back to the account when no holder exists yet", async () => {
    get.mockImplementation((p: string) => route(p, []))
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)

    // In stock is still the default: the status no longer cares where it sits,
    // so an install with no holders at all still records its first device.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "状态" })).toHaveTextContent("在库"),
    )
    // Awaited, not asserted straight away: who is signed in arrives from /me
    // on its own schedule, and the fallback lands when it does. Reading it in
    // the same tick passed on a fast machine and failed on CI.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("管理员"),
    )
  })

  it("goes to the new device after recording it", async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={onOpenChange} initialCategoryID="rt" />)
    await screen.findByLabelText(/基准 MAC/)

    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/assets/a1"))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("cannot be submitted without a category", async () => {
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)
    await screen.findByRole("combobox", { name: "类别" })
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled()
  })
})

// A model's field reaches the form because the form asks about the model.
//
// It used to arrive on the category's schema, which is what made attaching a
// model to a category change that category. 026 severed that, so the entry
// form has to name the model it has chosen -- and this mock answers the way
// the server does, category-only until asked about a device. Mocking the old
// contract is how this test stayed green while the form stopped working.
describe("fields that belong to a model", () => {
  const models = [
    { id: "m-dell", name: "Latitude 5420", vendor_name: "Dell", category_ids: ["rt"], attr_defaults: {} },
    { id: "m-lenovo", name: "ThinkPad T14", vendor_name: "Lenovo", category_ids: ["rt"], attr_defaults: {} },
  ]
  const serviceTag = {
    id: "f2", key: "servicetag", label: "ServiceTag", type: "text",
    options: {}, is_unique: false, required: false, sort: 20,
    model_ids: ["m-dell"],
  }

  beforeEach(() => {
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/models") return Promise.resolve(models)
      if (p.includes("/schema")) {
        const asked = new URL(p, "http://x").searchParams.get("model_id")
        return Promise.resolve({
          category: categories[0],
          fields: asked === "m-dell" ? [...schema.fields, serviceTag] : schema.fields,
        })
      }
      return route(p)
    })
  })

  it("shows the field only while a model it belongs to is chosen", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)
    await chooseByLabel(user, "类别", "SDWAN 路由器")

    // No model yet: a field belonging to some models belongs to no device.
    expect(await screen.findByLabelText(/基准 MAC/)).toBeInTheDocument()
    expect(screen.queryByLabelText("ServiceTag")).not.toBeInTheDocument()

    await chooseByLabel(user, "设备型号", "Dell Latitude 5420")
    expect(await screen.findByLabelText("ServiceTag")).toBeInTheDocument()

    await chooseByLabel(user, "设备型号", "Lenovo ThinkPad T14")
    await waitFor(() =>
      expect(screen.queryByLabelText("ServiceTag")).not.toBeInTheDocument(),
    )
  })
})

/**
 * The form asks the server about the device, not about the category.
 *
 * 026 stopped a category's schema carrying its models' fields, and for a while
 * the frontend went on asking the old question -- so a model's fields simply
 * stopped appearing, in the entry form and in the asset editor both. Nothing
 * failed: the mocks in these tests answered the way the server used to.
 *
 * Pinned on the request rather than on the rendering, because the rendering
 * was right the whole time; it was being handed the wrong answer.
 */
describe("表单问的是这台设备", () => {
  it("选了型号之后，schema 请求带上 model_id", async () => {
    const user = userEvent.setup()
    get.mockReset().mockImplementation((p: string) => {
      if (p === "/models") {
        return Promise.resolve([
          { id: "m-dell", name: "Latitude 5420", vendor_name: "Dell", category_ids: ["rt"], attr_defaults: {} },
        ])
      }
      if (p.includes("/schema")) return Promise.resolve({ category: categories[0], fields: schema.fields })
      return route(p)
    })
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} />)
    await chooseByLabel(user, "类别", "SDWAN 路由器")
    await chooseByLabel(user, "设备型号", "Dell Latitude 5420")

    await waitFor(() =>
      expect(
        get.mock.calls.map((c) => c[0] as string).some((p) => p.includes("model_id=m-dell")),
      ).toBe(true),
    )
  })
})

// 034: a holder that does not exist yet is made from the entry form, without
// losing what has already been filled in.
describe("making a holder while recording a device", () => {
  async function openHolderSearch(user: ReturnType<typeof userEvent.setup>) {
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库"),
    )
    await user.click(screen.getByRole("combobox", { name: "持有方" }))
  }

  it("offers the typed name, prefills it, and selects what was made", async () => {
    const user = userEvent.setup()
    // The server's list includes what it just made, as the refetch will see.
    const holders: unknown[] = [...withLocation]
    get.mockImplementation((p: string) => route(p, holders))
    post.mockImplementation((p: string, b: { name?: string }) => {
      if (p !== "/holders") return Promise.resolve({ id: "a1", display_name: "112394521950" })
      const made = { id: "loc3", type: "location", name: b.name, parent_id: null, note: "", is_default_stock: false }
      holders.push(made)
      return Promise.resolve(made)
    })
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await user.type(await screen.findByRole("textbox", { name: /基准 MAC/ }), "001A2B3C4D5E")
    await user.type(screen.getByLabelText("备注"), "机房搬迁后的第一台")

    await openHolderSearch(user)
    await user.type(screen.getByPlaceholderText("选择"), "三楼机房")
    await user.click(await screen.findByRole("option", { name: "新建持有方「三楼机房」…" }))

    const create = await screen.findByRole("dialog", { name: "新建持有方" })
    expect(screen.getByLabelText("名称")).toHaveValue("三楼机房")
    await user.click(within(create).getByRole("button", { name: "新建持有方" }))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/holders", expect.objectContaining({ name: "三楼机房" })),
    )
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("三楼机房"),
    )
    // What was typed before is still there.
    expect(screen.getByLabelText("备注")).toHaveValue("机房搬迁后的第一台")
    expect(screen.getByRole("textbox", { name: /基准 MAC/ })).toHaveValue("001A2B3C4D5E")

    await user.click(screen.getByRole("button", { name: "保存" }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/assets",
        expect.objectContaining({ holder_type: "entity", holder_id: "loc3" }),
      ),
    )
  })

  it("does not offer to make one that already exists by that name", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await openHolderSearch(user)
    await user.type(screen.getByPlaceholderText("选择"), "北京仓库")
    expect(await screen.findByRole("option", { name: "新建持有方…" })).toBeInTheDocument()
    expect(screen.queryByRole("option", { name: /新建持有方「北京仓库」/ })).not.toBeInTheDocument()
  })

  it("is offered but disabled, saying why, without holder.create", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />, {
      permissions: ["asset.create"],
    })
    await openHolderSearch(user)
    const row = await screen.findByRole("option", { name: "新建持有方…" })
    expect(row).toHaveAttribute("aria-disabled", "true")
    expect(row.getAttribute("title")).toContain("新增持有方")
  })
})

// 034 decisions 272-279: recording one device after another without closing
// the form, keeping what the next one shares.
describe("continuous entry", () => {
  const withFirmware = {
    ...schema,
    fields: [
      ...schema.fields,
      { id: "f2", key: "firmware", label: "固件版本", type: "text", options: {}, is_unique: false, required: false, sort: 20 },
    ],
  }
  beforeEach(() => {
    toastSuccess.mockReset()
    get.mockImplementation((p: string) => (p.includes("/schema") ? Promise.resolve(withFirmware) : route(p)))
  })

  async function fillFirst(user: ReturnType<typeof userEvent.setup>) {
    await user.type(await screen.findByRole("textbox", { name: /基准 MAC/ }), "001A2B3C4D5E")
    await user.type(screen.getByRole("textbox", { name: /固件版本/ }), "2.1.3")
    await user.type(screen.getByLabelText("备注"), "第一台的划痕")
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库"),
    )
  }

  it("saves, stays, keeps what the next device shares and marks it", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderWithProviders(<NewAssetDialog open onOpenChange={onOpenChange} initialCategoryID="rt" />)
    await fillFirst(user)

    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post).toHaveBeenCalledWith("/assets", expect.objectContaining({ note: "第一台的划痕" }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("已保存 112394521950"))
    expect(await screen.findByRole("button", { name: "本次已录入 1 台" })).toBeInTheDocument()
    expect(navigate).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)

    // Cleared: the unique number and the note; the cursor is on the number.
    const mac = screen.getByRole("textbox", { name: /基准 MAC/ })
    expect(mac).toHaveValue("")
    await waitFor(() => expect(mac).toHaveFocus())
    expect(screen.getByLabelText("备注")).toHaveValue("")
    // Kept: the category, the holder, and the non-unique value -- marked.
    expect(screen.getByRole("combobox", { name: "类别" })).toHaveTextContent("SDWAN 路由器")
    expect(screen.getByRole("combobox", { name: "持有方" })).toHaveTextContent("上海仓库")
    const firmware = screen.getByRole("textbox", { name: /固件版本/ })
    expect(firmware).toHaveValue("2.1.3")
    const firmwareField = firmware.closest("[data-slot=field]") as HTMLElement
    expect(within(firmwareField).getByText("沿用上一台")).toBeInTheDocument()

    // Changed, and it is this device's own value now.
    await user.clear(firmware)
    await user.type(firmware, "2.2.0")
    expect(within(firmwareField).queryByText("沿用上一台")).not.toBeInTheDocument()

    await user.type(mac, "001A2B3C4D5F")
    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post).toHaveBeenLastCalledWith(
      "/assets",
      expect.objectContaining({
        attrs: expect.objectContaining({ mac: "001A2B3C4D5F", firmware: "2.2.0" }),
        note: "",
      }),
    )
    expect(await screen.findByRole("button", { name: "本次已录入 2 台" })).toBeInTheDocument()
  })

  it("lists what was added as links into new tabs", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await fillFirst(user)
    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    await user.click(await screen.findByRole("button", { name: "本次已录入 1 台" }))
    const link = await screen.findByRole("link", { name: "112394521950" })
    expect(link).toHaveAttribute("href", "/assets/a1")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("saves and stays on Ctrl+Enter, and not on a bare Enter", async () => {
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await fillFirst(user)
    const mac = screen.getByRole("textbox", { name: /基准 MAC/ })
    mac.focus()
    await user.keyboard("{Enter}")
    expect(post).not.toHaveBeenCalled()

    await user.keyboard("{Control>}{Enter}{/Control}")
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole("button", { name: "本次已录入 1 台" })).toBeInTheDocument()

    await user.type(mac, "001A2B3C4D60")
    fireEvent.keyDown(mac, { key: "Enter", metaKey: true })
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  })

  it("asks before closing only when something was typed for the next one", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderWithProviders(<NewAssetDialog open onOpenChange={onOpenChange} initialCategoryID="rt" />)
    await fillFirst(user)
    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    await screen.findByRole("button", { name: "本次已录入 1 台" })

    await user.type(screen.getByRole("textbox", { name: /基准 MAC/ }), "001A2B3C4D61")
    await user.click(screen.getByRole("button", { name: "取消" }))
    const confirm = await screen.findByRole("alertdialog", { name: "这一台还没保存" })
    expect(confirm).toHaveTextContent("本次已录入的 1 台不受影响")
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    await user.click(within(confirm).getByRole("button", { name: "关闭" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("closes straight away when only carried values are there", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderWithProviders(<NewAssetDialog open onOpenChange={onOpenChange} initialCategoryID="rt" />)
    await fillFirst(user)
    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    await screen.findByRole("button", { name: "本次已录入 1 台" })
    await user.click(screen.getByRole("button", { name: "取消" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
  })

  it("keeps the form and the count as they were when a save is refused", async () => {
    post.mockRejectedValueOnce(
      new ApiError(409, "unique_conflict", "保存失败", { mac: "这个 MAC 已经在另一台设备上" }),
    )
    const user = userEvent.setup()
    renderWithProviders(<NewAssetDialog open onOpenChange={vi.fn()} initialCategoryID="rt" />)
    await fillFirst(user)
    await user.click(screen.getByRole("button", { name: "保存并录入下一台" }))
    expect(await screen.findByText("这个 MAC 已经在另一台设备上")).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: /基准 MAC/ })).toHaveValue("001A2B3C4D5E")
    expect(screen.getByLabelText("备注")).toHaveValue("第一台的划痕")
    expect(screen.queryByRole("button", { name: /本次已录入/ })).not.toBeInTheDocument()
  })
})
