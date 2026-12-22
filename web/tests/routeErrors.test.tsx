import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { RouterProvider, createMemoryRouter } from "react-router"

import { routes } from "@/routes/router"
import { renderWithProviders } from "@/test/renderWithProviders"

/**
 * W-6, 033 decision 264. With no errorElement and no catch-all route, an
 * unknown address and a page whose chunk failed to load both showed React
 * Router's own developer screen -- in English, "Unexpected Application
 * Error", with a stack. The second is what every open tab meets after a
 * redeploy, when the old chunk names are gone from the server.
 */

// The statuses page's chunk is gone, as it is after a redeploy: reading the
// page out of the import fails with the browser's own words. (Thrown from the
// factory itself, vitest would wrap it in a message of its own.)
vi.mock("@/routes/Statuses", () => ({
  get Statuses() {
    throw new TypeError("Failed to fetch dynamically imported module: /assets/Statuses-OLD.js")
  },
}))

const get = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return { ...actual, api: { get: (p: string) => get(p), post: vi.fn(), patch: vi.fn(), del: vi.fn() } }
})

// A data router builds a Request per navigation with an AbortSignal, and
// jsdom's AbortSignal is not the class Node's Request accepts. The signal only
// cancels loaders, which this route table has none of, so it is dropped here.
const NodeRequest = globalThis.Request
class SignalFreeRequest extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    const { signal: _signal, ...rest } = init ?? {}
    void _signal
    super(input, rest)
  }
}

beforeEach(() => {
  vi.stubGlobal("Request", SignalFreeRequest)
  get.mockReset()
  get.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 50 })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function at(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  renderWithProviders(<RouterProvider router={router} />, { bare: true })
  return router
}

describe("route errors (W-6)", () => {
  it("an unknown address is a page that says so, inside the app", async () => {
    const user = userEvent.setup()
    const router = at("/no-such-page")
    expect(await screen.findByRole("heading", { name: "找不到这个页面" })).toBeInTheDocument()
    // The shell is still there: the way out is the navigation itself.
    expect(screen.getByRole("navigation", { name: "主导航" })).toBeInTheDocument()
    expect(screen.queryByText(/Unexpected Application Error/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("link", { name: "回到概览" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
  })

  it("a page whose code is gone after a redeploy asks for a reload", async () => {
    const reload = vi.fn()
    vi.stubGlobal("location", { ...window.location, reload })
    const user = userEvent.setup()
    at("/statuses")
    expect(await screen.findByRole("heading", { name: "页面已更新" })).toBeInTheDocument()
    expect(screen.queryByText(/Failed to fetch dynamically imported module/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "刷新页面" }))
    expect(reload).toHaveBeenCalled()
  })
})
