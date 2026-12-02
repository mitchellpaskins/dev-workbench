import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { localCodexThreadId } from '../../../shared/codex-tracking'
import { conversationRole, workItemDraft, type ExternalRef, type WorkItem } from '../../../shared/domain'
import { useProduct } from '../../product'

const colours = [
  ['#46735d', 'Green'], ['#416e9a', 'Blue'], ['#895b94', 'Purple'],
  ['#a1582e', 'Orange'], ['#a44852', 'Rose']
] as const

type Reference = ExternalRef & { role?: (typeof conversationRole.options)[number] }
type ReferenceRow = { key: string; reference?: Reference }

const makeRow = (reference?: Reference): ReferenceRow => ({ key: crypto.randomUUID(), reference })
const read = (form: FormData, field: string) => String(form.get(field) ?? '')
const readLines = (form: FormData, field: string) =>
  read(form, field).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)

function readReference(form: FormData, row: ReferenceRow) {
  return { scope: read(form, row.key + '-scope'), id: read(form, row.key + '-id') }
}

function ReferenceFields({ row, title, scopeLabel, idLabel, role, remove }: {
  row: ReferenceRow
  title: string
  scopeLabel: string
  idLabel: string
  role?: boolean
  remove: () => void
}) {
  const scopeField = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (!row.reference) scopeField.current?.focus()
  }, [row.reference])

  return (
    <fieldset className="reference-fields">
      <legend>{title}</legend>
      <div className="field-grid">
        <label>{scopeLabel}<input ref={scopeField} name={row.key + '-scope'} required maxLength={512} defaultValue={row.reference?.scope} /></label>
        <label>{idLabel}<input name={row.key + '-id'} required maxLength={512} defaultValue={row.reference?.id} /></label>
      </div>
      <div className="reference-actions">
        {role && <label>Role
          <select name={row.key + '-role'} defaultValue={row.reference?.role ?? ''}>
            <option value="">Unassigned</option>
            {conversationRole.options.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>}
        <button type="button" className="action quiet" aria-label={`Remove ${title.toLowerCase()}`} onClick={remove}>Remove</button>
      </div>
    </fieldset>
  )
}

const invalidDraft: Record<string, string> = {
  title: 'Enter a work item title.',
  pullRequests: 'Enter one valid HTTP or HTTPS pull request URL per line.',
  asana: 'Enter both the Asana workspace ID and ticket ID.',
  conversations: 'Enter the host ID and thread ID for each Codex conversation.'
}

export function WorkItemEditor({ item, onClose, onSaved, onRemoved, onConflict }: {
  item: WorkItem | null
  onClose: () => void
  onSaved: (item: WorkItem) => void
  onRemoved: (id: string) => void
  onConflict: () => void
}) {
  const { asana: asanaAvailable } = useProduct()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleField = useRef<HTMLInputElement>(null)
  const [asana, setAsana] = useState(() => item?.asana ? makeRow(item.asana) : null)
  const [conversations, setConversations] = useState(() => item?.conversations.map(makeRow) ?? [])
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const previous = item && { id: item.id, updatedAt: item.updatedAt }

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    titleField.current?.focus()
    return () => element?.close()
  }, [])

  function reportConflict() {
    setMessage('This work item changed elsewhere. Close and reopen the editor to get the current version.')
    onConflict()
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    const path = read(form, 'path').trim()
    const branches = readLines(form, 'branches')
    const color = read(form, 'color')
    if (!path && branches.length) {
      setMessage('Enter a repository path before adding Git branches.')
      return
    }

    const codexLinks = conversations.map((row) => {
      const ref = readReference(form, row)
      const id = ref.scope.trim() === 'local' ? localCodexThreadId(ref.id) ?? ref.id : ref.id
      return { ...ref, id, role: read(form, row.key + '-role') || undefined }
    })
    if (codexLinks.some(({ id }) => /^\s*codex:/i.test(id))) {
      setMessage('Use a local Codex conversation link with the host ID set to local.')
      return
    }

    const draft = workItemDraft.safeParse({
      title: read(form, 'title'),
      notes: read(form, 'notes'),
      asana: asana ? readReference(form, asana) : null,
      conversations: codexLinks,
      todoist: item?.todoist ?? [],
      repository: path ? { path, branches } : null,
      pullRequests: readLines(form, 'pullRequests'),
      tags: readLines(form, 'tags'),
      display: color ? { color } : {}
    })

    if (!draft.success) {
      const issue = draft.error.issues[0]
      setMessage(issue.code === 'custom' ? issue.message : invalidDraft[String(issue.path[0])] ?? 'Check the work item fields and try again.')
      return
    }

    setBusy(true)
    setMessage('')
    try {
      const result = await window.workbench.saveWorkItem({ previous: previous ?? undefined, draft: draft.data })
      if (result.status === 'saved') onSaved(result.item)
      else reportConflict()
    } catch {
      setMessage('Could not save the work item. Your draft is still here.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!previous || busy) return
    setBusy(true)
    setMessage('')
    try {
      const result = await window.workbench.removeWorkItem(previous)
      if (result.status === 'removed') onRemoved(previous.id)
      else reportConflict()
    } catch {
      setMessage('Could not delete the work item. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog
      className="item-dialog"
      ref={dialog}
      aria-labelledby="editor-heading"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <header className="dialog-heading">
        <h2 id="editor-heading">{item ? 'Edit work item' : 'New work item'}</h2>
        <button type="button" className="action quiet" onClick={onClose} disabled={busy}>Close</button>
      </header>
      <form onSubmit={save}>
        <div className="editor-body">
          <fieldset className="editor-content" disabled={busy || confirmDelete}>
            <label>Title<input ref={titleField} name="title" required maxLength={240} defaultValue={item?.title} /></label>
            <label>Notes<textarea name="notes" rows={3} defaultValue={item?.notes} /></label>

            <section className="editor-section" aria-label="Local details">
              <h3>Local details</h3>
              <label>Repository path<input name="path" placeholder="/path/to/checkout" defaultValue={item?.repository?.path} /></label>
              <div className="field-grid">
                <label>Branches, one per line<textarea name="branches" rows={2} defaultValue={item?.repository?.branches.join('\n')} /></label>
                <label>Tags, one per line<textarea name="tags" rows={2} defaultValue={item?.tags.join('\n')} /></label>
              </div>
              <label>Pull request URLs, one per line<textarea name="pullRequests" rows={2} defaultValue={item?.pullRequests.join('\n')} /></label>
              <label>Colour
                <select name="color" defaultValue={item?.display.color ?? ''}>
                  <option value="">None</option>
                  {item?.display.color && !colours.some(([value]) => value === item.display.color) &&
                    <option value={item.display.color}>Custom ({item.display.color})</option>}
                  {colours.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>
            </section>

            <section className="editor-section" aria-label="Service links">
              <h3>Service links</h3>
              <p className="muted">For Codex on this computer, use <code>local</code> as the host ID. Paste a thread ID or its Codex link.</p>
              {asana && <ReferenceFields row={asana} title="Asana ticket" scopeLabel="Workspace ID" idLabel="Ticket ID" remove={() => setAsana(null)} />}
              {conversations.map((row, index) => (
                <ReferenceFields
                  key={row.key} row={row} title={`Codex conversation ${index + 1}`} scopeLabel="Host ID" idLabel="Thread ID" role
                  remove={() => setConversations(conversations.filter(({ key }) => key !== row.key))}
                />
              ))}
              <div className="button-group">
                {asanaAvailable && !asana && <button type="button" className="action" onClick={() => setAsana(makeRow())}>Add Asana ticket</button>}
                <button type="button" className="action" onClick={() => setConversations([...conversations, makeRow()])}>Add Codex conversation</button>
              </div>
            </section>
          </fieldset>
        </div>

        <footer className="dialog-footer">
          {message && <p className="error-text" role="alert">{message}</p>}
          {confirmDelete ? (
            <>
              <p>Delete this work item and its local links?</p>
              <div className="button-group">
                <button type="button" className="action" onClick={() => { setConfirmDelete(false); setMessage('') }} disabled={busy}>Keep work item</button>
                <button type="button" className="action danger" onClick={() => void remove()} disabled={busy}>Confirm deletion</button>
              </div>
            </>
          ) : (
            <div className="editor-actions">
              {item && <button type="button" className="action quiet danger-text" onClick={() => { setConfirmDelete(true); setMessage('') }} disabled={busy}>Delete work item</button>}
              <button type="submit" className="action primary" disabled={busy}>{busy ? 'Saving…' : 'Save work item'}</button>
            </div>
          )}
        </footer>
      </form>
    </dialog>
  )
}
