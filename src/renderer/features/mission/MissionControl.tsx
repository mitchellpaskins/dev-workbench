import { useState, type ReactNode } from 'react'
import { OfficeWidget } from './MacOffice'
import { GitHubActivity, type useGitHub } from './GitHubActivity'
import type { WidgetId, WidgetSettings } from '../../../shared/mission'
import type { ChatTarget } from '../../navigation'
import { attentionDate, deadlineDate, type AttentionEntry, type AttentionTarget, type Deadline } from './attention'

const widgetNames: Record<WidgetId, string> = {
  attention: 'Needs Attention', running: 'Running chats', deadlines: 'Asana deadlines', connections: 'Connections', calendar: 'Calendar', inbox: 'Inbox', github: 'GitHub activity'
}

type FeedState = { loading: boolean; error: boolean; refresh: () => void }
type Navigate = (target: AttentionTarget) => void

export function MissionControl({ widgets, entries, running, deadlines, connections, sources, hasAsana, hasGoogle, hasMacOffice, github, pending, error,
  change, openAttention, openTarget, close }: {
  widgets: WidgetSettings
  entries: AttentionEntry[]
  running: ChatTarget[]
  deadlines: Deadline[]
  connections: { name: string; status?: { state: string; detail: string } }[]
  sources: { attention: FeedState; live: FeedState; overview: FeedState }
  hasAsana: boolean
  hasGoogle: boolean
  hasMacOffice: boolean
  github: ReturnType<typeof useGitHub> | null
  pending: boolean
  error: string | null
  change: (widgets: WidgetSettings) => void
  openAttention: () => void
  openTarget: Navigate
  close: () => void
}) {
  const [customizing, setCustomizing] = useState(false)
  const allowed = (id: WidgetId) => (id !== 'deadlines' || hasAsana) && (!['calendar', 'inbox'].includes(id) || hasGoogle) && (id !== 'github' || github !== null)
  const shown = widgets.filter(({ id }) => allowed(id))
  const asanaState = connections.find(({ name }) => name === 'Asana')?.status?.state

  function update(id: WidgetId, patch: Partial<WidgetSettings[number]>) {
    change(widgets.map((widget) => widget.id === id ? { ...widget, ...patch } : widget))
  }

  function move(from: WidgetId, to: WidgetId) {
    const next = [...widgets]
    const first = next.findIndex(({ id }) => id === from)
    const second = next.findIndex(({ id }) => id === to)
    const item = next[first]
    next[first] = next[second]
    next[second] = item
    change(next)
  }

  const bodies: Record<WidgetId, ReactNode> = {
    calendar: <OfficeWidget service="calendar" macAvailable={hasMacOffice} />,
    inbox: <OfficeWidget service="mail" macAvailable={hasMacOffice} />,
    github: github && <GitHubActivity source={github} />,
    attention: <><FeedNotice feed={sources.attention} cached={entries.some(({ source }) => source !== 'asana')} label="chat activity" />
      {hasAsana && sources.overview.error && <FeedNotice feed={sources.overview} cached={deadlines.length > 0} label="Asana deadlines" />}
      {entries.length ? <ul className="mission-rows">{entries.slice(0, 5).map((entry) => <li key={entry.key}>
        <button className="work-row" type="button" onClick={() => openTarget(entry.target)}>
          <span>{entry.title}</span><small>{entry.reason}</small>
        </button>
      </li>)}</ul> : !sources.attention.loading && !sources.attention.error && !sources.overview.error && <p className="muted">Nothing needs attention.</p>}
      <button className="action" type="button" onClick={openAttention}>View Needs Attention</button></>,
    running: <><FeedNotice feed={sources.live} cached={running.length > 0} label="running chats" />
      {running.length ? <ul className="mission-rows">{running.map(({ id, title }) => <li key={id}>
        <button type="button" className="work-row" onClick={() => openTarget({ kind: 'chat', id, live: true })}>
          <span>{title}</span><small>Running</small>
        </button>
      </li>)}</ul> : !sources.live.loading && !sources.live.error && <p className="muted">No chats running.</p>}</>,
    deadlines: <><FeedNotice feed={sources.overview} cached={deadlines.length > 0} label="Asana deadlines" />
      {asanaState === 'degraded' && !sources.overview.error &&
        <p className="muted" role="status">Showing cached Asana deadlines.</p>}
      {deadlines.length ? <ul className="mission-rows">{deadlines.slice(0, 10).map(({ key, title, dueOn, timing, ref }) => <li key={key}>
        <button type="button" className="work-row" onClick={() => openTarget({ kind: 'asana', ref })}>
          <span>{title}</span><small>{timing === 'overdue' ? 'Overdue · ' : timing === 'today' ? 'Today · ' : ''}{deadlineDate(dueOn)}</small>
        </button>
      </li>)}</ul> : !sources.overview.loading && !sources.overview.error && <p className="muted">
        {asanaState === 'disconnected' ? 'Connect Asana to see deadlines.' : 'No deadlines in the next seven days.'}</p>}</>,
    connections: <><FeedNotice feed={sources.overview} cached={connections.some(({ status }) => Boolean(status))} label="connections" />
      <div className="connection-summary" aria-label="Integration status">
        {connections.map(({ name, status }) => <div key={name} title={status?.detail}>
          <span className={'dot ' + (status?.state ?? '')} />{name}<span>{status?.state ?? '—'}</span>
        </div>)}
      </div></>
  }

  return <aside id="mission-control" className="mission-control" aria-label="Mission Control">
    <header><h2>Mission Control</h2>
      <button type="button" className="icon-action" aria-label="Close Mission Control" onClick={close}>×</button>
    </header>
    <div className="mission-toolbar">
      <button type="button" className="action" aria-expanded={customizing} onClick={() => setCustomizing((value) => !value)}>Customize widgets</button>
    </div>
    {error && <p className="mission-feedback error-text" role="alert">{error}</p>}
    {customizing && <ul className="mission-settings" aria-label="Widget settings">
      {shown.map(({ id, enabled }, index) => <li key={id}>
        <label><input type="checkbox" checked={enabled} disabled={pending}
          onChange={(event) => update(id, { enabled: event.target.checked })} />{widgetNames[id]}</label>
        <div className="button-group">
          <button type="button" className="icon-action" aria-label={'Move ' + widgetNames[id] + ' up'}
            disabled={pending || !index} onClick={() => move(id, shown[index - 1].id)}>↑</button>
          <button type="button" className="icon-action" aria-label={'Move ' + widgetNames[id] + ' down'}
            disabled={pending || index === shown.length - 1} onClick={() => move(id, shown[index + 1].id)}>↓</button>
        </div>
      </li>)}
    </ul>}
    {shown.filter(({ enabled }) => enabled).map(({ id, collapsed }) => <section key={id} className="mission-section" aria-label={widgetNames[id]}>
      <h3><button type="button" className="mission-widget-heading" aria-expanded={!collapsed} disabled={pending}
        onClick={() => update(id, { collapsed: !collapsed })}>
        <span aria-hidden="true">{collapsed ? '›' : '⌄'}</span> {widgetNames[id]}
      </button></h3>
      {!collapsed && <div className="mission-widget-body">{bodies[id]}</div>}
    </section>)}
  </aside>
}

export function FeedNotice({ feed, cached, label }: { feed: FeedState; cached: boolean; label: string }) {
  if (feed.error) return <p className="muted" role="status">{cached ? 'Showing last available ' + label + '.' : 'Could not load ' + label + '.'}
    {' '}<button type="button" className="action" onClick={feed.refresh}>Retry</button></p>
  return feed.loading ? <p className="muted" role="status">Loading {label}…</p> : null
}

const filters = [
  { id: 'active', label: 'Unacknowledged' }, { id: 'action', label: 'Action required' },
  { id: 'unread', label: 'Unread' }, { id: 'acknowledged', label: 'Acknowledged' }
] as const

export function NeedsAttention({ entries, acknowledged, staleAsana, pending, error, partial, sourceNotice, acknowledge, openTarget }: {
  entries: AttentionEntry[]
  acknowledged: Set<string>
  staleAsana: boolean
  pending: boolean
  error: string | null
  partial: boolean
  sourceNotice?: ReactNode
  acknowledge: (key: string, acknowledged: boolean) => void
  openTarget: Navigate
}) {
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('active')
  const shown = entries.filter(({ key, severity }) => filter === 'acknowledged' ? acknowledged.has(key) :
    !acknowledged.has(key) && (filter === 'active' || filter === severity))
  return <section className="attention-view" aria-label="Needs Attention">
    <div className="button-group" aria-label="Filter attention">
      {filters.map(({ id, label }) => <button key={id} type="button" className="action" aria-pressed={filter === id}
        onClick={() => setFilter(id)}>{label}</button>)}
    </div>
    {error && <p className="error-text" role="alert">{error}</p>}
    {sourceNotice}
    {shown.length === 0 && !partial && <p className="muted">{filter === 'acknowledged' ? 'No current acknowledged alerts.' : 'Nothing here needs your attention.'}</p>}
    <ul className="attention-list">{shown.map((entry) => <li key={entry.key}>
      <div>
        <span className="attention-indicator" data-activity={entry.severity === 'unread' ? 'unread' : 'attention'}>{entry.reason}</span>
        <h2>{entry.title}</h2>
        <small className="muted">{[
          entry.source === 'live' ? 'Codex live' : entry.source === 'saved' ? 'Saved Codex result' : entry.source === 'github' ? 'GitHub' : staleAsana ? 'Asana · Cached' : 'Asana',
          entry.at && attentionDate(entry.at)
        ].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="button-group">
        <button type="button" className="action" onClick={() => openTarget(entry.target)}>
          {entry.target.kind === 'asana' ? 'Open Asana task' : entry.target.kind === 'github' ? 'Open on GitHub' : entry.target.live ? 'Open chat' : 'Open saved chat'}
        </button>
        <button type="button" className="action" disabled={pending}
          onClick={() => acknowledge(entry.key, !acknowledged.has(entry.key))}>{acknowledged.has(entry.key) ? 'Restore alert' : 'Acknowledge'}</button>
      </div>
    </li>)}</ul>
  </section>
}
