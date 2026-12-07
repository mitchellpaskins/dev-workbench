import { chatProviders } from '../../../shared/ai-chat'
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { asanaRef } from '../../../shared/asana'
import { maxLiveImages, type CodexLiveAction, type CodexLiveReply, type LiveChat, type LiveImage, type LivePrompt, type QueuedMessage } from '../../../shared/codex-live'
import { localCodexThreadId } from '../../../shared/codex-tracking'
import type { WorkItem } from '../../../shared/domain'
import type { WorkspaceReference } from '../../../shared/transcript-links'
import { TranscriptFile, type PreviewState } from './TranscriptFile'
import { TranscriptMarkdown } from './TranscriptMarkdown'
import { TranscriptSearch } from './TranscriptSearch'
import { ChangesPanel } from './ChangesPanel'
import { ContinueDesktop } from './ContinueDesktop'
import { CheckoutPicker, useChatWorktree, WorktreeDetails, worktreeMessages } from './ChatWorktree'
import type { WorktreeChoice } from '../../../shared/codex-worktree'
import { activeKey, useNavigation, type ChatTab, type ChatTarget } from '../../navigation'
import { sendChatOnEnter } from '../../chat-input'

const liveStatusKey = ['codex-live-statuses']
type Draft = { text: string; model: string; effort: string; images: LiveImage[]; unconfirmed: boolean }
const emptyDraft: Draft = { text: '', model: '', effort: '', images: [], unconfirmed: false }
const drafts = new Map<string, Draft>()
const decisionLabels = { accept: 'Approve once', acceptForSession: 'Allow for this session', decline: 'Decline', cancel: 'Cancel request' }
const messages: Partial<Record<CodexLiveReply['status'], string>> = {
  ...worktreeMessages,
  unavailable: 'Could not reach the configured Codex App Server.',
  'not-found': 'This chat is unavailable on the configured server. Try Continue in Desktop for a Desktop chat.',
  busy: 'The chat changed or is busy. Check its latest state and try again.',
  conflict: 'Something changed while you were working. Refresh and try again.',
  'invalid-path': 'The work item’s repository must be an existing absolute directory.',
  'invalid-attachment': 'Pick up to eight PNG, JPEG or WebP images totalling 20 MB. If an image changed, remove it and attach it again.',
  'invalid-options': 'The selected model or reasoning effort is unavailable for this message. Check your model and image selections.',
  'invalid-message': 'Enter a message or include an image.',
  rejected: 'The Codex App Server rejected the request.',
  unconfirmed: 'Delivery could not be confirmed. Check the transcript before sending again.'
}

export function useLiveStatuses(enabled: boolean) {
  return useQuery({
    queryKey: liveStatusKey, enabled, refetchInterval: 1250,
    queryFn: async () => {
      const response = await window.workbench.codexLive({ action: 'statuses' })
      return response.status === 'statuses' ? response.chats : []
    }
  })
}

export function LiveChatButton({ id, title, work, onUpdated, onCreated, targets, chooseWorktree = false, primary = false }: {
  id?: string
  title?: string
  work?: WorkItem
  onUpdated?: (item: WorkItem) => void
  onCreated?: (id: string) => Promise<boolean>
  targets?: ChatTarget[]
  chooseWorktree?: boolean
  primary?: boolean
}) {
  const openChat = useNavigation((state) => state.openChat)
  const [configuring, setConfiguring] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const queryClient = useQueryClient()
  const threadId = id && localCodexThreadId(id)
  if (id && !threadId) return null

  function begin() {
    if (threadId) {
      openChat({ id: threadId, title: title ?? 'Codex chat' }, { workId: work?.id, targets })
      return
    }
    setError('')
    if (work?.repository || chooseWorktree) setConfiguring(true)
    else void launch()
  }

  async function launch(choice?: WorktreeChoice) {
    setBusy(true)
    setError('')
    try {
      const reply = await window.workbench.codexLive({
        action: 'create', work: work && { id: work.id, updatedAt: work.updatedAt },
        ...(choice ? { worktree: choice } : {})
      })
      if (reply.status === 'created') {
        setConfiguring(false)
        if (reply.item) onUpdated?.(reply.item)
        const projectLinked = onCreated ? await onCreated(reply.id).catch(() => false) : true
        const task = asanaRef.safeParse(reply.item?.asana)
        if (task.success && !drafts.has(reply.id)) {
          drafts.set(reply.id, { ...emptyDraft, text: `Asana task ID: ${task.data.id}\n\n` })
        }
        openChat({ id: reply.id, title: 'New Codex chat' }, {
          workId: reply.item?.id, targets, linkConflict: Boolean(reply.linkConflict), projectLinkConflict: !projectLinked
        })
        void queryClient.invalidateQueries({ queryKey: liveStatusKey })
      } else {
        setError(reply.status === 'worktree-retained'
          ? 'Chat creation could not be confirmed. The checkout is still at ' + reply.path
          : messages[reply.status] ?? 'Could not create the chat.')
      }
    } catch {
      setError('Could not create the chat.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className={primary ? 'action primary' : 'action'} disabled={busy} onClick={begin}>
      {id ? 'Open live chat' : busy ? 'Creating…' : chooseWorktree ? 'New worktree chat…' : 'New Codex chat'}
    </button>
    {error && !configuring && <p className="error-text" role="alert">{error}</p>}
    {configuring && <CheckoutPicker work={work} busy={busy} error={error} create={(choice) => void launch(choice)}
      close={() => { setConfiguring(false); setError('') }} />}
  </>
}

export function LiveChatLookup() {
  const [value, setValue] = useState('')
  const openChat = useNavigation((state) => state.openChat)
  const id = localCodexThreadId(value)
  return <>
    <form className="button-group" onSubmit={(event) => {
      event.preventDefault()
      if (id) openChat({ id, title: 'Codex chat' })
    }}>
      <input aria-label="Chat link or ID" placeholder="Chat link or ID" value={value} onChange={(event) => setValue(event.target.value)} />
      <button type="submit" className="action" disabled={!id}>Open by link</button>
    </form>
  </>
}

export function LiveChatWorkspace({ tab, active, targets = tab.targets ?? [] }: {
  tab: ChatTab; active: boolean; targets?: ChatTarget[]
}) {
  const openChat = useNavigation((state) => state.openChat)
  const close = useNavigation((state) => state.close)
  const [find, setFind] = useState({ open: false, request: 0 })
  const openFind = useCallback(() => setFind(({ request }) => ({ open: true, request: request + 1 })), [])
  const closeFind = useCallback(() => setFind((previous) => ({ ...previous, open: false })), [])
  const options = new Map([[tab.id, tab], ...targets.map((item) => [item.id, item] as const)])
  return <section className="live-chat-workspace" aria-label="Live Codex chat"
    onKeyDown={(event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        openFind()
      } else if (event.key === 'Escape' && find.open) closeFind()
    }}>
    <header className="dialog-heading">
      <h2>{tab.title}</h2>
      <button type="button" className="action" onClick={() => close(tab.key)}>Close chat</button>
    </header>
    {tab.linkConflict && <p className="error-text" role="alert">The work item changed during setup. The chat and its worktree were created. You can link the chat from the catalogue.</p>}
    {tab.projectLinkConflict && <p className="error-text" role="alert">The chat was created. Open Projects to link it manually.</p>}
    {options.size > 1 && <label className="live-switch">Chat
      <select value={tab.id} onChange={(event) => {
        const next = options.get(event.target.value)
        if (next) openChat(next, { workId: tab.workId, targets: [...options.values()] })
      }}>
        {[...options.values()].map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
    </label>}
    <LiveChatPanel id={tab.id} workId={tab.workId} active={active} find={find} openFind={openFind} closeFind={closeFind} />
  </section>
}

function LiveChatPanel({ id, workId, active, find, openFind, closeFind }: {
  id: string
  workId?: string
  active: boolean
  find: { open: boolean; request: number }
  openFind: () => void
  closeFind: () => void
}) {
  const queryKey = ['codex-live', id]
  const current = useRef<LiveChat | null>(null)
  const [draft, setDraft] = useState(() => drafts.get(id) ?? emptyDraft)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<PreviewState>()
  const [showChanges, setShowChanges] = useState(false)
  const previewRequest = useRef(0)
  const previewOrigin = useRef<HTMLElement | null>(null)
  const findButton = useRef<HTMLButtonElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const client = useQueryClient()
  const query = useQuery({
    queryKey, enabled: active, staleTime: 0, gcTime: 0, retry: false, refetchOnMount: 'always',
    queryFn: async () => {
      const response = current.current
        ? await window.workbench.codexLive({ action: 'read', id, revision: current.current.revision })
        : await window.workbench.codexLive({ action: 'open', id })
      if (response.status === 'unchanged' && current.current) return current.current
      if (response.status !== 'chat') throw new Error(messages[response.status] ?? 'Could not open this chat.')
      current.current = response.chat
      return response.chat
    },
    refetchInterval: (query) => query.state.data?.running ? 300 : query.state.data ? 1000 : false
  })
  const chat = query.data
  const worktree = useChatWorktree(id, Boolean(chat))
  const workspaceRemoved = Boolean(worktree.data?.removed)
  const ready = Boolean(chat?.connected && chat.ready && !query.isError)
  const activeTurn = chat?.activeTurnId
  const modelList = useQuery({
    queryKey: ['codex-live-models', id], enabled: ready, retry: false, staleTime: 60_000,
    queryFn: async () => {
      const response = await window.workbench.codexLive({ action: 'models', id })
      if (response.status !== 'models') throw new Error('Model options are unavailable.')
      return response.models
    }
  })
  const models = modelList.data ?? []
  const selectedModel = chat?.running ? chat.model : draft.model || chat?.model
  const model = selectedModel ? models.find(({ model }) => model === selectedModel) : models.find(({ isDefault }) => isDefault)
  const supportsImages = model?.supportsImages !== false
  const canSubmit = ready && !workspaceRemoved && !pending && !draft.unconfirmed &&
    (Boolean(draft.text.trim()) || draft.images.length > 0) &&
    (supportsImages || !draft.images.length) && (!chat?.running || Boolean(activeTurn))
  useLayoutEffect(() => {
    if (active && follow.current && !find.open && !preview) end.current?.scrollIntoView({ block: 'end' })
  }, [active, chat?.revision, find.open, preview])
  useLayoutEffect(() => {
    if (!find.open || !preview) return
    previewRequest.current++
    setPreview(undefined)
  }, [find.open, preview])

  const stopFollowing = useCallback(() => { follow.current = false }, [])
  const openFile = useCallback(async (reference: WorkspaceReference) => {
    const request = ++previewRequest.current
    previewOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    stopFollowing()
    closeFind()
    setPreview({ reference })
    const response = await window.workbench.codexLive({ action: 'preview-file', id, ref: reference }).catch(() => null)
    if (request !== previewRequest.current) return
    if (response?.status === 'file-preview') {
      setPreview({ reference, file: response.preview })
      return
    }
    const error = response?.status === 'outside-workspace' ? 'This file is outside the chat’s workspace.'
      : response?.status === 'preview-too-large' ? 'This file is too large to preview.'
      : 'This workspace file could not be opened as text.'
    setPreview({ reference, error })
  }, [id, closeFind, stopFollowing])

  const openWeb = useCallback(async (url: string) => {
    const response = await window.workbench.codexLive({ action: 'open-web-link', id, url }).catch(() => null)
    if (response?.status !== 'ok') setError('Could not open the link in your browser.')
  }, [id])

  function backToTranscript() {
    previewRequest.current++
    setPreview(undefined)
    requestAnimationFrame(() => previewOrigin.current?.focus({ preventScroll: true }))
  }

  function finishFind() {
    closeFind()
    findButton.current?.focus({ preventScroll: true })
  }

  function changeDraft(changes: Partial<Draft>) {
    const next = { ...(drafts.get(id) ?? emptyDraft), ...changes }
    setDraft(next)
    if (next.text || next.model || next.effort || next.images.length || next.unconfirmed) drafts.set(id, next)
    else drafts.delete(id)
  }

  function addReviewToDraft(text: string) {
    const next = [(drafts.get(id)?.text ?? '').trimEnd(), text].filter(Boolean).join('\n\n')
    if (next.length > 16000) return false
    changeDraft({ text: next })
    return true
  }

  function refreshVisibleChat() {
    if (activeKey(useNavigation.getState()) === 'codex:' + id) return query.refetch()
  }

  async function execute(action: CodexLiveAction) {
    setPending(true)
    setError('')
    try {
      const response = await window.workbench.codexLive(action)
      let accepted = true
      if (response.status === 'sent') {
        if (action.action === 'steer') changeDraft({ text: '', images: [], unconfirmed: false })
        if (action.action === 'send') changeDraft(emptyDraft)
        follow.current = true
      } else if (response.status === 'queued') {
        changeDraft(emptyDraft)
      } else if (response.status === 'images') {
        changeDraft({ images: [...draft.images, ...response.images] })
        return true
      } else if (response.status === 'files') {
        const references = response.files.map((path) => 'Workspace file: ' + JSON.stringify(path)).join('\n')
        const text = [draft.text.trimEnd(), references].filter(Boolean).join('\n\n')
        if (text.length <= 16000) changeDraft({ text })
        else setError('These file references would make your message too long.')
        return true
      } else if (response.status === 'cancelled') {
        return false
      } else if (response.status === 'chat') {
        current.current = response.chat
        client.setQueryData(queryKey, response.chat)
      } else if (response.status !== 'ok') {
        accepted = false
        setError(response.status === 'invalid-path' && action.action === 'pick-files'
          ? 'Select files inside the chat’s workspace.'
          : messages[response.status] ?? 'Could not complete the chat action.')
        if (response.status === 'unconfirmed' && action.action !== 'send-queued') changeDraft({ unconfirmed: true })
      }
      await Promise.all([refreshVisibleChat(), client.invalidateQueries({ queryKey: liveStatusKey })])
      return accepted
    } catch {
      setError('Could not complete the chat action. Check the chat before retrying.')
      return false
    } finally {
      setPending(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    const message = { id, text: draft.text, ...(draft.images.length ? { imageIds: draft.images.map(({ id }) => id) } : {}) }
    void execute(activeTurn ? { action: 'steer', ...message, turnId: activeTurn } : {
      action: 'send', ...message, ...(draft.model ? { model: draft.model } : {}), ...(draft.effort ? { effort: draft.effort } : {})
    })
  }

  function enqueue() {
    if (!activeTurn || !canSubmit || chat?.queue) return
    void execute({
      action: 'queue', id, turnId: activeTurn, text: draft.text,
      ...(draft.images.length ? { imageIds: draft.images.map(({ id }) => id) } : {}),
      ...(draft.model ? { model: draft.model } : {}),
      ...(draft.effort ? { effort: draft.effort } : {})
    })
  }

  return <>
    <div className="live-chat-meta">
      <span role="status">{query.isPending ? 'Opening chat…' : !ready ? 'Disconnected' :
        chat?.attention || chat?.approvals.length ? 'Needs attention' : chat?.running ? 'Running' : 'Ready'}</span>
      {chat?.name && <span className="wrap-text">{chat.name}</span>}
      {chat?.cwd && <span className="muted wrap-text">{chat.cwd}</span>}
      <button type="button" className="action transcript-find-button" ref={findButton} disabled={!chat || Boolean(preview)}
        onClick={openFind}>Find in chat</button>
      <button type="button" className="action" aria-expanded={showChanges} disabled={!ready || !chat?.cwd || workspaceRemoved}
        onClick={() => setShowChanges((visible) => !visible)}>Changes</button>
      <ContinueDesktop id={id} workId={workId} />
      {!ready && !query.isPending && <button type="button" className="action" disabled={query.isFetching}
        onClick={() => { current.current = null; void query.refetch() }}>Reconnect</button>}
    </div>
    {query.error && <p className="error-text" role="alert">{query.error.message}</p>}
    {worktree.data && <WorktreeDetails id={id} worktree={worktree.data} canRemove={ready && !chat?.running && !chat?.queue && !pending}
      onRemoved={() => { setShowChanges(false); void worktree.refetch() }} />}
    {find.open && !preview && <TranscriptSearch container={transcript} items={chat?.items} active={active}
      focusRequest={find.request} onNavigate={stopFollowing} close={finishFind} />}
    <div className="live-chat-body" data-changes={showChanges || undefined} data-preview={Boolean(preview) || undefined}>
      <div className="live-chat-reading">
        {preview && <TranscriptFile preview={preview} close={backToTranscript} />}
        <div className="live-transcript" role="region" aria-label="Chat transcript" ref={transcript} hidden={Boolean(preview)} onScroll={() => {
          const element = transcript.current
          if (element) follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64
        }}>
          {chat?.hasOlder && <button type="button" className="action" disabled={pending || !ready}
            onClick={() => { follow.current = false; void execute({ action: 'older', id }) }}>Load earlier turns</button>}
          {chat?.historyUnavailable && <p className="muted">Saved history could not be loaded. Live updates are shown as they arrive.</p>}
          {chat && !chat.items.length && !chat.running && <p className="muted">Send a message to get started.</p>}
          {chat?.items.map((item) => item.kind === 'activity' ? <details key={item.id} className="live-tool">
            <summary>{item.title}{item.status ? ' · ' + item.status : ''}</summary>
            {item.text && <pre className="wrap-text" data-search-content>{item.text}</pre>}
          </details> : <article key={item.id} className="live-message" data-kind={item.kind}>
            <strong>{item.title}</strong>
            {(item.text || !item.images?.length) && <TranscriptMarkdown text={item.text || '…'} onFile={openFile} onWeb={openWeb} />}
            {Boolean(item.images?.length) && <ul className="live-attachments" aria-label="Sent images" data-search-content>
              {item.images?.map((name, index) => <li key={index} className="pill wrap-text">{name}</li>)}
            </ul>}
          </article>)}
          <div ref={end} />
        </div>
      </div>
      {showChanges && <ChangesPanel id={id} canSend={ready && !chat?.running && !pending} openFile={openFile}
        addToDraft={addReviewToDraft} close={() => setShowChanges(false)} sent={() => {
          follow.current = true
          void refreshVisibleChat()
          void client.invalidateQueries({ queryKey: liveStatusKey })
        }} />}
    </div>
    {chat?.notice && <p className="muted">{chat.notice}</p>}
    {chat?.attention && !chat.approvals.length && ready && <p className="muted">Codex is waiting for input. Check the client that started this turn if no request appears here.</p>}
    {chat?.approvals.map((prompt) => <Prompt key={JSON.stringify(prompt.id)} prompt={prompt} id={id}
      disabled={!ready || pending} execute={execute} />)}
    {chat?.queue && <QueueCard key={chat.queue.id} id={id} queue={chat.queue} pending={pending}
      canSend={ready && !chat.running && !workspaceRemoved} execute={execute} />}
    {error && <p className="error-text" role="alert">{error}</p>}
    <form className="live-composer" onSubmit={submit}>
      <label>Message Codex<textarea rows={3} value={draft.text} maxLength={16000} disabled={pending}
        onKeyDown={sendChatOnEnter} onChange={(event) => changeDraft({ text: event.target.value })} /></label>
      {Boolean(draft.images.length) && <ul className="live-attachments" aria-label="Images to send">
        {draft.images.map((image) => <li className="pill" key={image.id}>
          <span className="wrap-text">{image.name}</span>
          <button type="button" className="action quiet" disabled={pending} aria-label={'Remove ' + image.name}
            onClick={() => {
              changeDraft({ images: draft.images.filter(({ id }) => id !== image.id) })
              void window.workbench.codexLive({ action: 'discard-image', id, imageId: image.id }).catch(() => {})
            }}>×</button>
        </li>)}
      </ul>}
      {!supportsImages && Boolean(draft.images.length) && <p className="muted">Choose a model that supports images or remove them to send.</p>}
      <div className="live-composer-options">
        {chatProviders.codex.capabilities.modelSelection && models.length > 0 && <>
          <label>Model
            <select aria-label="Model" value={draft.model} disabled={!ready || pending || chat?.running} onChange={(event) =>
              changeDraft({ model: event.target.value, effort: '' })}>
              <option value="">{chat?.model ? 'Current · ' + (models.find(({ model }) => model === chat.model)?.displayName ?? chat.model) : 'Chat default'}</option>
              {draft.model && !models.some(({ model }) => model === draft.model) && <option value={draft.model} disabled>{draft.model} · Unavailable</option>}
              {models.map(({ model, displayName }) => <option key={model} value={model}>{displayName}</option>)}
            </select>
          </label>
          {chatProviders.codex.capabilities.reasoningEffort && <label>Reasoning effort
            <select aria-label="Reasoning effort" value={draft.effort} disabled={!ready || pending || chat?.running || !model?.efforts.length}
              onChange={(event) => changeDraft({ effort: event.target.value })}>
              <option value="">{draft.model ? 'Model default' + (model?.defaultEffort ? ' · ' + model.defaultEffort : '') :
                'Current' + (chat?.effort ? ' · ' + chat.effort : '')}</option>
              {model?.efforts.map(({ value, description }) => <option key={value} value={value} title={description}>{value}</option>)}
            </select>
          </label>}
        </>}
        <button type="button" className="action" disabled={!ready || workspaceRemoved || pending || !supportsImages || draft.images.length >= maxLiveImages}
          onClick={() => void execute({ action: 'pick-images', id, existing: draft.images.map(({ id }) => id) })}>Attach images…</button>
        <button type="button" className="action" disabled={!ready || workspaceRemoved || pending || !chat?.cwd}
          onClick={() => void execute({ action: 'pick-files', id })}>Reference files…</button>
      </div>
      {ready && modelList.isError && <div className="button-group">
        <p className="muted">Model options are unavailable.</p>
        {(draft.model || draft.effort) && <button type="button" className="action" disabled={pending}
          onClick={() => changeDraft({ model: '', effort: '' })}>Use current model settings</button>}
      </div>}
      <div className="button-group">
        <button type="submit" className="primary action" disabled={!canSubmit} aria-keyshortcuts="Enter">
          {chat?.running ? 'Steer current turn' : 'Send message'}
        </button>
        {activeTurn && <button type="button" className="action" disabled={!canSubmit || Boolean(chat.queue)}
          onClick={enqueue}>Queue for next turn</button>}
        {activeTurn && <button type="button" className="action" disabled={!ready || pending}
          onClick={() => void execute({ action: 'stop', id, turnId: activeTurn })}>Stop turn</button>}
        {draft.unconfirmed && <button type="button" className="action"
          onClick={() => changeDraft({ unconfirmed: false })}>I’ve checked the transcript</button>}
      </div>
    </form>
  </>
}

function QueueCard({ id, queue, pending, canSend, execute }: {
  id: string
  queue: QueuedMessage
  pending: boolean
  canSend: boolean
  execute: (action: CodexLiveAction) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const editable = queue.state === 'queued' || queue.state === 'paused'
  const text = draft ?? queue.text
  const actions = { id, queueId: queue.id }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    if (await execute({ action: 'edit-queued', ...actions, text })) setDraft(null)
  }

  return <section className="live-queue" aria-label="Queued follow-up">
    <div className="button-group">
      <strong>Queued follow-up</strong>
      <span className="muted">{queue.editing ? 'On hold while editing' : {
        queued: 'Waiting for the current turn', sending: 'Sending…', paused: 'Paused', unconfirmed: 'Delivery unconfirmed'
      }[queue.state]}</span>
    </div>
    {queue.detail && <p className="muted">{queue.detail}</p>}
    {queue.editing ? <form onSubmit={(event) => void save(event)}>
      <label>Queued message<textarea rows={2} maxLength={16000} value={text} disabled={pending}
        onChange={(event) => setDraft(event.target.value)} /></label>
      <div className="button-group">
        <button type="submit" className="action primary" disabled={pending || !(text.trim() || queue.images.length)}>Save queued message</button>
        <button type="button" className="action" disabled={pending} onClick={async () => {
          if (await execute({ action: 'edit-queue-cancel', ...actions })) setDraft(null)
        }}>Discard edits</button>
        <button type="button" className="action" disabled={pending}
          onClick={() => void execute({ action: 'cancel-queued', ...actions })}>Remove from queue</button>
      </div>
    </form> : <>
      {queue.text && <p className="notes wrap-text live-queued-text">{queue.text}</p>}
      <div className="button-group">
        {editable && <button type="button" className="action" disabled={pending}
          onClick={() => void execute({ action: 'edit-queue-start', ...actions })}>Edit queued message</button>}
        {queue.state === 'paused' && <button type="button" className="action primary" disabled={pending || !canSend}
          onClick={() => void execute({ action: 'send-queued', ...actions })}>Send queued message</button>}
        {queue.state !== 'sending' && <button type="button" className="action" disabled={pending}
          onClick={() => void execute({ action: 'cancel-queued', ...actions })}>Remove from queue</button>}
      </div>
    </>}
    {Boolean(queue.images.length) && <ul className="live-attachments" aria-label="Queued images">
      {queue.images.map((name, index) => <li key={index} className="pill wrap-text">{name}</li>)}
    </ul>}
  </section>
}

function Prompt({ prompt, id, disabled, execute }: {
  prompt: LivePrompt
  id: string
  disabled: boolean
  execute: (action: CodexLiveAction) => Promise<boolean>
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  if (prompt.kind === 'approval') return <section className="live-prompt" aria-label={prompt.title}>
    <strong>{prompt.title}</strong>
    {prompt.detail && <pre className="wrap-text">{prompt.detail}</pre>}
    <div className="button-group">
      {prompt.decisions.map((decision) => <button key={decision} type="button" className="action" disabled={disabled}
        onClick={() => void execute({ action: 'approve', id, requestId: prompt.id, decision })}>{decisionLabels[decision]}</button>)}
    </div>
  </section>

  return <form className="live-prompt" aria-label="Codex questions" onSubmit={(event) => {
    event.preventDefault()
    void execute({ action: 'answer', id, requestId: prompt.id, answers })
  }}>
    {prompt.questions.map((question, index) => <label key={question.id}>{question.header} · {question.question}
      {question.options?.length && !question.isOther && !question.isSecret
        ? <select required value={answers[question.id] ?? ''} onChange={(event) =>
          setAnswers({ ...answers, [question.id]: event.target.value })}>
          <option value="">Choose an answer</option>
          {question.options.map(({ label, description }) => <option key={label} value={label}>{label}{description ? ' · ' + description : ''}</option>)}
        </select>
        : <input required maxLength={4000} type={question.isSecret ? 'password' : 'text'}
          list={!question.isSecret && question.options?.length ? 'codex-options-' + index : undefined}
          value={answers[question.id] ?? ''}
          onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} />}
      {!question.isSecret && question.isOther && question.options?.length ? <datalist id={'codex-options-' + index}>
        {question.options.map(({ label }) => <option key={label} value={label} />)}
      </datalist> : null}
    </label>)}
    <button type="submit" className="action" disabled={disabled}>Send answers</button>
  </form>
}
