import { useLayoutEffect, useRef, useState } from 'react'
import { promptActions, draftPromptAction, type PromptAction } from '../../../shared/prompt-actions'
import type { AsanaTask, CodexConversation, ExternalRef, PromptTemplate, TodoistTask, WorkItem } from '../../../shared/domain'
import type { CodexIngestReply, CodexSendReply } from '../../../shared/codex-send'
import type { CodexHandoffResult, WorkbenchSnapshot } from '../../../shared/ipc'
import { products } from '../../../shared/product'
import { findVariables, promptContext, resolvePrompt } from '../../../shared/prompt-context'
import { canOpenConversation, CopyCodexText, handoffMessage } from '../codex/desktop'
import { useChatWorktree } from '../codex/ChatWorktree'
import { useAsanaConnection, useAsanaTask } from '../asana/queries'
import { sourceRef, useOrganisation, workRef } from '../organisation/organisation'
import { sameRef } from '../work-items/work-items'
import { usePromptLibrary } from './queries'

const sendMessages: Record<CodexSendReply['status'], string> = {
  sent: 'Sent to Codex. The App Server started a turn.',
  busy: 'This chat is working on a turn. Wait for it to finish and try again.',
  'not-loaded': 'Open the live chat on the configured Codex App Server, then try again.',
  unavailable: 'Workbench could not connect to the configured Codex App Server.',
  rejected: 'Codex declined the message. Check the chat before trying again.',
  unconfirmed: 'Delivery is unconfirmed. Check the chat before sending this prompt again.'
}
function ingestMessage(result: CodexIngestReply) {
  switch (result.status) {
    case 'linked':
      return result.delivery === 'sent' ? 'Chat linked. Codex started the intake turn.' :
        result.delivery === 'rejected' ? 'Chat linked. Codex declined the prompt.' :
          'Chat linked. Check Codex for the intake prompt before sending it again.'
    case 'unavailable': return 'Connect Workbench to a shared Codex App Server to ingest this ticket.'
    case 'ineligible': return 'Ingest is available for a work item whose Asana ticket has no linked chat.'
    case 'invalid-path': return 'Choose an existing repository directory or untick Use repository path.'
    case 'conflict': return 'The work item changed. Reopen it to review the latest details.'
    case 'busy': return 'This ticket is already being ingested.'
    case 'rejected': return 'Codex declined to create the chat.'
    case 'unconfirmed': return 'Chat creation is unconfirmed. Check Codex before trying again.'
  }
}
const newDestination = 'new'
const threadKey = ({ scope, id }: ExternalRef) => JSON.stringify([scope, id])

export function PromptComposer({ item: fixedItem, snapshot, template: initialTemplate, ticket, chat, action, onIngested, close }: {
  item?: WorkItem
  snapshot: WorkbenchSnapshot
  template: PromptTemplate | null
  ticket?: AsanaTask
  chat?: WorkItem['conversations'][number]
  action?: PromptAction
  onIngested?: (item: WorkItem) => void
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const product = products[snapshot.product]
  const organisation = useOrganisation()
  const { data, isPending: loadingTemplates, isError: templateError } = usePromptLibrary(!action)
  const templates = data ?? (initialTemplate ? [initialTemplate] : [])
  const [templateId, setTemplateId] = useState(initialTemplate?.id ?? '')
  const template = templates.find(({ id }) => id === templateId)
  const [itemId, setItemId] = useState('')
  const availableItems = snapshot.workItems.filter(({ id }) => !organisation.archived(workRef(id)))
  const item = fixedItem ?? availableItems.find(({ id }) => id === itemId)
  const catalog = snapshot.codex.conversations.filter(({ ref }) => !organisation.archived(sourceRef('codex', ref)))
  type Link = WorkItem['conversations'][number]
  const linked = chat ? [chat] : item?.conversations
  const links = (linked ?? catalog.map(({ ref }): Link => ref)).filter((ref) => !organisation.archived(sourceRef('codex', ref)))
  const unique = [...new Map(links.map((link) => [threadKey(link), link])).values()]
  const options = unique.map((link): { link: Link; key: string; conversation?: CodexConversation } => ({
    link, key: threadKey(link), conversation: catalog.find(({ ref }) => sameRef(link, ref))
  }))
  const roles: readonly Link['role'][] = action ? promptActions[action].roles : template?.roles ?? []
  const preferred = options.find(({ link }) => roles.includes(link.role))
  const [destinationChoice, setDestination] = useState<string>()
  const isIngest = action === 'ingest' && Boolean(onIngested)
  const destination = chat ? threadKey(chat) : isIngest ? newDestination :
    destinationChoice ?? (item || !product.sharedCodex ? preferred?.key ?? options[0]?.key : undefined) ??
    (product.sharedCodex ? newDestination : '')
  const selected = options.find(({ key }) => key === destination)
  const checkoutId = selected && canOpenConversation(selected.link) ? selected.link.id : ''
  const checkout = useChatWorktree(checkoutId, Boolean(checkoutId))
  const worktree = checkout.data
  const ticketRef = item?.asana ?? null
  const asana = useAsanaConnection(!fixedItem && Boolean(ticketRef) && snapshot.mode === 'local')
  const details = useAsanaTask(ticketRef, !fixedItem && Boolean(ticketRef &&
    asana.data?.account?.selected.includes(ticketRef.scope)))
  const contextTicket = details.data ?? ticket ?? snapshot.asana.tasks.find(({ ref }) => sameRef(ticketRef, ref))
  const [usePath, setUsePath] = useState(Boolean(item?.repository))
  const [showText, setShowText] = useState(!initialTemplate || initialTemplate.preview || initialTemplate.submission === 'draft')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CodexHandoffResult>()
  const [ingestResult, setIngestResult] = useState<CodexIngestReply>()
  const [delivery, setDelivery] = useState<CodexSendReply['status']>()
  const [edited, setEdited] = useState<string>()
  const tasks = item?.todoist.map((link) => snapshot.todoist.tasks.find(({ ref }) => sameRef(link, ref)))
    .filter((task): task is TodoistTask => Boolean(task))
  const checkoutItem = item && worktree ? { ...item, repository: { path: worktree.cwd, branches: [worktree.branch] } } : item
  const resolution: { text: string; missing: string[] } = action
    ? { text: draftPromptAction(action, { item: checkoutItem, ticket: contextTicket }), missing: [] }
    : resolvePrompt(template?.body ?? '', promptContext(item, contextTicket, selected?.conversation, tasks,
      worktree ? { path: worktree.cwd, branch: worktree.branch } : undefined))
  const text = edited ?? resolution.text
  const missing = edited === undefined ? resolution.missing : findVariables(edited).filter((name) => resolution.missing.includes(name))
  const isNew = destination === newDestination
  const noDestination = !isNew && !selected
  const available = isNew
    ? snapshot.codex.capabilities.newDraft === 'available'
    : snapshot.codex.capabilities.openInDesktop === 'available' && Boolean(selected && canOpenConversation(selected.link))
  const directAvailable = snapshot.codex.capabilities.submit === 'available' && selected && canOpenConversation(selected.link)
  const validText = Boolean(text.trim()) && text.length <= 16000 && missing.length === 0 &&
    !(checkoutId && (checkout.isPending || checkout.isError))
  const canSend = directAvailable && !worktree?.removed && validText && showText && delivery !== 'sent' && delivery !== 'unconfirmed'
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
        ? await window.workbench.codexHandoff({ kind: 'new-draft', prompt: text, path: usePath ? item?.repository?.path : undefined })
        : await window.workbench.codexHandoff({ kind: 'existing', id: selected!.link.id })
      setResult(response)
    } catch {
      setResult('unavailable')
    } finally {
      setBusy(false)
    }
  }

  async function ingest() {
    if (!fixedItem || !onIngested || !validText || busy) return
    setIngestResult(undefined)
    setBusy(true)
    try {
      const reply = await window.workbench.codexIngest({
        itemId: fixedItem.id, updatedAt: fixedItem.updatedAt, text, useRepository: usePath
      })
      setIngestResult(reply)
      if (reply.status === 'linked') onIngested(reply.item)
    } catch {
      setIngestResult({ status: 'unconfirmed' })
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    if (!canSend || !selected || busy) return
    setBusy(true)
    setResult(undefined)
    setDelivery(undefined)
    try {
      const reply = await window.workbench.codexSend({ id: selected.link.id, text })
      setDelivery(reply.status)
    } catch {
      setDelivery('unconfirmed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="item-dialog" aria-labelledby="compose-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) close() }}>
      <header className="dialog-heading">
        <h2 id="compose-title">{action ? promptActions[action].label : template?.name ?? 'Prepare a Codex prompt'}</h2>
        <button type="button" className="action quiet" onClick={close} disabled={busy}>Close</button>
      </header>
      <div className="editor-body compose-body">
        {!action && <label>Prompt template
          <select aria-label="Prompt template" value={templateId} disabled={busy} onChange={(event) => {
            setTemplateId(event.target.value)
            setEdited(undefined)
            setShowText(true)
            setResult(undefined)
            setDelivery(undefined)
          }}>
            <option value="">{loadingTemplates && !templates.length ? 'Loading templates…' : 'Custom prompt'}</option>
            {templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        {!action && templateError && <p className="error-text" role="alert">Could not load the Prompt Library.</p>}
        {!fixedItem && availableItems.length > 0 && <label>Work item context
          <select value={item?.id ?? ''} disabled={busy} onChange={(event) => {
            const id = event.target.value
            setItemId(id)
            setDestination(undefined)
            setUsePath(Boolean(availableItems.find((entry) => entry.id === id)?.repository))
            setResult(undefined)
            setDelivery(undefined)
          }}>
            <option value="">None</option>
            {availableItems.map(({ id, title }) => <option value={id} key={id}>{title}</option>)}
          </select>
        </label>}
        {chat && <p className="wrap-text">Chat · {selected?.conversation?.title || chat.id}</p>}
        {!chat && !isIngest && <label>Destination
          <select value={destination} disabled={busy} onChange={(event) => {
            setDestination(event.target.value)
            setResult(undefined)
            setDelivery(undefined)
          }}>
            {noDestination && <option value={destination}>Select a destination</option>}
            {options.map(({ key, conversation, link }) => (
              <option value={key} key={key}>{conversation?.title ?? link.id} · {link.role ?? link.scope}</option>
            ))}
            {product.sharedCodex && <option value={newDestination}>New Codex chat · draft</option>}
          </select>
        </label>}
        {isNew ? (
          <>
            <p className="muted">{isIngest
              ? snapshot.codex.capabilities.create === 'available'
                ? 'Workbench will create a chat on the shared Codex App Server, link it to this work item, and send the intake prompt.'
                : 'Connect Workbench to a shared Codex App Server to create and link the chat.'
              : product.sharedCodex ? 'Codex Desktop will open a new composer. Send it there when ready.' +
                (item ? ' You can then link the resulting conversation to this work item.' : '')
                : 'Create a chat in The Study, then select it or copy this draft.'}</p>
            {item?.repository && <label className="check-field"><input type="checkbox" checked={usePath}
              onChange={(event) => { setUsePath(event.target.checked); setResult(undefined) }} disabled={busy} />Use repository path</label>}
            {isNew && usePath && item?.repository && <code className="wrap-text">{item?.repository.path}</code>}
          </>
        ) : (
          directAvailable
            ? <p className="muted">Send directly when this chat is open and idle on the configured Codex App Server.</p>
            : <p className="muted">{product.sharedCodex ? 'Copy the draft, then open the selected conversation and paste it into Codex Desktop.'
              : 'Open a live chat in The Study to send a prompt.'}</p>
        )}
        {template?.submission === 'immediate' && !directAvailable && <p className="muted">This template prefers direct sending. Choose a chat on the configured App Server to send it from {product.name}.</p>}
        {roleMismatch && <p className="muted">This template is usually used for {template?.roles.join(', ')}.</p>}
        {checkoutId && checkout.isError && <p className="error-text" role="alert">Could not verify this chat’s checkout. Reopen the prompt and try again.</p>}
        {worktree?.removed && <p className="muted">This chat’s worktree was removed.</p>}
        {product.sharedCodex && !isIngest && !available && <p className="muted">{snapshot.mode === 'demo' ? 'Desktop handoff is unavailable in demo mode.' : 'Desktop handoff is unavailable for this destination.'}</p>}
        {showText ? (
          <label>Prompt draft
            <textarea rows={9} maxLength={16000} value={text} disabled={busy} onChange={(event) => {
              setEdited(event.target.value)
              setResult(undefined)
              if (delivery === 'sent') setDelivery(undefined)
            }} />
          </label>
        ) : <button type="button" className="action" onClick={() => setShowText(true)}>Show draft</button>}
        {edited !== undefined && (template || action) && <button type="button" className="action quiet" onClick={() => {
          setEdited(undefined)
          setResult(undefined)
          if (delivery === 'sent') setDelivery(undefined)
        }}>{action ? 'Reset action draft' : 'Resolve from template again'}</button>}
        {missing.length > 0 && <p className="error-text" role="status">Fill in or remove {missing.join(', ')}.</p>}
        {text.length > 16000 && <p className="error-text">Shorten the draft to 16,000 characters.</p>}
      </div>
      <footer className="dialog-footer">
        {result && <p className={result === 'opened' ? 'muted' : 'error-text'} role={result === 'opened' ? 'status' : 'alert'}>
          {result === 'opened' && isNew ? 'Draft handed to Codex Desktop for your review.' : handoffMessage(result)}
        </p>}
        {ingestResult && <p role={ingestResult.status === 'linked' && ingestResult.delivery === 'sent' ? 'status' : 'alert'}>
          {ingestMessage(ingestResult)}
        </p>}
        {delivery && <p className={delivery === 'sent' ? 'muted' : 'error-text'} role={delivery === 'sent' ? 'status' : 'alert'}>
          {sendMessages[delivery]}
        </p>}
        <div className="editor-actions">
          {showText && <CopyCodexText text={text} label="Copy draft" success="Draft copied." disabled={busy} />}
          {isIngest && <button type="button" className="action primary" onClick={() => void ingest()}
            disabled={busy || !validText || snapshot.codex.capabilities.create !== 'available' ||
              ingestResult?.status === 'linked' || ingestResult?.status === 'unconfirmed'}>Create and link chat</button>}
          {product.sharedCodex && !isIngest && <button type="button" className={directAvailable ? 'action' : 'action primary'} onClick={() => void open()}
            disabled={busy || noDestination || !available || (isNew && !validText)}>
            {isNew ? 'Open new draft in Codex' : 'Open selected conversation'}
          </button>}
          {directAvailable && <button type="button" className="action primary" onClick={() => void send()} disabled={busy || !canSend}>
            Send to Codex
          </button>}
        </div>
      </footer>
    </dialog>
  )
}
