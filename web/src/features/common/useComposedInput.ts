import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent } from "react"

/**
 * A controlled text input that an IME can finish a word in.
 *
 * The bug this exists for, in full: every search box here is controlled by a
 * value that round-trips through the address bar. Typing 戴尔 with a pinyin
 * IME fires an `input` event per keystroke **while the composition is still
 * open** -- Chrome does, deliberately -- so the half-finished pinyin went into
 * the URL, the router re-rendered, and `value` was written back onto the input
 * mid-word. Writing to `value` during a composition disturbs the browser's
 * composition buffer, which re-inserts what it was holding, and the box ends
 * up with `ddadaidai'edai'er戴尔`: every intermediate spelling, kept.
 *
 * So the rule is: **while a composition is open, nobody touches the input.**
 * The draft is local, the outside hears nothing, and only when the IME says it
 * is done does the value leave here.
 *
 * The draft is what renders even between words. Rendering `value` directly
 * would show one stale frame after each commit, because the parent has not
 * re-rendered yet -- and the effect below keeps the draft honest whenever the
 * outside changes the value itself, which is what makes clearing the box from
 * elsewhere still work. "Itself" is the hard part: the value also changes
 * because this box said so, late (see `sent`).
 *
 * Latin typing never opens a composition, so it goes through the fast path
 * unchanged: one onChange per keystroke, exactly as before.
 */
export function useComposedInput(value: string, onChange: (next: string) => void) {
  const [draft, setDraft] = useState(value)
  const [composing, setComposing] = useState(false)
  // What this box has reported that the outside has not handed back yet.
  //
  // The router applies a navigation after the event that asked for it, so
  // the echo of each keystroke can arrive behind the next one -- and a scanner
  // types a character every 10-15 ms. Taking the echo of "0" as the outside
  // setting the box, after "00" was already in it, wrote it back over the
  // draft: 001A2B3C4D20 was searched as 01A2B3C4D20 (033 phase 2, in Chrome).
  // A value found here is our own, late; the box keeps what it has. Anything
  // else came from outside -- the sidebar's plain link, a clear button -- and
  // replaces it.
  const sent = useRef<string[]>([])
  // The effect below is about the value changing. Its other trigger, a
  // composition ending, must not replay a value that has not moved: the
  // finished word is the draft, and its echo is still on the way.
  const seen = useRef(value)

  useEffect(() => {
    if (composing || value === seen.current) return
    seen.current = value
    const own = sent.current.indexOf(value)
    if (own >= 0) {
      // Everything before it was overtaken, whether or not it ever arrived.
      sent.current = sent.current.slice(own + 1)
      return
    }
    sent.current = []
    setDraft(value)
  }, [value, composing])

  const report = (next: string) => {
    sent.current.push(next)
    // A parent that never echoes (it keeps the value elsewhere) must not let
    // this grow without bound.
    if (sent.current.length > 64) sent.current.shift()
    onChange(next)
  }

  return {
    value: draft,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value
      setDraft(next)
      if (!composing) report(next)
    },
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: (e: CompositionEvent<HTMLInputElement>) => {
      const next = e.currentTarget.value
      setComposing(false)
      setDraft(next)
      report(next)
    },
  }
}
