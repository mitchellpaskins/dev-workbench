import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { localCodexThreadId } from '../../../shared/codex-tracking'
import type { CodexTransferReply, CodexTransferRequest } from '../../../shared/codex-transfer'
import type { WorkItem } from '../../../shared/domain'
import { CopyCodexText } from './desktop'
import { useProduct } from '../../product'

const messages: Partial<Record<CodexTransferReply['status'], string>> = {
  unavailable: 'Could not open Codex Desktop.',
  'not-found': 'Could not find the saved chat. Try preparing a new Desktop draft.',
  conflict: 'The source chat or work item changed. Reopen the handoff before linking.',
  busy: 'Finish the current turn and clear any queued follow-up before continuing in Desktop.',
  'history-unavailable': 'Could not read the saved transcript for this chat.',
  'save-failed': 'Could not save the transcript to that location.'
}

export function ContinueDesktop({ id, workId, onLinked }: { id: string; workId?: string; onLinked?: (item: WorkItem) => void }) {
  const [open, setOpen] = useState(false)
  const { sharedCodex } = useProduct()
  const localId = localCodexThreadId(id)
  if (!sharedCodex || !localId) return null
  return <>
    <button type="button" className="action" onClick={() => setOpen(true)}>Continue in Desktop</button>
    {open && <DesktopTransferDialog id={localId} workId={workId} onLinked={onLinked} close={() => setOpen(false)} />}
  </>
}

function DesktopTransferDialog({ id, workId, onLinked, close }: {
  id: string; workId?: string; onLinked?: (item: WorkItem) => void; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const client = useQueryClient()
  const [nextAction, setNextAction] = useState('')
  const [destination, setDestination] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [exported, setExported] = useState<Extract<CodexTransferReply, { status: 'exported' }>>()
  const info = useQuery({
    queryKey: ['codex-desktop-transfer', id, workId], gcTime: 0, retry: false,
    queryFn: async () => {
      const reply = await window.workbench.codexTransfer({ action: 'inspect', id, workId })
      if (reply.status !== 'context') throw new Error(messages[reply.status] ?? 'Could not prepare the handoff.')
      return reply
    }
  })
  const context = info.data
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  async function run(action: Exclude<CodexTransferRequest, { action: 'inspect' }>) {
    if (pending) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      const reply = await window.workbench.codexTransfer(action)
      if (reply.status === 'opened') setNotice('Opened the saved chat in Codex Desktop.')
      else if (reply.status === 'exported') setExported(reply)
      else if (reply.status === 'linked') {
        setDestination('')
        onLinked?.(reply.item)
        await client.invalidateQueries({ queryKey: ['overview'] })
        setNotice('Desktop chat linked to this work item.')
      } else if (reply.status !== 'cancelled') {
        setError(messages[reply.status] ?? 'Could not complete the Desktop handoff.')
        if (reply.status === 'busy') void info.refetch()
      }
    } catch {
      setError('Could not complete the Desktop handoff.')
    } finally {
      setPending(false)
    }
  }

  function link(event: FormEvent) {
    event.preventDefault()
    const target = localCodexThreadId(destination)
    if (target && context?.workId) void run({ action: 'link', id, workId: context.workId, destination: target })
  }

  return <dialog ref={dialog} className="item-dialog" aria-label="Continue in Desktop"
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); if (!pending) close() }}>
    <header className="dialog-heading">
      <h2>Continue in Desktop</h2>
      <button type="button" className="action" disabled={pending} onClick={close}>Close handoff</button>
    </header>
    <div className="desktop-transfer">
      {info.isPending && <p className="muted" aria-live="polite">Checking the chat and workspace…</p>}
      {info.error && <p className="error-text" role="alert">{info.error.message}</p>}
      {context && <>
        <h3>{context.title}</h3>
        {context.ticket && <p className="wrap-text">Asana · {context.ticket}</p>}
        {context.workspace && <p className="wrap-text">Workspace · <code>{context.workspace}</code></p>}
        {context.branch && <p>Branch · <code>{context.branch}</code></p>}
        {context.checklist.length > 0 && <p>Checklist · {context.checklist.filter(({ done }) => done).length} of {context.checklist.length} complete</p>}
        {context.busy && <div className="button-group">
          <p className="muted">{messages.busy}</p>
          <button type="button" className="action" disabled={info.isFetching || pending} onClick={() => void info.refetch()}>Check again</button>
        </div>}
        {context.sameChat && <button type="button" className="action" disabled={pending || context.busy || !context.desktopAvailable}
          onClick={() => void run({ action: 'open-existing', id, workId })}>Open same chat</button>}
        <label>Next action for Desktop
          <textarea rows={3} maxLength={1200} value={nextAction} disabled={pending}
            placeholder="What should Codex pick up in Desktop?" onChange={(event) => setNextAction(event.target.value)} />
        </label>
        <p className="muted">Save the transcript and work item context as a local Markdown file. Desktop opens an unsent draft that points to it.</p>
        <button type="button" className="action primary" disabled={pending || context.busy}
          onClick={() => void run({ action: 'export-draft', id, workId, nextAction })}>
          {pending ? 'Working…' : context.desktopAvailable ? 'Save transcript and open draft' : 'Save transcript and prepare draft'}
        </button>
        {exported && <section aria-label="Exported handoff">
          <p>{exported.opened ? 'Desktop draft opened.' : 'The draft is ready to copy into Desktop.'}</p>
          <p className="wrap-text"><code>{exported.path}</code></p>
          {exported.partial && <p className="muted">The file contains an excerpt of the saved transcript.</p>}
          <CopyCodexText text={exported.prompt} label="Copy Desktop draft" success="Draft copied." />
        </section>}
        {context.workId && <details open={exported ? true : undefined}>
          <summary>Link a Desktop chat to this work item</summary>
          <p className="muted">After sending the draft in Desktop, copy the new chat link and paste it here.</p>
          <form onSubmit={link}>
            <label>Desktop chat link or ID<input value={destination} maxLength={256} disabled={pending}
              onChange={(event) => setDestination(event.target.value)} /></label>
            <button type="submit" className="action" disabled={pending || !localCodexThreadId(destination)}>Link Desktop chat</button>
          </form>
        </details>}
      </>}
      {notice && <p aria-live="polite">{notice}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>
  </dialog>
}
