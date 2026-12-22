import { beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Link, Route, Routes, useLocation, useNavigate } from "react-router"

import { Assets } from "@/routes/Assets"
import { Audit } from "@/routes/Audit"
import { Users } from "@/routes/Users"
import { renderWithProviders } from "@/test/renderWithProviders"
import { statusRoute } from "./fixtures/statuses"

/**
 * Going into a record and coming back, on a real (memory) router.
 *
 * The asset page's own test file mocks useNavigate, which is right for what
 * it tests and blind to all of this: Back, a remount from the address, and a
 * link that lands on the same page with a different query.
 *
 * 033 decisions 254 and 255; review W-1, W-2, W-4.
 */

const get = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return {
    ...actual,
    api: { get: (p: string) => get(p), post: vi.fn(), patch: vi.fn(), del: vi.fn() },
  }
})

const SN = "112394521950"
const device = {
  id: "a1",
  display_name: SN,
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
}

function route(path: string) {
  const st = statusRoute(path)
  if (st) return st
  if (path === "/categories") {
    return Promise.resolve([
      { id: "net", code: "NET", name: "网络设备", parent_id: null, path: "/net/", display_key: "" },
    ])
  }
  if (path.startsWith("/fields")) return Promise.resolve({ items: [], total: 0, offset: 0, limit: 500 })
  if (path.startsWith("/assets?")) {
    const q = new URLSearchParams(path.split("?")[1])
    const offset = Number(q.get("offset") ?? 0)
    // A unique exact hit is what a scanner produces.
    const exact = q.get("q") === SN ? { exact_match_id: "a1" } : {}
    return Promise.resolve({ items: [device], total: 500, offset, limit: Number(q.get("limit")), ...exact })
  }
  if (path.startsWith("/audit?")) {
    const q = new URLSearchParams(path.split("?")[1])
    return Promise.resolve({ items: [], total: 500, offset: Number(q.get("offset")), limit: 20 })
  }
  if (path.startsWith("/users?")) {
    const q = new URLSearchParams(path.split("?")[1])
    return Promise.resolve({ items: [], total: 500, offset: Number(q.get("offset")), limit: 20 })
  }
  if (path === "/roles") return Promise.resolve({ items: [], total: 0, offset: 0, limit: 500 })
  return Promise.resolve([])
}

beforeEach(() => {
  get.mockReset().mockImplementation(route)
  localStorage.clear()
})

/** Every request the page made to one list endpoint, oldest first. */
function asked(prefix: string) {
  return get.mock.calls
    .map((args) => String(args[0]))
    .filter((p) => p.startsWith(prefix + "?"))
    .map((p) => new URLSearchParams(p.split("?")[1]))
}

function Where() {
  const location = useLocation()
  return <output data-testid="where">{location.pathname + location.search}</output>
}

/** Stands in for the device page: the link back is the one AssetDetail draws. */
function DetailStub() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <Link to={{ pathname: "/assets", search: location.search }}>← 资产</Link>
      <button onClick={() => navigate(-1)}>浏览器后退</button>
    </>
  )
}

function app() {
  return (
    <>
      <Routes>
        <Route path="/" element={<p>概览</p>} />
        <Route path="/assets" element={<Assets />} />
        <Route path="/assets/:id" element={<DetailStub />} />
      </Routes>
      {/* The sidebar's entry: a plain link to the page with no query. */}
      <Link to="/assets">侧栏资产</Link>
      <Where />
    </>
  )
}

describe("W-2: the page in the address survives the mount", () => {
  it("asks for the page the address names, and never for the first one", async () => {
    renderWithProviders(app(), { route: "/assets?page=2" })

    await waitFor(() => expect(asked("/assets").length).toBeGreaterThan(0))
    await screen.findByRole("row", { name: new RegExp(SN) })
    for (const q of asked("/assets")) expect(q.get("offset")).toBe("40")
    expect(screen.getByTestId("where")).toHaveTextContent("page=2")
  })

  it("comes back from a device to the page and filters it left", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/assets?status=in_stock&page=2" })

    await user.click(await screen.findByRole("row", { name: new RegExp(SN) }))
    await user.click(await screen.findByRole("link", { name: "← 资产" }))

    await screen.findByRole("row", { name: new RegExp(SN) })
    const last = asked("/assets").at(-1)!
    expect(last.get("offset")).toBe("40")
    expect(last.get("status")).toBe("in_stock")
    expect(screen.getByTestId("where")).toHaveTextContent("page=2")
  })

  it("holds on the audit log too", async () => {
    renderWithProviders(<><Audit /><Where /></>, { route: "/audit?page=3" })
    await waitFor(() => expect(asked("/audit").length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    for (const q of asked("/audit")) expect(q.get("offset")).toBe("60")
    expect(screen.getByTestId("where")).toHaveTextContent("page=3")
  })

  it("holds on the pages built from useListQuery", async () => {
    renderWithProviders(<><Users /><Where /></>, { route: "/users?page=1" })
    await waitFor(() => expect(asked("/users").length).toBeGreaterThan(0))
    await new Promise((r) => setTimeout(r, 50))
    for (const q of asked("/users")) expect(q.get("offset")).toBe("20")
    expect(screen.getByTestId("where")).toHaveTextContent("page=1")
  })

  it("still starts again from the first page when a filter changes", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/assets?page=2" })
    await screen.findByRole("row", { name: new RegExp(SN) })

    await user.type(screen.getByLabelText(/搜索或扫码/), "x")
    await waitFor(() => expect(asked("/assets").at(-1)!.get("q")).toBe("x"))
    expect(asked("/assets").at(-1)!.get("offset")).toBe("0")
    expect(screen.getByTestId("where")).not.toHaveTextContent("page=")
  })
})

describe("W-4: the address drives the page, not only on the first render", () => {
  it("the sidebar's plain link clears the filters", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/assets?status=in_stock&q=abc" })
    await screen.findByRole("row", { name: new RegExp(SN) })

    await user.click(screen.getByRole("link", { name: "侧栏资产" }))

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets$/))
    await waitFor(() => {
      const last = asked("/assets").at(-1)!
      expect(last.get("status")).toBeNull()
      expect(last.get("q")).toBeNull()
    })
    expect(screen.getByLabelText(/搜索或扫码/)).toHaveValue("")
    expect(screen.getByRole("tab", { name: /^全部/ })).toHaveAttribute("aria-selected", "true")
  })
})

describe("W-1: a scan that lands on a device can be backed out of", () => {
  it("Back returns to the list and stays there", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/" })
    await user.click(screen.getByRole("link", { name: "侧栏资产" }))
    await screen.findByRole("row", { name: new RegExp(SN) })

    await user.type(screen.getByLabelText(/搜索或扫码/), SN)
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets\/a1/))

    await user.click(screen.getByRole("button", { name: "浏览器后退" }))
    await screen.findByLabelText(/搜索或扫码/)
    // Long enough for the cached exact hit to have bounced it, which is what
    // it used to do.
    await new Promise((r) => setTimeout(r, 150))
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets(\?|$)/)
  })

  // The scanner types into whatever has focus. Coming back with the last
  // number still in the box would append the next one to it; selected, the
  // next scan replaces it.
  it("comes back with the box focused and the last number selected", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/" })
    await user.click(screen.getByRole("link", { name: "侧栏资产" }))
    await screen.findByRole("row", { name: new RegExp(SN) })
    await user.type(screen.getByLabelText(/搜索或扫码/), SN)
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets\/a1/))

    await user.click(screen.getByRole("button", { name: "浏览器后退" }))
    const box = (await screen.findByLabelText(/搜索或扫码/)) as HTMLInputElement
    await waitFor(() => expect(box).toHaveFocus())
    expect(box.selectionStart).toBe(0)
    expect(box.selectionEnd).toBe(box.value.length)

    // Scanning the same device again is a new scan, and opens it again.
    await user.keyboard(SN)
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets\/a1/))
  })

  // The device page's own link back is a push, not a Back: it must not land
  // on the search that jumps straight back to the device.
  it("the device's link back does not bounce either", async () => {
    const user = userEvent.setup()
    renderWithProviders(app(), { route: "/assets" })
    await screen.findByRole("row", { name: new RegExp(SN) })
    await user.type(screen.getByLabelText(/搜索或扫码/), SN)
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets\/a1/))

    await user.click(screen.getByRole("link", { name: "← 资产" }))
    await screen.findByLabelText(/搜索或扫码/)
    await new Promise((r) => setTimeout(r, 150))
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/assets(\?|$)/)
  })
})
