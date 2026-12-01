import { useState } from 'react'
import type { AsanaTask, PromptTemplate, WorkItem } from '../../../shared/domain'
import type { PromptAction } from '../../../shared/prompt-actions'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { matchesPrompt } from './Library'
import { usePromptLibrary } from './queries'
import { PromptActionButtons } from './ActionButtons'
import { PromptComposer } from './Composer'

export function PromptToolbar({ item, snapshot, ticket }: { item: WorkItem; snapshot: WorkbenchSnapshot; ticket?: AsanaTask }) {
  const { data: templates = [], isPending, isError } = usePromptLibrary()
  const [browse, setBrowse] = useState(false)
  const [search, setSearch] = useState('')
  const [composer, setComposer] = useState<{ template: PromptTemplate | null; action?: PromptAction }>()
  const matching = templates.filter((template) => matchesPrompt(template, search.trim().toLowerCase()))

  function open(template: PromptTemplate | null, action?: PromptAction) {
    setBrowse(false)
    setSearch('')
    setComposer({ template, action })
  }

  return (
    <details open>
      <summary>Codex prompts</summary>
      <div className="prompt-toolbar">
        <PromptActionButtons onChoose={(action) => open(null, action)} />
        <div className="button-group" aria-label="Favourite prompts">
          {templates.filter(({ favorite }) => favorite).map((template) => (
            <button key={template.id} type="button" className="action" onClick={() => open(template)} title={template.description}>
              {template.icon && <span aria-hidden="true">{template.icon}</span>}{template.name}
            </button>
          ))}
        </div>
        <div className="button-group">
          <button type="button" className="action" aria-expanded={browse} onClick={() => setBrowse((value) => !value)}>Browse prompts</button>
          <button type="button" className="action" onClick={() => open(null)}>Choose a prompt</button>
        </div>
        {browse && (
          <div className="prompt-picker">
            <input type="search" aria-label="Search all prompts" placeholder="Search all prompts" autoFocus
              value={search} onChange={(event) => setSearch(event.target.value)} />
            {isPending && <p role="status">Loading templates…</p>}
            {isError && <p role="alert">Could not load templates.</p>}
            {!matching.length && !isPending && !isError && <p>No matching templates.</p>}
            <ul>{matching.map((template) => <li key={template.id}>
              <button type="button" className="work-row" onClick={() => open(template)}>
                <span>{template.name}</span><small>{template.category}</small>
              </button>
            </li>)}</ul>
          </div>
        )}
      </div>
      {composer && <PromptComposer item={item} snapshot={snapshot} template={composer.template} action={composer.action} ticket={ticket} close={() => setComposer(undefined)} />}
    </details>
  )
}
