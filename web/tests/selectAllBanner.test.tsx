import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

import { SelectAllBanner } from "@/features/assets/SelectAllBanner"
import { ApiError } from "@/lib/api"
import { renderWithProviders } from "@/test/renderWithProviders"

/**
 * Review W-9: the walk across pages had try/finally and no catch, and it
 * applied whatever it collected even after the filter it was walking for had
 * changed underneath it.
 */

const get = vi.fn()
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api")
  return { ...actual, api: { get: (p: string) => get(p), post: vi.fn(), patch: vi.fn(), del: vi.fn() } }
})

const toastError = vi.fn()
vi.mock("sonner", async () => {
  const actual = await vi.importActual<typeof import("sonner")>("sonner")
  return { ...actual, toast: Object.assign(vi.fn(), { ...actual.toast, error: (m: string) => toastError(m) }) }
})

beforeEach(() => {
  get.mockReset()
  toastError.mockReset()
})

const params = (status: string) => new URLSearchParams({ status })

describe("selecting every matching device", () => {
  it("says so when a page of the walk fails, and ticks nothing", async () => {
    get
      .mockResolvedValueOnce({ items: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}` })), total: 300 })
      .mockRejectedValueOnce(new ApiError(503, "unavailable", "服务暂时不可用"))
    const onSelectAll = vi.fn()
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    try {
      const user = userEvent.setup()
      renderWithProviders(
        <SelectAllBanner params={params("in_stock")} total={300} selectedCount={20} onSelectAll={onSelectAll} />,
      )
      const button = screen.getByRole("button", { name: /选中符合当前筛选的全部 300 条/ })
      await user.click(button)

      await waitFor(() => expect(toastError).toHaveBeenCalledWith("服务暂时不可用"))
      expect(onSelectAll).not.toHaveBeenCalled()
      await waitFor(() => expect(button).toBeEnabled())
      await new Promise((r) => setTimeout(r, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off("unhandledRejection", unhandled)
    }
  })

  it("throws the result away when the filter changed while it walked", async () => {
    let release!: (v: unknown) => void
    get.mockImplementationOnce(() => new Promise((r) => (release = r)))
    const onSelectAll = vi.fn()
    const user = userEvent.setup()
    const { rerender } = renderWithProviders(
      <SelectAllBanner params={params("in_stock")} total={150} selectedCount={20} onSelectAll={onSelectAll} />,
    )
    await user.click(screen.getByRole("button", { name: /全部 150 条/ }))

    // The operator narrows the list again before the walk comes back.
    rerender(
      <SelectAllBanner params={params("in_use")} total={150} selectedCount={20} onSelectAll={onSelectAll} />,
    )
    await act(async () => release({ items: [{ id: "old-1" }, { id: "old-2" }], total: 150 }))

    expect(onSelectAll).not.toHaveBeenCalled()
  })

  it("ticks everything when the walk finishes under the same filter", async () => {
    get
      .mockResolvedValueOnce({ items: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}` })), total: 250 })
      .mockResolvedValueOnce({ items: Array.from({ length: 50 }, (_, i) => ({ id: `b${i}` })), total: 250 })
    const onSelectAll = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(
      <SelectAllBanner params={params("in_stock")} total={250} selectedCount={20} onSelectAll={onSelectAll} />,
    )
    await user.click(screen.getByRole("button", { name: /全部 250 条/ }))
    await waitFor(() => expect(onSelectAll).toHaveBeenCalledTimes(1))
    expect(onSelectAll.mock.calls[0][0]).toHaveLength(250)
  })
})
