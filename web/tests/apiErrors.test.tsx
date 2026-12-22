import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { screen } from "@testing-library/react"
import { useQuery } from "@tanstack/react-query"

import { api, setToken } from "@/lib/api"
import { StateBoundary } from "@/components/StateBoundary"
import { renderWithProviders } from "@/test/renderWithProviders"

/**
 * W-8: what a person reads when the answer is not this server's.
 *
 * A reverse proxy in front of nexus answers a restart or a timeout with its
 * own HTML page. The client parsed every body as JSON, so the error state
 * showed `Unexpected token '<', "<html>..." is not valid JSON` -- a sentence
 * about the parser, not about the problem. A connection that never opened
 * was no better: the runtime's own words, in English.
 */
const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  setToken(null)
})

function Probe() {
  const q = useQuery({ queryKey: ["probe"], queryFn: () => api.get("/categories") })
  return (
    <StateBoundary isLoading={q.isLoading} error={q.error as Error | null} onRetry={() => q.refetch()}>
      <p>好了</p>
    </StateBoundary>
  )
}

describe("errors that are not the server's envelope (W-8)", () => {
  it("a proxy's HTML 502 reads as a sentence about the gateway", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 502,
      text: async () => "<html><body><h1>502 Bad Gateway</h1></body></html>",
    })
    renderWithProviders(<Probe />, { signedOut: true })
    expect(await screen.findByText(/HTTP 502/)).toBeInTheDocument()
    expect(screen.queryByText(/Unexpected token|not valid JSON/)).not.toBeInTheDocument()
  })

  it("a 200 that is not JSON is an error too, not a crash further down", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => "<!doctype html><p>portal</p>" })
    renderWithProviders(<Probe />, { signedOut: true })
    expect(await screen.findByText(/HTTP 200/)).toBeInTheDocument()
    expect(screen.queryByText("好了")).not.toBeInTheDocument()
  })

  it("a connection that never opened says so, in the reader's language", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    renderWithProviders(<Probe />, { signedOut: true })
    expect(await screen.findByText(/连不上服务器/)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument()
  })
})
