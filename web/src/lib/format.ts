import { locale } from "@/i18n"

/**
 * Dates as a person reads them, in the interface's language (033 decision 261).
 *
 * Every screen used to call toLocaleString() with no language, which takes the
 * browser's -- so a Chinese interface on an English browser read
 * `9/10/2026, 9:55 AM`, and the same page differed between two colleagues'
 * machines. These take the interface's locale, always.
 *
 * Functions rather than formatter constants: the locale changes when the
 * language does, and a formatter built at import time would keep the first.
 */

type When = string | Date

const asDate = (when: When) => (when instanceof Date ? when : new Date(when))

/** Day and time, to the minute: "2026年12月9日 14:30" / "9 Dec 2026, 14:30". */
export function formatDateTime(when: When): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(
    asDate(when),
  )
}

/** The day alone: "2026年12月9日" / "9 Dec 2026". */
export function formatDate(when: When): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(asDate(when))
}

/**
 * The short form a list uses: "3 小时前" within a day, "12月9日" within the
 * year, the full day before that. The full time goes in the cell's `title`
 * (formatDateTime), so nothing is lost by shortening it.
 */
export function formatRelative(when: When, now: Date = new Date()): string {
  const d = asDate(when)
  const ms = now.getTime() - d.getTime()
  if (ms >= 0 && ms < 24 * 3600_000) {
    const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" })
    const minutes = Math.round(ms / 60_000)
    if (minutes < 60) return rtf.format(-minutes, "minute")
    return rtf.format(-Math.round(minutes / 60), "hour")
  }
  if (d.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" }).format(d)
  }
  return formatDate(d)
}

/** Whole days since a moment, never negative: a clock running a little fast
 * on one side should read "0 days", not "-1 days". */
export function daysSince(when: When, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - asDate(when).getTime()) / 86_400_000))
}
