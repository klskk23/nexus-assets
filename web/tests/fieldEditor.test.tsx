import { beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { FieldEditor } from "@/features/fields/FieldEditor"
import { renderWithProviders } from "@/test/renderWithProviders"
import { ApiError } from "@/lib/api"
import type { FieldDefinitionRow } from "@/lib/metaTypes"
import type { FieldType } from "@/lib/types"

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
      // The body is passed on only when there is one, so a plain DELETE is
      // still asserted as just its path.
      del: (p: string, b?: unknown) => (b === undefined ? del(p) : del(p, b)),
    },
  }
})

function field(type: FieldType, over: Partial<FieldDefinitionRow> = {}): FieldDefinitionRow {
  return { id: "f1", key: "k", label: "标签", type, options: {}, is_unique: false, ...over }
}

const categories = [
  { id: "net", code: "NET", name: "网络设备", parent_id: null, path: "/net/", display_key: "" },
  { id: "rt", code: "RT", name: "SDWAN 路由器", parent_id: "net", path: "/net/rt/", display_key: "" },
  { id: "srv", code: "SRV", name: "服务器", parent_id: null, path: "/srv/", display_key: "" },
]

/** Answers the queries the editor makes; referrers stay empty by default. */
function route(p: string) {
  if (p === "/categories") return Promise.resolve(categories)
  if (p === "/fields/f1/asset-count") return Promise.resolve({ count: 4 })
  if (p.startsWith("/assets")) return Promise.resolve({ items: [], total: 4, offset: 0, limit: 1 })
  return Promise.resolve([])
}

beforeEach(() => {
  get.mockReset().mockImplementation(route)
  post.mockReset().mockResolvedValue({ affected: 0, total: 0, conflicts: [], applied: true, samples: [] })
  patch.mockReset().mockResolvedValue({})
  del.mockReset().mockResolvedValue(undefined)
})

describe("FieldEditor", () => {
  it("shows only the controls that belong to the field's type", async () => {
    const { unmount } = renderWithProviders(
      <FieldEditor field={field("text")} onClose={vi.fn()} />,
    )
    expect(screen.getByLabelText("校验正则")).toBeInTheDocument()
    expect(screen.queryByLabelText("最小值")).not.toBeInTheDocument()
    expect(screen.queryByLabelText("计算模板")).not.toBeInTheDocument()
    unmount()

    renderWithProviders(<FieldEditor field={field("number")} onClose={vi.fn()} />)
    expect(screen.getByLabelText("最小值")).toBeInTheDocument()
    expect(screen.getByLabelText("单位")).toBeInTheDocument()
    expect(screen.queryByLabelText("校验正则")).not.toBeInTheDocument()
  })

  // Saving a changed rule and recomputing what it governs used to be two
  // buttons on two pages, which is how assets ended up on rules nobody had
  // applied to them.
  it("recomputes what the rule governs when the rule is saved", async () => {
    const user = userEvent.setup()
    post.mockResolvedValue({ affected: 12, total: 40, conflicts: [], applied: true, samples: [] })
    const onClose = vi.fn()
    renderWithProviders(
      <FieldEditor
        field={field("computed", { options: { template: "hex2dec(attrs.mac)" } })}
        onClose={onClose}
      />,
    )

    await user.clear(screen.getByLabelText("表达式"))
    await user.type(screen.getByLabelText("表达式"), "attrs.mac")
    await user.click(screen.getByRole("button", { name: "保存" }))

    // The save waits on the answer rather than happening behind the question.
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "保存并重算" }))
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/fields/f1", {
        label: "标签",
        options: { template: "attrs.mac" },
        required: false,
        // Editable after the fact since 026: whether a value is worth finding
        // is learned by using the system, not decided when the field is made.
        searchable: false,
      }),
    )
    expect(post).toHaveBeenCalledWith("/fields/f1/recompute?dry_run=false", {})
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it("saves nothing when the recompute is declined", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor
        field={field("computed", { options: { template: "hex2dec(attrs.mac)" } })}
        onClose={vi.fn()}
      />,
    )

    await user.type(screen.getByLabelText("表达式"), " + \"x\"")
    await user.click(screen.getByRole("button", { name: "保存" }))
    await user.click(await screen.findByRole("button", { name: "取消" }))

    expect(patch).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  // Half the fleet on the new rule and half on the old is the state this whole
  // flow exists to prevent, so a collision undoes the rule as well.
  it("puts the rule back when the recompute would collide", async () => {
    const user = userEvent.setup()
    post.mockResolvedValue({
      affected: 3,
      total: 3,
      conflicts: [{ key: "sn", value: "RT", assets: ["112394521950", "112394521951"] }],
      applied: false,
      samples: [],
    })
    const onClose = vi.fn()
    renderWithProviders(
      <FieldEditor
        field={field("computed", { options: { template: "hex2dec(attrs.mac)" } })}
        onClose={onClose}
      />,
    )

    await user.clear(screen.getByLabelText("表达式"))
    await user.type(screen.getByLabelText("表达式"), "category.code")
    await user.click(screen.getByRole("button", { name: "保存" }))
    await user.click(await screen.findByRole("button", { name: "保存并重算" }))

    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith("/fields/f1", {
        options: { template: "hex2dec(attrs.mac)" },
      }),
    )
    expect(screen.getByText(/已放弃保存/)).toBeInTheDocument()
    expect(screen.getByText("sn = RT：112394521950、112394521951")).toBeInTheDocument()
    // The dialog stays open on the rule that was refused, not on a blank page.
    expect(onClose).not.toHaveBeenCalled()
  })

  // Renaming a computed field changes no stored value, so it must not drag a
  // fleet-wide recompute behind it.
  it("asks nothing when only the label changed", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor
        field={field("computed", { options: { template: "hex2dec(attrs.mac)" } })}
        onClose={vi.fn()}
      />,
    )

    await user.type(screen.getByLabelText("显示名"), "2")
    await user.click(screen.getByRole("button", { name: "保存" }))

    await waitFor(() => expect(patch).toHaveBeenCalled())
    expect(post).not.toHaveBeenCalled()
  })

  it("offers a template box for a computed field", () => {
    renderWithProviders(
      <FieldEditor
        field={field("computed", { options: { template: "hex2dec(attrs.mac)" } })}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByLabelText("表达式")).toHaveValue("hex2dec(attrs.mac)")
  })

  it("lists what reads the field before anyone tries to remove it", async () => {
    get.mockResolvedValue([{ kind: "field", id: "sn", label: "设备编号" }])
    renderWithProviders(<FieldEditor field={field("mac")} onClose={vi.fn()} />)
    expect(await screen.findByText(/设备编号/)).toBeInTheDocument()
  })

  // Configuration standing in the way: the fix is to edit that configuration,
  // so the refusal names it. The preview refuses in the same words the delete
  // would, so it is asked before anything is typed.
  it("surfaces the referrer list when deletion is refused by configuration", async () => {
    post.mockRejectedValue(
      new ApiError(
        409,
        "reference_blocked",
        "表达式键「设备编号」正在引用「基准 MAC」，请先修改它们",
        undefined,
        [{ kind: "field", id: "sn", label: "设备编号" }],
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("mac", { label: "基准 MAC" })} onClose={vi.fn()} />)

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(await within(dialog).findByText(/表达式键/)).toBeInTheDocument()
    expect(within(dialog).getByText("设备编号")).toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "删除字段" })).not.toBeInTheDocument()
    expect(post).toHaveBeenCalledWith("/fields/f1/delete-preview", {})
    expect(del).not.toHaveBeenCalled()
  })

  // Data standing in the way: editing configuration will not help, so the
  // refusal names the devices -- each one a way to go and look.
  it("lists the blocking devices when assets still carry a value", async () => {
    post.mockRejectedValue(
      new ApiError(
        409,
        "reference_blocked",
        "仍有 2 台设备填写了「基准 MAC」。要下线它，请改为从类别上解绑",
        undefined,
        undefined,
        [
          { asset_id: "a1", name: "112394521950" },
          { asset_id: "a2", name: "112394521951" },
        ],
        2,
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("mac", { label: "基准 MAC" })} onClose={vi.fn()} />)

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(await within(dialog).findByText(/解绑/)).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: "112394521950" })).toHaveAttribute("href", "/assets/a1")
    expect(within(dialog).getByRole("link", { name: "112394521951" })).toHaveAttribute("href", "/assets/a2")
    expect(within(dialog).queryByRole("button", { name: "删除字段" })).not.toBeInTheDocument()
    expect(del).not.toHaveBeenCalled()
  })

  it("deletes the field when nothing stands in the way", async () => {
    post.mockResolvedValue({ field_id: "spare", archived: 0, samples: [], requires_confirmation: false })
    del.mockResolvedValue(undefined)
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("text", { id: "spare", label: "备用" })} onClose={onClose} />,
    )

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")
    // Deleting an item is irreversible, so it asks for the key first -- the
    // same bar every other destructive action in the app sets.
    await user.type(await within(dialog).findByRole("textbox"), "k")
    await user.click(within(dialog).getByRole("button", { name: "删除字段" }))

    await waitFor(() => expect(del).toHaveBeenCalledWith("/fields/spare"))
    expect(onClose).toHaveBeenCalled()
  })

  // docs/rules/web-tables.md: a phrase that must be typed can be copied in one
  // press. The delete dialog of 033 phase 1 replaced ConfirmDialog for fields
  // and left its copy button behind.
  it("lets the key be copied rather than retyped", async () => {
    post.mockResolvedValue({ field_id: "spare", archived: 0, samples: [], requires_confirmation: false })
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    renderWithProviders(<FieldEditor field={field("text", { id: "spare", label: "备用" })} onClose={vi.fn()} />)

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(await within(dialog).findByRole("button", { name: "复制待输入的内容" }))
    expect(writeText).toHaveBeenCalledWith("k")
    expect(await within(dialog).findByText("已复制")).toBeInTheDocument()
  })
})

// The developer's bug (032 decision 241): a computed field that once reached
// devices and was then unbound could never be deleted -- the refusal pointed at
// unbinding, which had already been done. The values left behind are archived,
// and deleting the field now takes them with it, once that has been shown.
describe("deleting a field that left archived values behind", () => {
  const preview = (token: string) => ({
    field_id: "f1",
    archived: 2,
    samples: [
      { asset_id: "a1", name: "112394521950", value: "RT-0042" },
      { asset_id: "a2", name: "112394521951", value: "RT-0043" },
    ],
    requires_confirmation: true,
    confirmation_token: token,
  })

  it("shows what goes with it, then deletes with the confirmation", async () => {
    post.mockResolvedValue(preview("tok-1"))
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("computed", { label: "旧编号" })} onClose={onClose} />,
    )

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(await within(dialog).findByText(/2 台设备/)).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: /112394521950/ })).toHaveAttribute("href", "/assets/a1")
    expect(within(dialog).getByText(/RT-0042/)).toBeInTheDocument()
    expect(within(dialog).getByText(/审计/)).toBeInTheDocument()

    const confirm = within(dialog).getByRole("button", { name: "删除字段" })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog).getByRole("textbox"), "k")
    await user.click(confirm)

    await waitFor(() =>
      expect(del).toHaveBeenCalledWith("/fields/f1", { confirmation_token: "tok-1" }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  // Somebody wrote to one of those devices between the preview and the
  // confirmation. The server refuses the old token; the dialog asks again
  // rather than leaving the user with an error and no way forward.
  it("previews again when the impact changed in the meantime", async () => {
    post.mockResolvedValueOnce(preview("tok-1")).mockResolvedValueOnce(preview("tok-2"))
    del
      .mockRejectedValueOnce(new ApiError(409, "impact_stale", "影响范围已变化，请重新预览"))
      .mockResolvedValueOnce(undefined)
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("computed")} onClose={onClose} />)

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.type(await within(dialog).findByRole("textbox"), "k")
    await user.click(within(dialog).getByRole("button", { name: "删除字段" }))

    expect(await within(dialog).findByText(/影响范围变了/)).toBeInTheDocument()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(onClose).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole("button", { name: "删除字段" }))
    await waitFor(() =>
      expect(del).toHaveBeenLastCalledWith("/fields/f1", { confirmation_token: "tok-2" }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  // Another definition with the same key reaches these devices, so nobody can
  // say whose the values are. The server refuses; there is nothing to confirm.
  it("offers no way through when the values may belong to another field", async () => {
    post.mockRejectedValue(
      new ApiError(
        409,
        "reference_blocked",
        "有 1 台设备上的「k」可能属于另一个同名字段，无法确定归属",
        undefined,
        undefined,
        [{ asset_id: "a9", name: "255824955714153" }],
        1,
      ),
    )
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("computed")} onClose={vi.fn()} />)

    await user.click(screen.getByRole("button", { name: "删除字段" }))
    const dialog = await screen.findByRole("alertdialog")

    expect(await within(dialog).findByText(/无法确定归属/)).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: "255824955714153" })).toHaveAttribute("href", "/assets/a9")
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "删除字段" })).not.toBeInTheDocument()
    expect(del).not.toHaveBeenCalled()
  })
})

// A field belongs to categories, not the other way round: this is where that
// is decided, so the page that owns the field owns the binding.
describe("FieldEditor bindings", () => {
  // Ticking a box is the binding: the field already exists, so there is
  // nothing to defer until save. Creating is the other way round, and that is
  // the one difference between the two dialogs' use of the same form.
  it("binds the field to a category when its box is ticked", async () => {
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("text")} onClose={vi.fn()} />)

    await user.click(await screen.findByLabelText("网络设备"))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/categories/net/bindings", { field_id: "f1" }),
    )
    expect(screen.getByLabelText("网络设备")).toBeChecked()
  })

  it("warns before making it required where devices already exist", async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("text", { category_ids: ["net"] })} onClose={vi.fn()} />,
    )

    await user.click(await screen.findByLabelText("必填"))
    expect(await screen.findByText(/已有 4 台设备/)).toBeInTheDocument()
  })

  // Unticking takes the field off every device under that category, so it is
  // the one direction that asks first.
  it("asks before unticking a binding, then unbinds", async () => {
    post.mockResolvedValue({ category: categories[0], inheritance: { parent_id: null, selected_field_ids: [], candidates: { items: [], total: 0, offset: 0, limit: 20 } }, fields: [], impact: { items: [], total: 0, offset: 0, limit: 20, added_count: 0, removed_count: 0, source_changed_count: 0, category_count: 0, asset_count: 0 }, issues: { items: [], total: 0, offset: 0, limit: 20 }, requires_confirmation: false, confirmation_token: "" })
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("text", { category_ids: ["net"] })} onClose={vi.fn()} />,
    )

    await user.click(await screen.findByLabelText("网络设备"))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "解绑" }))

    await waitFor(() => expect(del).toHaveBeenCalledWith("/categories/net/bindings/f1", expect.anything()))
    await waitFor(() => expect(screen.getByLabelText("网络设备")).not.toBeChecked())
  })

  // The refusal has to land in the dialog: the page behind it is covered.
  it("shows a refused binding inside the dialog", async () => {
    post.mockRejectedValue(
      new ApiError(409, "unique_conflict", "键名 rack 已经绑定在「服务器」上"),
    )
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("text")} onClose={vi.fn()} />)

    await user.click(await screen.findByLabelText("服务器"))
    expect(await screen.findByRole("alert")).toHaveTextContent("已经绑定在")
  })

  // Key, type and uniqueness were decided when the field was created, and the
  // values already stored were written to those decisions. Uniqueness is the
  // one worth spelling out: turning it on would have to prove nothing collides
  // and backfill a record per device.
  it("freezes key, type and uniqueness once the field exists", async () => {
    renderWithProviders(
      <FieldEditor field={field("text", { key: "rack", is_unique: true })} onClose={vi.fn()} />,
    )
    const user = userEvent.setup()
    expect(await screen.findByLabelText("键名（英文）")).toBeDisabled()
    expect(screen.getByLabelText("唯一")).toBeDisabled()
    // The reason is behind the question mark beside it, not on a line of its
    // own -- a form explains what to do, and answers "why not" when asked.
    await user.hover(screen.getAllByRole("button", { name: "这是什么" })[0])
    expect(await screen.findByText("建好后不能改")).toBeInTheDocument()
  })
})

// A field hangs on categories or on models, never both (015, decision 96).
describe("binding a field to models", () => {
  const models = [
    { id: "m-dell", name: "Latitude 5420", vendor_name: "Dell", category_ids: ["net"] },
    { id: "m-lenovo", name: "ThinkPad T14", vendor_name: "Lenovo", category_ids: ["net"] },
  ]

  function withModels(p: string) {
    if (p === "/models") return Promise.resolve(models)
    if (p === "/fields/f1/asset-count") return Promise.resolve({ count: 3 })
    return route(p)
  }

  it("binds to a model once the mode is switched", async () => {
    get.mockReset().mockImplementation(withModels)
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("text")} onClose={vi.fn()} />)

    await user.click(screen.getByRole("radio", { name: "设备" }))
    // The picker now offers models rather than categories.
    await user.click(await screen.findByLabelText("Dell Latitude 5420"))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/models/m-dell/bindings", { field_id: "f1" }),
    )
  })

  // Switching mode after something is bound would mean silently dropping it,
  // so the switch is frozen rather than destructive.
  it("freezes the mode once the field is bound to a category", async () => {
    get.mockReset().mockImplementation(withModels)
    renderWithProviders(
      <FieldEditor field={field("text", { category_ids: ["net"] })} onClose={vi.fn()} />,
    )

    expect(screen.getByRole("radio", { name: "设备" })).toBeDisabled()
    expect(screen.getByText("要换先解除现有的全部绑定")).toBeInTheDocument()
  })

  // The count a required field shows is this model's devices, not the
  // category's -- what it promises is about the devices the rule will reach.
  it("counts only that model's devices before required is ticked", async () => {
    get.mockReset().mockImplementation(withModels)
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("text", { model_ids: ["m-dell"] })} onClose={vi.fn()} />,
    )

    await user.click(await screen.findByLabelText("必填"))

    expect(await screen.findByText(/已有 3 台设备/)).toBeInTheDocument()
    await waitFor(() => expect(get).toHaveBeenCalledWith("/fields/f1/asset-count"))
  })
})


// A child inherits what its parent binds, so the same field may appear only
// once on a chain. Ticking the parent of a category that already has it used
// to be refused after the click, by a sentence naming a category the person
// had not touched -- correct, and baffling.
describe("FieldEditor chain conflicts", () => {
  beforeEach(() => {
    get.mockReset().mockImplementation(route)
    post.mockReset().mockResolvedValue({})
    patch.mockReset().mockResolvedValue({})
    del.mockReset().mockResolvedValue({})
  })

  it("will not offer a category whose descendant already has the field", async () => {
    renderWithProviders(
      <FieldEditor field={field("text", { category_ids: ["rt"] })} onClose={vi.fn()} />,
    )
    const parent = await screen.findByLabelText("网络设备")
    expect(parent).toBeDisabled()
    expect(parent).toHaveAttribute("title", expect.stringContaining("SDWAN 路由器"))
    // An unrelated tree stays available.
    expect(screen.getByLabelText("服务器")).not.toBeDisabled()
  })

  it("will not offer a child that already inherits it", async () => {
    renderWithProviders(
      <FieldEditor field={field("text", { category_ids: ["net"] })} onClose={vi.fn()} />,
    )
    const child = await screen.findByLabelText("SDWAN 路由器")
    expect(child).toBeDisabled()
    expect(child).toHaveAttribute("title", expect.stringContaining("继承"))
  })
})

// Models and vendors are the same side of the exclusion (016, decision 110),
// so both are on offer at once -- and a model whose vendor already provides
// the field is not a second choice to make.
describe("binding a field to vendors", () => {
  const vendors = [
    { id: "v-dell", name: "Dell", model_count: 1 },
    { id: "v-lenovo", name: "Lenovo", model_count: 1 },
  ]
  const models = [
    { id: "m-dell", name: "Latitude 5420", vendor_id: "v-dell", vendor_name: "Dell", category_ids: ["net"] },
    { id: "m-lenovo", name: "ThinkPad T14", vendor_id: "v-lenovo", vendor_name: "Lenovo", category_ids: ["net"] },
  ]

  function withVendors(p: string) {
    if (p === "/models") return Promise.resolve(models)
    if (p === "/vendors") return Promise.resolve(vendors)
    if (p === "/fields/f1/asset-count") return Promise.resolve({ count: 3 })
    return route(p)
  }

  it("binds to a vendor, which reaches every model it makes", async () => {
    get.mockReset().mockImplementation(withVendors)
    const user = userEvent.setup()
    renderWithProviders(<FieldEditor field={field("text")} onClose={vi.fn()} />)

    await user.click(screen.getByRole("radio", { name: "设备" }))
    await user.click(await screen.findByLabelText("Dell"))

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/vendors/v-dell/bindings", { field_id: "f1" }),
    )
  })

  // The same treatment a category whose parent has the field already gets: the
  // box is dead and says why, rather than accepting a tick that does nothing.
  it("disables a model whose vendor already provides the field, and says why", async () => {
    get.mockReset().mockImplementation(withVendors)
    const user = userEvent.setup()
    renderWithProviders(
      <FieldEditor field={field("text", { vendor_ids: ["v-dell"] })} onClose={vi.fn()} />,
    )

    const dell = await screen.findByLabelText("Dell Latitude 5420")
    expect(dell).toBeDisabled()
    expect(dell).toHaveAttribute("title", "厂商「Dell」已经提供了这个字段")
    // Another vendor's model is still a choice.
    expect(await screen.findByLabelText("Lenovo ThinkPad T14")).toBeEnabled()

    // And the vendor itself is ticked, since that is where it hangs.
    expect(screen.getByLabelText("Dell")).toBeChecked()
    await user.click(screen.getByLabelText("Lenovo"))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/vendors/v-lenovo/bindings", { field_id: "f1" }),
    )
  })

  // A vendor binding is a binding: switching sides would silently drop it.
  it("freezes the mode once the field is bound to a vendor", async () => {
    get.mockReset().mockImplementation(withVendors)
    renderWithProviders(
      <FieldEditor field={field("text", { vendor_ids: ["v-dell"] })} onClose={vi.fn()} />,
    )
    expect(await screen.findByRole("radio", { name: "类别" })).toBeDisabled()
  })
})
