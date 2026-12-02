import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { LiveItem } from '../../../shared/codex-live'

const resultLimit = 5000
const allMatches = 'transcript-matches'
const activeMatch = 'transcript-current-match'
const blocks = 'p, li, pre, td, th, h1, h2, h3, h4, h5, h6'
type Segment = { node: Text; start: number; end: number }

function transcriptMatches(container: HTMLElement, term: string) {
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  const ranges: Range[] = []

  for (const content of container.querySelectorAll('[data-search-content]')) {
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.parentElement?.closest('[data-search-ignore]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    })
    const segments: Segment[] = []
    let joined = ''
    let block: Element | null | undefined
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text
      if (!text.length) continue
      const nextBlock = text.parentElement?.closest(blocks)
      if (segments.length && nextBlock !== block) joined += '\n'
      const start = joined.length
      joined += text.data
      segments.push({ node: text, start, end: joined.length })
      block = nextBlock
    }
    let cursor = 0
    for (const match of joined.matchAll(literal)) {
      if (ranges.length === resultLimit) return { ranges, limited: true }
      const start = match.index
      const end = start + match[0].length
      while (segments[cursor].end <= start) cursor++
      const first = segments[cursor]
      while (segments[cursor].end < end) cursor++
      const last = segments[cursor]
      const range = document.createRange()
      range.setStart(first.node, start - first.start)
      range.setEnd(last.node, end - last.start)
      ranges.push(range)
    }
  }
  return { ranges, limited: false }
}

function highlight(ranges: Range[], selected: number) {
  if (!CSS.highlights) return
  CSS.highlights.delete(allMatches)
  CSS.highlights.delete(activeMatch)
  if (!ranges.length) return
  CSS.highlights.set(allMatches, new Highlight(...ranges))
  const current = new Highlight(ranges[selected])
  current.priority = 1
  CSS.highlights.set(activeMatch, current)
}

function scrollToMatch(container: HTMLElement, range?: Range) {
  if (!range) return
  const details = range.startContainer.parentElement?.closest('details')
  if (details) details.open = true
  const box = container.getBoundingClientRect()
  const match = range.getBoundingClientRect()
  container.scrollTop += match.top - box.top - (box.height - match.height) / 2
}

export function TranscriptSearch({ container, items, focusRequest, active, onNavigate, close }: {
  container: RefObject<HTMLDivElement | null>
  items: LiveItem[] | undefined
  focusRequest: number
  active: boolean
  onNavigate: () => void
  close: () => void
}) {
  const [query, setQuery] = useState('')
  const [summary, setSummary] = useState({ count: 0, current: 0, limited: false })
  const field = useRef<HTMLInputElement>(null)
  const lastFocus = useRef<number>(undefined)
  const results = useRef<{ query: string; ranges: Range[]; current: number }>({ query: '', ranges: [], current: 0 })

  useLayoutEffect(() => {
    if (!active || lastFocus.current === focusRequest) return
    lastFocus.current = focusRequest
    field.current?.focus()
    field.current?.select()
  }, [active, focusRequest])
  useLayoutEffect(() => {
    const element = container.current
    if (!active || !element) return
    const term = query.trim()
    const { ranges, limited } = term ? transcriptMatches(element, term) : { ranges: [], limited: false }
    const previous = results.current
    const selected = previous.ranges[previous.current]
    const unchanged = previous.query === term && selected
      ? ranges.findIndex((range) => range.startContainer === selected.startContainer && range.startOffset === selected.startOffset)
      : -1
    const current = unchanged >= 0 ? unchanged : previous.query === term
      ? Math.max(0, Math.min(previous.current, ranges.length - 1)) : 0
    results.current = { query: term, ranges, current }
    highlight(ranges, current)
    if (unchanged < 0 && ranges.length) scrollToMatch(element, ranges[current])
    setSummary({ count: ranges.length, current, limited })
    return () => highlight([], 0)
  }, [active, container, items, query])

  function move(direction: 1 | -1) {
    const element = container.current
    const result = results.current
    if (!element || !result.ranges.length) return
    const count = result.ranges.length
    result.current = (result.current + direction + count) % count
    highlight(result.ranges, result.current)
    onNavigate()
    scrollToMatch(element, result.ranges[result.current])
    setSummary((previous) => ({ ...previous, current: result.current }))
  }

  return <div className="transcript-search" role="search" aria-label="Find in chat">
    <input ref={field} type="search" aria-label="Find in chat" placeholder="Find in loaded messages" value={query}
      onChange={(event) => { onNavigate(); setQuery(event.target.value) }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        move(event.shiftKey ? -1 : 1)
      }} />
    <span className="muted" aria-live="polite">{query.trim()
      ? summary.count ? `${summary.current + 1} of ${summary.count}${summary.limited ? '+' : ''}` : 'No matches'
      : 'Loaded messages'}</span>
    <button type="button" className="action" disabled={!summary.count} onClick={() => move(-1)} aria-label="Previous match">↑</button>
    <button type="button" className="action" disabled={!summary.count} onClick={() => move(1)} aria-label="Next match">↓</button>
    <button type="button" className="action" onClick={close}>Close find</button>
  </div>
}
