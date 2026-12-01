import { useLayoutEffect, useRef, useState } from 'react'
import type { AsanaTask, ExternalRef, PromptTemplate, TodoistTask, WorkItem } from '../../../shared/domain'
import type { CodexHandoffResult, WorkbenchSnapshot } from '../../../shared/ipc'
import { findVariables, promptContext, resolvePrompt } from '../../../shared/prompt-context'
import { canOpenConversation, CopyCodexText, handoffMessage } from '../codex/desktop'
import { sameRef } from '../work-items/work-items'

const newDestination = 'new'
const threadKey = ({ scope, id }: ExternalRef) => JSON.stringify([scope, id])

export function PromptComposer({ item, snapshot, template, ticket, close }: {
  item: WorkItem
  snapshot: WorkbenchSnapshot
  template: PromptTemplate | null
  ticket?: AsanaTask
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const options = item.conversations.map((link) => ({
    link, key: threadKey(link), conversation: snapshot.codex.conversations.find(({ ref }) => sameRef(link, ref))
  }))
  const preferred = options.find(({ link }) => link.role && template?.roles.includes(link.role))
  const [destination, setDestination] = useState(preferred?.key ?? options[0]?.key ?? newDestination)
  const [usePath, setUsePath] = useState(Boolean(item.repository))
  const [showText, setShowText] = useState(!template || template.preview || template.submission === 'draft')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CodexHandoffResult>()
  const [edited, setEdited] = useState<string>()
  const selected = options.find(({ key }) => key === destination)
  const tasks = item.todoist.map((link) => snapshot.todoist.tasks.find(({ ref }) => sameRef(link, ref)))
    .filter((task): task is TodoistTask => Boolean(task))
  const resolution = resolvePrompt(template?.body ?? '', promptContext(item, ticket, selected?.conversation, tasks))
  const text = edited ?? resolution.text
  const missing = edited === undefined ? resolution.missing : findVariables(edited).filter((name) => resolution.missing.includes(name))
  const isNew = destination === newDestination
  const noDestination = !isNew && !selected
  const available = isNew
    ? snapshot.codex.capabilities.newDraft === 'available'
    : snapshot.codex.capabilities.openInDesktop === 'available' && Boolean(selected && canOpenConversation(selected.link))
  const roleMismatch = selected?.link.role && Boolean(template?.roles.length) && !template?.roles.includes(selected.link.role)

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  async function open() {
    if (!available || noDestination || busy) return
    setBusy(true)
    setResult(undefined)
    try {
      const response = isNew
        ? await window.workbench.codexHandoff({ kind: 'new-draft', prompt: text, path: usePath ? item.repository?.path : undefined })
        : await window.workbench.codexHandoff({ kind: 'existing', id: selected!.link.id })
      setResult(response)
    } catch {
      setResult('unavailable')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="item-dialog" aria-labelledby="compose-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) close() }}>
      <header className="dialog-heading">
        <h2 id="compose-title">{template?.name ?? 'Prepare a Codex prompt'}</h2>
        <button type="button" className="action quiet" onClick={close} disabled={busy}>Close</button>
      </header>
      <div className="editor-body compose-body">
        <label>Destination
          <select value={destination} disabled={busy} onChange={(event) => {
            setDestination(event.target.value)
            setResult(undefined)
          }}>
            {noDestination && <option value={destination}>Select a destination</option>}
            {options.map(({ key, conversation, link }) => (
              <option value={key} key={key}>{conversation?.title ?? link.id} · {link.role ?? link.scope}</option>
            ))}
            <option value={newDestination}>New Codex chat · draft</option>
          </select>
        </label>
        {isNew ? (
          <>
            <p className="muted">Codex Desktop will open a new composer. Send it there when ready, then link the resulting conversation to this work item.</p>
            {item.repository && <label className="check-field"><input type="checkbox" checked={usePath}
              onChange={(event) => { setUsePath(event.target.checked); setResult(undefined) }} disabled={busy} />Use repository path</label>}
            {isNew && usePath && item.repository && <code className="wrap-text">{item.repository.path}</code>}
          </>
        ) : (
          <p className="muted">Copy the draft, then open the selected conversation and paste it into Codex Desktop.</p>
        )}
        {template?.submission === 'immediate' && <p className="muted">This template prefers immediate submission when supported. Workbench currently prepares a draft.</p>}
        {roleMismatch && <p className="muted">This template is usually used for {template?.roles.join(', ')}.</p>}
        {!available && <p className="muted">{snapshot.mode === 'demo' ? 'Desktop handoff is unavailable in demo mode.' : 'Desktop handoff is unavailable for this destination.'}</p>}
        {showText ? (
          <label>Prompt draft
            <textarea rows={9} maxLength={16000} value={text} onChange={(event) => {
              setEdited(event.target.value)
              setResult(undefined)
            }} />
          </label>
        ) : <button type="button" className="action" onClick={() => setShowText(true)}>Show draft</button>}
        {edited !== undefined && template && <button type="button" className="action quiet" onClick={() => {
          setEdited(undefined)
          setResult(undefined)
        }}>Resolve from template again</button>}
        {missing.length > 0 && <p className="error-text" role="status">Fill in or remove {missing.join(', ')}.</p>}
        {text.length > 16000 && <p className="error-text">Shorten the draft to 16,000 characters.</p>}
      </div>
      <footer className="dialog-footer">
        {result && <p className={result === 'opened' ? 'muted' : 'error-text'} role={result === 'opened' ? 'status' : 'alert'}>
          {result === 'opened' && isNew ? 'Draft handed to Codex Desktop for your review.' : handoffMessage(result)}
        </p>}
        <div className="editor-actions">
          {showText && <CopyCodexText text={text} label="Copy draft" success="Draft copied." disabled={busy} />}
          <button type="button" className="action primary" onClick={() => void open()}
            disabled={busy || noDestination || !available || (isNew && (!text.trim() || text.length > 16000 || missing.length > 0))}>
            {isNew ? 'Open new draft in Codex' : 'Open selected conversation'}
          </button>
        </div>
      </footer>
    </dialog>
  )
}
