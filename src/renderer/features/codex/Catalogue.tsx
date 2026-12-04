import { useState, type ReactNode } from 'react'
import {
  conversationRole, type CodexConversation, type CodexHistory, type WorkItem
} from '../../../shared/domain'
import { codexOutcomeLabels, type CodexWatch, type LinkedCodexActivity } from '../../../shared/codex-tracking'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { OrganisationControls, PrioritySections } from '../organisation/Sections'
import { refKey, sourceRef, useOrganisation } from '../organisation/organisation'
import { ChatPromptActions } from '../prompts/ChatActions'
import { sameRef } from '../work-items/work-items'
import { RecordedResult, useCodexWatchAction } from './tracking'
import { CopyCodexText, OpenConversation } from './desktop'
import { LiveChatButton, LiveChatLookup } from './LiveChat'
import { ContinueDesktop } from './ContinueDesktop'
import { products } from '../../../shared/product'
import { ContextView } from '../../Workspace'
import { useNavigation, type ChatTarget } from '../../navigation'
import type { LiveRuntime } from '../../../shared/codex-live'
import { workActivity, WorkActivityDots } from '../work-items/activity'

const activityDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
type Role = (typeof conversationRole.options)[number]
const conversationKey = ({ ref }: CodexConversation) => refKey(sourceRef('codex', ref))
export type CatalogueFocus = { key: string; fallback?: CodexConversation }

function groupByRepository(conversations: CodexConversation[]) {
  const groups = new Map<string, CodexConversation[]>()
  for (const conversation of conversations) {
    const key = conversation.git?.originUrl || conversation.cwd || 'No workspace recorded'
    const entries = groups.get(key) ?? []
    entries.push(conversation)
    groups.set(key, entries)
  }
  return groups
}

export function CodexCatalogue({ snapshot, refresh, settings, onLinked, watches, linkedActivity, focus, onOpenItem, liveChats, liveStatus, generalChats }: {
  snapshot: WorkbenchSnapshot
  refresh: () => Promise<unknown>
  settings: () => void
  onLinked: (item: WorkItem) => void
  watches: CodexWatch[]
  linkedActivity: Map<string, LinkedCodexActivity>
  focus: CatalogueFocus
  onOpenItem: (id: string) => void
  liveChats: ChatTarget[]
  liveStatus: Map<string, LiveRuntime>
  generalChats?: ReactNode
}) {
  const organisation = useOrganisation()
  const [search, setSearch] = useState('')
  const [selection, setSelection] = useState({ focus, id: focus.key })
  const [filter, setFilter] = useState('all')
  const [refreshing, setRefreshing] = useState(false)
  const available = snapshot.codex.capabilities.discovery === 'available'
  const watching = new Map(watches.map((watch) => [watch.id, watch]))
  const linkedIds = new Set(snapshot.workItems.flatMap((item) => item.conversations.map((ref) => JSON.stringify([ref.scope, ref.id]))))
  const known = new Set(snapshot.codex.conversations.map(({ ref }) => ref.id))
  const term = search.trim().toLowerCase()
  const conversations = snapshot.codex.conversations.filter((conversation) => {
    const { ref } = conversation
    if (organisation.archived(sourceRef('codex', ref))) return false
    const watch = ref.scope === 'local' ? watching.get(ref.id) : undefined
    if (filter === 'watched' && !watch) return false
    if (filter === 'unread' && !watch?.unread) return false
    if (filter === 'linked' && !linkedIds.has(JSON.stringify([ref.scope, ref.id]))) return false
    return [conversation.title, conversation.cwd, ref.id, conversation.git?.branch, conversation.git?.originUrl]
      .some((value) => value?.toLowerCase().includes(term))
  }).sort((a, b) => organisation.comparePriority(sourceRef('codex', a.ref), sourceRef('codex', b.ref)))
  const unavailable = available && !term && ['watched', 'unread'].includes(filter)
    ? watches.filter((watch) => !known.has(watch.id) && (filter !== 'unread' || watch.unread)) : []
  const selectedId = selection.focus === focus ? selection.id : focus.key
  const explicit = selectedId === focus.key && selectedId ? snapshot.codex.conversations.find((conversation) =>
    conversationKey(conversation) === selectedId && !organisation.archived(sourceRef('codex', conversation.ref))) ?? focus.fallback : undefined
  const selected = conversations.find((conversation) => conversationKey(conversation) === selectedId) ?? explicit ?? conversations[0]
  const activeChats = liveChats.filter(({ id, title }) => title.toLowerCase().includes(term) || id.includes(term))

  async function update() {
    setRefreshing(true)
    try {
      await refresh()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <ContextView sidebar={
      <section className="prompt-list" aria-label="Conversation catalogue">
        <div className="list-tools">
          <input type="search" aria-label="Search conversations" placeholder="Search conversations" value={search}
            onChange={(event) => { setSearch(event.target.value); setSelection({ focus, id: '' }) }} />
          {available && <button type="button" className="action" onClick={() => void update()} disabled={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>}
        </div>
        {snapshot.codex.capabilities.events === 'available' && <div className="button-group">
          <LiveChatButton />
          <LiveChatButton chooseWorktree />
          <LiveChatLookup />
        </div>}
        {activeChats.length > 0 && <LiveChatList chats={activeChats} status={liveStatus} />}
        {generalChats}
        {available && <label className="codex-filter">Show
          <select value={filter} onChange={(event) => { setFilter(event.target.value); setSelection({ focus, id: '' }) }}>
            <option value="all">All recent</option>
            <option value="linked">Linked to work</option>
            <option value="watched">Watched ({watches.length})</option>
            <option value="unread">Unread results ({watches.filter(({ unread }) => unread).length})</option>
          </select>
        </label>}
        {!available && snapshot.mode === 'local' && (
          <>
            <p className="muted">Enable local discovery to browse saved Codex conversations.</p>
            <button type="button" className="action" onClick={settings}>Open settings</button>
          </>
        )}
        {available && snapshot.codex.state === 'degraded' && <p role="alert">Could not read the local Codex catalogue. Refresh to retry.</p>}
        {available && snapshot.codex.state !== 'degraded' && !conversations.length && !unavailable.length && <p className="muted">
          {term || filter !== 'all' ? 'No matching conversations.' : 'No compatible recent conversations found.'}
        </p>}
        <PrioritySections kind="codex" items={conversations} reference={({ ref }) => sourceRef('codex', ref)}>
          {(group) => [...groupByRepository(group)].map(([repository, entries]) => (
            <section className="conversation-group" key={repository}>
              <h2>{repository}</h2>
              <ul>{entries.map((conversation) => <li key={conversationKey(conversation)}>
                <button type="button" className="work-row" aria-pressed={selected === conversation}
                  onClick={() => setSelection({ focus, id: conversationKey(conversation) })}>
                  <span>{conversation.title ?? conversation.ref.id}</span>
                  <small>{activityDate.format(new Date(conversation.updatedAt))}
                    {conversation.ref.scope === 'local' && <WatchLabel watch={watching.get(conversation.ref.id)} />}
                  </small>
                </button>
              </li>)}</ul>
            </section>
          ))}
        </PrioritySections>
        {unavailable.length > 0 && <UnavailableWatches entries={unavailable} handoff={snapshot.codex.capabilities.openInDesktop === 'available'} />}
      </section>
    }>
      {selected && <ConversationDetail key={conversationKey(selected)} conversation={selected} snapshot={snapshot} onLinked={onLinked}
        onOpenItem={onOpenItem} watch={selected.ref.scope === 'local' ? watching.get(selected.ref.id) : undefined}
        linked={selected.ref.scope === 'local' ? linkedActivity.get(selected.ref.id) : undefined} />}
      {!selected && <p className="empty">{snapshot.codex.capabilities.events === 'available' ? 'Select a chat or start a new one.' : 'Select a saved conversation to view its details.'}</p>}
    </ContextView>
  )
}

export function LiveChatList({ chats, active, status }: {
  chats: ChatTarget[]; active?: string; status: Map<string, LiveRuntime>
}) {
  const openChat = useNavigation((state) => state.openChat)
  return <section className="conversation-group" aria-label="Live chats">
    <h2>Live chats</h2>
    <ul>{chats.map((chat) => {
      const runtime = status.get(chat.id)
      const activity = workActivity([undefined], [runtime])
      return <li key={chat.id}><button type="button" className="work-row" aria-pressed={chat.id === active}
        title={chat.id} onClick={() => openChat(chat)}><span>{chat.title}</span>
        {activity.length > 0 ? <WorkActivityDots value={activity} showLabels /> : runtime && <small>Ready</small>}
      </button></li>
    })}</ul>
  </section>
}

function WatchLabel({ watch }: { watch?: CodexWatch }) {
  if (!watch) return null
  return <span className={watch.unread ? 'new-result' : undefined}>
    {' · '}{watch.result ? codexOutcomeLabels[watch.result.outcome] : 'Watched'}{watch.unread ? ' · New' : ''}
  </span>
}

function UnavailableWatches({ entries, handoff }: { entries: CodexWatch[]; handoff: boolean }) {
  const action = useCodexWatchAction()
  return (
    <section className="conversation-group">
      <h2>Outside the recent catalogue</h2>
      <ul>{entries.map((watch) => (
        <li key={watch.id} className="detached-watch">
          <p className="wrap-text">{watch.id}<WatchLabel watch={watch} /></p>
          <div className="button-group">
            <OpenConversation reference={{ scope: 'local', id: watch.id }} available={handoff} />
            {watch.unread && watch.result && <button type="button" className="action" disabled={action.isPending}
              onClick={() => watch.result && action.mutate({ action: 'seen', id: watch.id, turnId: watch.result.turnId })}>Mark as read</button>}
            <button type="button" className="action" disabled={action.isPending}
              onClick={() => action.mutate({ action: 'watch', id: watch.id, enabled: false })}>Stop watching</button>
          </div>
          <OrganisationControls reference={sourceRef('codex', { scope: 'local', id: watch.id })} title={watch.id} />
        </li>
      ))}</ul>
      {action.error && <p className="error-text" role="alert">{action.error.message}</p>}
    </section>
  )
}

function ConversationDetail({ conversation, snapshot, onLinked, watch, linked: activity, onOpenItem }: {
  conversation: CodexConversation
  snapshot: WorkbenchSnapshot
  onLinked: (item: WorkItem) => void
  watch?: CodexWatch
  linked?: LinkedCodexActivity
  onOpenItem: (id: string) => void
}) {
  const [taskId, setTaskId] = useState('')
  const [role, setRole] = useState<Role | ''>('')
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkError, setLinkError] = useState('')
  const [history, setHistory] = useState<CodexHistory | null>()
  const [historyError, setHistoryError] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const item = snapshot.workItems.find(({ id }) => id === taskId)
  const linkedItems = snapshot.workItems.filter((work) => work.conversations.some((entry) => sameRef(entry, conversation.ref)))
  const transferWork = linkedItems.length === 1 ? linkedItems[0] : undefined
  const linked = item?.conversations.some((entry) => sameRef(entry, conversation.ref))

  async function link() {
    if (!item || linked || linkBusy) return
    const { title, notes, asana, conversations, todoist, repository, pullRequests, tags, display } = item
    setLinkBusy(true)
    setLinkError('')
    try {
      const result = await window.workbench.saveWorkItem({
        previous: { id: item.id, updatedAt: item.updatedAt },
        draft: {
          title, notes, asana, todoist, repository, pullRequests, tags, display,
          conversations: [...conversations, { ...conversation.ref, role: role || undefined }]
        }
      })
      if (result.status === 'saved') onLinked(result.item)
      else setLinkError('This work item changed elsewhere. Refresh before linking again.')
    } catch {
      setLinkError('Could not link the conversation.')
    } finally {
      setLinkBusy(false)
    }
  }

  async function loadHistory() {
    setHistoryBusy(true)
    setHistoryError(false)
    try {
      setHistory(await window.workbench.codexHistory(conversation.ref.id))
    } catch {
      setHistoryError(true)
    } finally {
      setHistoryBusy(false)
    }
  }

  return (
    <section className="conversation-detail" aria-label="Conversation details">
      <header>
        <h2>{conversation.title ?? 'Untitled conversation'}</h2>
        <p className="muted wrap-text">{conversation.ref.id}</p>
        {conversation.cwd && <p className="muted wrap-text">{conversation.cwd}</p>}
        <p className="muted">Recorded activity {activityDate.format(new Date(conversation.updatedAt))} · {snapshot.mode === 'demo' ? 'Demo' : 'Live status unknown'}</p>
      </header>
      <OrganisationControls reference={sourceRef('codex', conversation.ref)} title={conversation.title ?? conversation.ref.id} />
      <div className="button-group">
        {conversation.ref.scope === 'local' && <ContinueDesktop id={conversation.ref.id} workId={transferWork?.id} onLinked={onLinked} />}
        {snapshot.codex.capabilities.events === 'available' && conversation.ref.scope === 'local' &&
          <LiveChatButton id={conversation.ref.id} title={conversation.title ?? 'Codex chat'} work={transferWork} />}
        {products[snapshot.product].sharedCodex && conversation.ref.scope === 'local' && <CopyCodexText
          text={'codex://threads/' + conversation.ref.id} label="Copy conversation link" success="Link copied." />}
      </div>
      <ChatPromptActions chat={conversation.ref} title={conversation.title || conversation.ref.id}
        item={linkedItems[0]} snapshot={snapshot} />
      {snapshot.preferences.codexReadLocal && conversation.ref.scope === 'local' &&
        <RecordedResult id={conversation.ref.id} watch={watch} linked={activity} />}
      <section className="conversation-link" aria-labelledby="conversation-link-heading">
        <h3 id="conversation-link-heading">Link to a work item</h3>
        {linkedItems.length > 0 && <div className="button-group" aria-label="Linked work items">
          {linkedItems.map(({ id, title }) => <button type="button" key={id} className="action" onClick={() => onOpenItem(id)}>{title}</button>)}
        </div>}
        {snapshot.workItems.length === 0 ? <p className="muted">Create a work item first.</p> : (
          <>
            <div className="field-grid">
              <label>Work item<select value={taskId} onChange={(event) => {
                setTaskId(event.target.value)
                setLinkError('')
              }}>
                <option value="">Choose work item</option>
                {snapshot.workItems.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
              </select></label>
              <label>Conversation role<select value={role} onChange={(event) => {
                const value = event.target.value
                setRole(value ? conversationRole.parse(value) : '')
              }}>
                <option value="">Unassigned</option>
                {conversationRole.options.map((value) => <option key={value} value={value}>{value}</option>)}
              </select></label>
            </div>
            <button type="button" className="action" disabled={!item || linked || linkBusy} onClick={() => void link()}>
              {linked ? 'Already linked' : 'Link conversation'}
            </button>
          </>
        )}
        {linkError && <p className="error-text" role="alert">{linkError}</p>}
      </section>
      {snapshot.codex.capabilities.history === 'available' && <section className="conversation-link" aria-labelledby="history-heading">
        <div className="detail-title-row">
          <h3 id="history-heading">Recent text history</h3>
          <button type="button" className="action" onClick={() => void loadHistory()} disabled={historyBusy}>
            {historyBusy ? 'Loading…' : history ? 'Refresh history' : 'Read history'}
          </button>
        </div>
        {historyError && <p className="error-text" role="alert">Could not read the saved conversation.</p>}
        {history === null && <p className="muted">This conversation’s saved history is unavailable.</p>}
        {history && (
          <>
            <p className="muted">{history.partial ? 'Showing a bounded excerpt from the most recent saved messages.' : 'Showing saved user and assistant text.'}</p>
            {history.messages.length === 0 && <p className="muted">No compatible saved messages.</p>}
            <ol className="conversation-history">{history.messages.map((message, index) => (
              <li key={index}>
                <strong>{message.role === 'user' ? 'User' : 'Codex'}</strong> <small>{activityDate.format(new Date(message.timestamp))}</small>
                <p className="notes wrap-text">{message.text}</p>
              </li>
            ))}</ol>
          </>
        )}
      </section>}
    </section>
  )
}
