import { useLayoutEffect, useRef, useState } from 'react'

export type PaletteEntry = { id: string; title: string; category: string; keywords?: string; run: () => void }

export function CommandPalette({ entries, close }: { entries: PaletteEntry[]; close: () => void }) {
  const [search, setSearch] = useState('')
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const term = search.trim().toLocaleLowerCase()
  const terms = term.split(/\s+/u)
  const results = entries.filter(({ title, category, keywords }) =>
    terms.every((part) => [title, category, keywords].some((field) => field?.toLocaleLowerCase().includes(part))))
    .sort((a, b) => Number(b.title.toLocaleLowerCase().startsWith(term)) - Number(a.title.toLocaleLowerCase().startsWith(term)))
    .slice(0, 30)
  const selected = Math.min(index, results.length - 1)

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    input.current?.focus()
    return () => node?.close()
  }, [])

  useLayoutEffect(() => {
    if (selected >= 0) document.getElementById('command-result-' + selected)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function choose(entry?: PaletteEntry) {
    if (!entry) return
    close()
    entry.run()
  }

  return <dialog className="item-dialog command-palette" aria-label="Command palette" ref={dialog}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <input ref={input} role="combobox" aria-expanded="true" aria-controls="command-results" aria-label="Search workspace"
      aria-activedescendant={selected >= 0 ? 'command-result-' + selected : undefined} placeholder="Search workspace"
      value={search} onChange={(event) => { setSearch(event.target.value); setIndex(0) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') { event.preventDefault(); choose(results[selected]) }
        else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
          event.preventDefault()
          setIndex((selected + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
        }
      }} />
    <ul id="command-results" role="listbox" aria-label="Search results">
      {results.map((entry, index) => <li key={entry.id} id={'command-result-' + index}
        role="option" aria-selected={index === selected} onMouseDown={(event) => event.preventDefault()}
        onClick={() => choose(entry)}>
        <span>{entry.title}</span><small>{entry.category}</small>
      </li>)}
    </ul>
    {results.length === 0 && <p className="muted" role="status">No matching results.</p>}
  </dialog>
}
