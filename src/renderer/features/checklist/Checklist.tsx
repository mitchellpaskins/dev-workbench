import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { checklistText, type ChecklistItem, type ChecklistOwner, type ChecklistRequest } from '../../../shared/checklist'
import { CopyCodexText } from '../codex/desktop'

function codexInstructions(command: string) {
  return [
    'Use the Workbench checklist for this task to coordinate the jobs you are working on. Read it first with:',
    '', command, '',
    "Reuse this command's database and task reference. Replace 'list' with the operation, then append its arguments after the task ID:",
    '- add TEXT',
    '- rename ITEM_ID PREVIOUS_TEXT NEW_TEXT',
    '- set ITEM_ID done (or open)',
    '- remove ITEM_ID PREVIOUS_TEXT',
    '',
    'Quote text arguments. Use the item ID and text returned by list. Change only the items relevant to your work and mark a job done after verifying it.'
  ].join('\n')
}

type RowChange =
  | { action: 'rename'; id: string; previous: string; text: string }
  | { action: 'set'; id: string; done: boolean }
  | { action: 'remove'; id: string; previous: string }

function ChecklistRow({ item, pending, readOnly, mutate }: {
  item: ChecklistItem
  pending: boolean
  readOnly: boolean
  mutate: (request: RowChange) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(item.text)
  const [previous, setPrevious] = useState(item.text)
  const parsed = checklistText.safeParse(text)
  function save(event: FormEvent) {
    event.preventDefault()
    if (parsed.success) {
      mutate({ action: 'rename', id: item.id, previous, text: parsed.data })
      setEditing(false)
    }
  }
  return <li className="checklist-row">
    {editing && !readOnly ? <form onSubmit={save} className="checklist-form">
      <input aria-label="Edit checklist item" value={text} maxLength={300} autoFocus
        onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="action" disabled={pending || !parsed.success}>Save</button>
      <button type="button" className="action" onClick={() => setEditing(false)}>Cancel</button>
    </form> : <>
      <label className="checklist-label">
        <input type="checkbox" checked={item.done} disabled={pending || readOnly}
          onChange={(event) => mutate({ action: 'set', id: item.id, done: event.target.checked })} />
        <span>{item.text}</span>
      </label>
      {!readOnly && <div className="button-group">
        <button className="action" type="button" aria-label={'Edit ' + item.text} disabled={pending}
          onClick={() => { setPrevious(item.text); setText(item.text); setEditing(true) }}>Edit</button>
        <button className="action" type="button" aria-label={'Remove ' + item.text} disabled={pending}
          onClick={() => mutate({ action: 'remove', id: item.id, previous: item.text })}>Remove</button>
      </div>}
    </>}
  </li>
}

export function Checklist({ owner, readOnly = false }: { owner: ChecklistOwner; readOnly?: boolean }) {
  const key = ['checklist', owner.kind, owner.scope, owner.id]
  const client = useQueryClient()
  const [newText, setNewText] = useState('')
  const query = useQuery({
    queryKey: key,
    queryFn: () => window.workbench.checklist({ action: 'list', owner }),
    refetchInterval: 3_000
  })
  const update = useMutation({
    mutationKey: key,
    scope: { id: JSON.stringify(key) },
    mutationFn: (request: ChecklistRequest) => window.workbench.checklist(request),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (result, request) => {
      client.setQueryData(key, result)
      if (request.action === 'add' && result.status === 'ok') setNewText('')
    }
  })
  const items = query.data?.items ?? []
  const newItem = checklistText.safeParse(newText)
  return <section className="checklist" aria-label="Checklist">
    <h3>Checklist {items.length > 0 && <span className="count">{items.filter(({ done }) => done).length}/{items.length}</span>}</h3>
    {query.isPending && <p className="muted" role="status">Loading checklist…</p>}
    {query.isError && <p className="error-text" role="alert">Could not load the checklist.
      {' '}<button type="button" className="action" onClick={() => void query.refetch()}>Retry</button>
    </p>}
    {query.data && <>
      {items.length > 0 && <ul>{items.map((item) => <ChecklistRow key={item.id} item={item} pending={update.isPending} readOnly={readOnly}
        mutate={(request) => update.mutate({ ...request, owner })} />)}</ul>}
      {!readOnly && <form className="checklist-form" onSubmit={(event) => {
        event.preventDefault()
        if (newItem.success && !update.isPending) update.mutate({ action: 'add', owner, text: newItem.data })
      }}>
        <input aria-label="New checklist item" placeholder="Add a job" value={newText} maxLength={300}
          disabled={update.isPending} onChange={(event) => setNewText(event.target.value)} />
        <button className="action" type="submit" disabled={update.isPending || !newItem.success}>Add</button>
      </form>}
      {update.isError && <p className="error-text" role="alert">Could not save this checklist change. Try again.</p>}
      {update.data?.status === 'conflict' && <p className="error-text" role="alert">This item changed elsewhere. Review the checklist and try again.</p>}
      {!readOnly && query.data.command && <details className="checklist-codex">
        <summary>Edit with Codex</summary>
        <p className="muted">Copy these instructions into a chat working on this {owner.kind === 'project' ? 'project' : 'task'}.</p>
        <CopyCodexText label="Copy checklist instructions" success="Checklist instructions copied."
          text={codexInstructions(query.data.command)} />
        <code>{query.data.command}</code>
      </details>}
    </>}
  </section>
}
