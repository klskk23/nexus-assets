import { afterEach, describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"

import { applyLang } from "@/i18n"
import { daysSince, formatDate, formatDateTime, formatRelative } from "@/lib/format"

/**
 * Dates follow the interface's language, not the browser's (033 decision 261).
 */
afterEach(() => applyLang("zh"))

const now = new Date(2026, 11, 21, 15, 0)

describe("lib/format", () => {
  it("writes the interface's convention, whatever the browser's is", () => {
    applyLang("zh")
    expect(formatDate(new Date(2026, 11, 9))).toBe("2026年12月9日")
    expect(formatDateTime(new Date(2026, 11, 9, 14, 30))).toBe("2026年12月9日 14:30")
    applyLang("en")
    expect(formatDate(new Date(2026, 11, 9))).toBe("9 Dec 2026")
  })

  it("shortens by distance: relative within a day, month and day within the year, else the day", () => {
    applyLang("zh")
    expect(formatRelative(new Date(2026, 11, 21, 12, 0), now)).toBe("3小时前")
    expect(formatRelative(new Date(2026, 11, 21, 14, 50), now)).toBe("10分钟前")
    expect(formatRelative(new Date(2026, 2, 4), now)).toBe("3月4日")
    expect(formatRelative(new Date(2025, 2, 4), now)).toBe("2025年3月4日")
  })

  it("counts whole days and never below zero", () => {
    expect(daysSince(new Date(2026, 11, 5, 15, 0), now)).toBe(16)
    expect(daysSince(new Date(2026, 11, 21, 16, 0), now)).toBe(0)
  })

  it("renders into the page as the reader's text", () => {
    applyLang("en")
    render(<time title={formatDateTime(new Date(2026, 2, 4, 9, 5))}>{formatRelative(new Date(2026, 2, 4), now)}</time>)
    expect(screen.getByTitle("4 Mar 2026, 09:05")).toHaveTextContent("4 Mar")
  })
})
