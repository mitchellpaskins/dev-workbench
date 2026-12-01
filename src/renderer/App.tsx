import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { defaultPreferences, panelWidths, type ExternalRef, type Preferences, type WorkItem } from '../shared/domain'
import type { AsanaRef } from '../shared/asana'
import { AsanaTasks } from './features/asana/Tasks'
import type { WorkbenchSnapshot } from '../shared/ipc'
import { CodexCatalogue } from './features/codex/Catalogue'
import { useCodexWatches, useLinkedCodexActivity } from './features/codex/tracking'
import { Archive } from './features/organisation/Archive'
import { PrioritySections } from './features/organisation/Sections'
import { refKey, sourceRef, useOrganisation, workPriorityRef, workRef } from './features/organisation/organisation'
import { PromptLibrary } from './features/prompts/Library'
import { Settings } from './features/settings/Settings'
import { Splitter, type WidthPreference } from './features/settings/Splitter'
import { workActivity, WorkActivityDots, workActivityStatuses } from './features/work-items/activity'
import { Detail } from './features/work-items/Detail'
import { WorkItemEditor } from './features/work-items/Editor'
import { matchesWorkItem, sameRef, type WorkFilter } from './features/work-items/work-items'
import { useUI } from './state'

const providers = [
  { key: 'asana', name: 'Asana' },
  { key: 'codex', name: 'Codex' }
] as const

const capabilityLabels: Record<keyof WorkbenchSnapshot['codex']['capabilities'], string> = {
  discovery: 'Discover conversations',
  history: 'Read conversation history',
  openInDesktop: 'Open in Desktop',
  newDraft: 'Open a new draft in Desktop',
  create: 'Create conversations',
  submit: 'Send prompts',
  queue: 'Queue prompts',
  steer: 'Steer active turns',
  interrupt: 'Interrupt execution',
  events: 'Monitor live execution'
}

function Integrations({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  return (
    <section className="service-list" aria-label="Service connections">
      {providers.map(({ key, name }) => (
        <article className="service" key={key}>
          <div className="service-heading">
            <h2>{name}</h2>
            <span className="pill">{snapshot[key].state}</span>
          </div>
          <p className="muted">{snapshot[key].detail}</p>
          {key === 'codex' && (
            <dl className="capabilities">
              {Object.entries(capabilityLabels).map(([id, label]) => (
                <div key={id}>
                  <dt>{label}</dt>
                  <dd>{snapshot.codex.capabilities[id as keyof typeof capabilityLabels]}</dd>
                </div>
              ))}
            </dl>
          )}
        </article>
      ))}
    </section>
  )
}

const overviewKey = ['overview'] as const
const pageTitles = {
  'work-items': 'Work items', asana: 'My Asana tasks', conversations: 'Codex conversations', prompts: 'Prompt library',
  archive: 'Archive', integrations: 'Integrations', settings: 'Settings'
}

function subscribeToViewport(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

const viewportWidth = () => document.documentElement.clientWidth

export function App() {
  const { view, search, filter, selectedId, show, select, searchFor, filterBy } = useUI()
  const queryClient = useQueryClient()
  const [asanaFocus, setAsanaFocus] = useState<AsanaRef | null>(null)
  const [codexFocus, setCodexFocus] = useState('')
  const [editor, setEditor] = useState<{ item: WorkItem | null } | null>(null)
  const [layoutPreview, setLayoutPreview] = useState<Partial<Record<WidthPreference, number>>>({})
  const { data: snapshot, isPending, isError, refetch } = useQuery({
    queryKey: overviewKey,
    queryFn: () => window.workbench.overview(),
    refetchInterval: (query) => {
      const data = query.state.data
      if (['connected', 'degraded'].includes(data?.asana.state ?? '')) return 30_000
      return data?.preferences.codexReadLocal ? 60_000 : false
    }
  })
  const preferenceMutation = useMutation({
    mutationFn: (patch: Partial<Preferences>) => window.workbench.savePreferences(patch),
    scope: { id: 'workspace-preferences' },
    onMutate: (patch) => {
      if (patch.codexReadLocal !== undefined) return queryClient.cancelQueries({ queryKey: overviewKey })
    },
    onSuccess: (preferences, patch) => {
      queryClient.setQueryData<WorkbenchSnapshot>(overviewKey, (current) => {
        if (!current) return current
        const codex = patch.codexReadLocal === false && current.mode === 'local'
          ? {
            ...current.codex, conversations: [],
            capabilities: { ...current.codex.capabilities, discovery: 'unavailable' as const, history: 'unavailable' as const }
          }
          : current.codex
        return { ...current, codex, preferences }
      })
      if (patch.codexReadLocal !== undefined) return queryClient.invalidateQueries({ queryKey: overviewKey })
    }
  })
  const refreshAsanaCache = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: overviewKey })
  }, [queryClient])
  const organisation = useOrganisation()
  const archiveCount = organisation.query.data?.entries.filter(({ archive }) => archive).length ?? 0
  const preferences = snapshot?.preferences ?? defaultPreferences
  const trackingEnabled = snapshot?.mode === 'local' && preferences.codexReadLocal
  const tracking = useCodexWatches(trackingEnabled)
  const watches = trackingEnabled ? tracking.data ?? [] : []
  const hasLocalLinks = Boolean(snapshot?.workItems.some((item) => item.conversations.some(({ scope }) => scope === 'local')))
  const trackedLinks = useLinkedCodexActivity(Boolean(trackingEnabled && hasLocalLinks))
  const linkedActivity = new Map(trackingEnabled ? trackedLinks.data?.map((entry) => [entry.id, entry]) : [])
  const activeWatches = watches.filter(({ id }) => !organisation.archived(sourceRef('codex', { scope: 'local', id })))
  const unreadCodex = activeWatches.filter(({ unread }) => unread).length
  const availableWidth = useSyncExternalStore(subscribeToViewport, viewportWidth)
  const sidebarWidth = layoutPreview.sidebarWidth ?? preferences.sidebarWidth
  // Reserve 238 pixels for the list and 12 for the two resize handles.
  const detailMax = Math.min(panelWidths.detailWidth.max, Math.max(panelWidths.detailWidth.min, availableWidth - sidebarWidth - 250))
  const detailWidth = Math.min(layoutPreview.detailWidth ?? preferences.detailWidth, detailMax)
  const layoutStyle = { '--sidebar-width': sidebarWidth + 'px', '--detail-width': detailWidth + 'px' } as CSSProperties

  const activeItems = snapshot?.workItems.filter(({ id }) => !organisation.archived(workRef(id))) ?? []
  const statusByItem = new Map(activeItems.map((item) => [item.id, workActivity(item.conversations.map((link) =>
    link.scope === 'local' && !organisation.archived(sourceRef('codex', link)) ? linkedActivity.get(link.id.toLowerCase()) : undefined
  ))]))
  const visibleActivity = new Set([...statusByItem.values()].flat())
  const navActivity = workActivityStatuses.filter((status) => visibleActivity.has(status))
  const workItemDisplayTitle = (item: WorkItem) => snapshot?.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))?.title || item.title
  const items = activeItems.filter((item) => matchesWorkItem(item, search, filter) ||
    (item.asana && matchesWorkItem({ ...item, title: workItemDisplayTitle(item) }, search, filter)))
  items.sort((a, b) => organisation.comparePriority(workPriorityRef(a), workPriorityRef(b)) ||
    (preferences.sort === 'title' ? workItemDisplayTitle(a).localeCompare(workItemDisplayTitle(b))
      : b.updatedAt.localeCompare(a.updatedAt)) || a.id.localeCompare(b.id))
  const selected = items.find(({ id }) => id === selectedId) ?? items[0]
  const isWork = view === 'work-items'

  function previewWidth(key: WidthPreference, width: number | null) {
    setLayoutPreview((current) => ({ ...current, [key]: width ?? undefined }))
  }

  function commitWidth(key: WidthPreference, width: number) {
    previewWidth(key, width)
    void preferenceMutation.mutateAsync({ [key]: width })
      .catch(() => {})
      .finally(() => previewWidth(key, null))
  }

  function updateItems(id: string, saved?: WorkItem) {
    queryClient.setQueryData<WorkbenchSnapshot>(overviewKey, (current) => {
      if (!current) return current
      const workItems = current.workItems.filter((item) => item.id !== id)
      if (saved) workItems.push(saved)
      return { ...current, workItems }
    })
    void queryClient.invalidateQueries({ queryKey: overviewKey })
  }

  function saved(item: WorkItem) {
    if (!matchesWorkItem(item, search, filter)) {
      searchFor('')
      filterBy('all')
    }
    updateItems(item.id, item)
    select(item.id)
    setEditor(null)
  }

  function removed(id: string) {
    updateItems(id)
    if (selectedId === id) select(null)
    setEditor(null)
  }

  function openWorkItem(id: string) {
    if (organisation.archived(workRef(id))) { show('archive'); return }
    select(id)
    searchFor('')
    filterBy('all')
    show('work-items')
  }
  function openConversation(ref?: ExternalRef) {
    const reference = ref && sourceRef('codex', ref)
    if (reference && organisation.archived(reference)) { show('archive'); return }
    setCodexFocus(reference ? refKey(reference) : '')
    show('conversations')
  }

  return (
    <div className="app" data-theme={preferences.theme} style={layoutStyle}>
      <aside className="sidebar" id="workbench-sidebar">
        <div className="brand"><span className="mark" aria-hidden="true">W</span>Workbench</div>
        <nav aria-label="Main navigation">
          <button aria-current={isWork ? 'page' : undefined} onClick={() => show('work-items')}>
            <span>Work items</span><span className="work-nav-status">
              <WorkActivityDots value={navActivity} /><span className="count">{activeItems.length}</span>
            </span>
          </button>
          <button aria-current={view === 'asana' ? 'page' : undefined}
            onClick={() => { setAsanaFocus(null); show('asana') }}>My Asana tasks</button>
          <button aria-current={view === 'conversations' ? 'page' : undefined} onClick={() => openConversation()}>
            Codex conversations {unreadCodex > 0 && <span className="count new-result" title="Unread results">{unreadCodex}</span>}
          </button>
          <button aria-current={view === 'archive' ? 'page' : undefined} onClick={() => show('archive')}>
            Archive {archiveCount > 0 && <span className="count">{archiveCount}</span>}
          </button>
          <button aria-current={view === 'prompts' ? 'page' : undefined} onClick={() => show('prompts')}>Prompt library</button>
          <button aria-current={view === 'integrations' ? 'page' : undefined} onClick={() => show('integrations')}>Integrations</button>
          <button aria-current={view === 'settings' ? 'page' : undefined} onClick={() => show('settings')}>Settings</button>
        </nav>
        <div className="connection-summary" aria-label="Integration status">
          {providers.map(({ key, name }) => (
            <div key={key}><span className={`dot ${snapshot?.[key].state ?? ''}`} />
              {name}<span>{snapshot?.[key].state ?? '—'}</span></div>
          ))}
        </div>
      </aside>
      {snapshot ? <Splitter
        preference="sidebarWidth" panelId="workbench-sidebar" label="Resize sidebar"
        width={sidebarWidth} pending={preferenceMutation.isPending}
        preview={(width) => previewWidth('sidebarWidth', width)}
        commit={(width) => commitWidth('sidebarWidth', width)}
      /> : <div />}
      <main className="main">
        <header className="page-heading">
          <h1>{pageTitles[view]}</h1>
          <div className="button-group">
            {snapshot?.mode === 'demo' && <span className="pill demo-label">Demo data</span>}
            {snapshot && isWork && <button type="button" className="action primary" onClick={() => setEditor({ item: null })}>
              <span aria-hidden="true">+</span> New work item
            </button>}
          </div>
        </header>
        {isPending && <p className="empty" role="status">Loading Workbench…</p>}
        {isError && <div className="empty" role="alert">
          <p>Could not load Workbench.</p><button className="action" onClick={() => void refetch()}>Retry</button>
        </div>}
        {preferenceMutation.isError && <p className="workspace-error error-text" role="alert">Could not save workspace preferences. Try again.</p>}
        {snapshot && ['work-items', 'asana', 'conversations', 'archive'].includes(view) && organisation.query.isPending &&
          <p className="empty" role="status">Loading priorities and archive…</p>}
        {snapshot && ['work-items', 'asana', 'conversations', 'archive'].includes(view) && organisation.query.isError &&
          <div className="empty" role="alert"><p>Could not load priorities and archive.</p>
            <button className="action" onClick={() => void organisation.query.refetch()}>Retry</button></div>}
        {snapshot && organisation.query.data && isWork && (
          <div className={selected ? 'workspace has-detail' : 'workspace'}>
            <section className="work-list" aria-label="Work item list">
              <div className="list-tools">
                <label className="search">
                  <span className="sr-only">Search work items</span>
                  <input type="search" placeholder="Search work items" value={search} onChange={(event) => searchFor(event.target.value)} />
                </label>
                <label>
                  <span className="sr-only">Filter work items</span>
                  <select value={filter} onChange={(event) => filterBy(event.target.value as WorkFilter)}>
                    <option value="all">All work</option>
                    <option value="asana">Asana-linked</option>
                    <option value="independent">Independent</option>
                  </select>
                </label>
              </div>
              {items.length ? (
                <PrioritySections kind="work-item" items={items} reference={workPriorityRef}>
                  {(entries) => <ul>{entries.map((item) => {
                    const ticket = snapshot.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))
                    const activity = statusByItem.get(item.id) ?? []
                    return <li key={item.id}>
                      <button
                        className="work-row" data-work-activity={activity[0]} aria-pressed={selected?.id === item.id}
                        onClick={() => select(item.id)}
                        style={item.display.color ? { '--item-colour': item.display.color } as CSSProperties : undefined}
                      >
                        <span>{ticket?.title || item.title}</span>
                        <small>{[
                          ticket?.project ?? (item.asana ? 'Asana ticket' : 'Independent work'),
                          item.conversations.length === 1 ? '1 conversation' : `${item.conversations.length} conversations`
                        ].join(' · ')}</small>
                        <WorkActivityDots value={activity} showLabels />
                      </button>
                    </li>
                  })}</ul>}
                </PrioritySections>
              ) : <div className="empty">
                <h2>{activeItems.length ? 'No matching work items' : snapshot.workItems.length ? 'No active work items' : 'No work items yet'}</h2>
                <p>{activeItems.length ? 'Try a different search or filter.' : snapshot.workItems.length
                  ? 'Restore a work item from the Archive.' : 'Create a work item to organise a piece of work.'}</p>
              </div>}
            </section>
            {selected && <>
              <Splitter
                preference="detailWidth" panelId="work-item-inspector" label="Resize detail panel"
                width={detailWidth} maxWidth={detailMax} reverse pending={preferenceMutation.isPending}
                preview={(width) => previewWidth('detailWidth', width)}
                commit={(width) => commitWidth('detailWidth', width)}
              />
              <Detail key={selected.id} item={selected} snapshot={snapshot} edit={() => setEditor({ item: selected })}
                manageAsana={(ref) => {
                  if (organisation.archived(sourceRef('asana', ref))) { show('archive'); return }
                  setAsanaFocus(ref)
                  show('asana')
                }}
                browseCodex={openConversation} watches={watches} linkedActivity={linkedActivity}
                onUpdated={(item) => updateItems(item.id, item)} />
            </>}
          </div>
        )}
        {snapshot && organisation.query.data && view === 'asana' && <AsanaTasks
          key={asanaFocus ? JSON.stringify(asanaFocus) : 'assigned'}
          snapshot={snapshot} focus={asanaFocus}
          onCache={refreshAsanaCache} onLinked={(item) => updateItems(item.id, item)}
          onOpenItem={openWorkItem} onOpenConversation={openConversation}
        />}
        {snapshot && organisation.query.data && view === 'conversations' && <CodexCatalogue key={codexFocus}
          snapshot={snapshot} refresh={refetch} settings={() => show('settings')} onLinked={(item) => updateItems(item.id, item)}
          watches={activeWatches} linkedActivity={linkedActivity} focus={codexFocus} onOpenItem={openWorkItem}
        />}
        {snapshot && organisation.query.data && view === 'archive' && <Archive snapshot={snapshot} />}
        {snapshot && view === 'prompts' && <PromptLibrary snapshot={snapshot} />}
        {snapshot && view === 'integrations' && <Integrations snapshot={snapshot} />}
        {snapshot && view === 'settings' && <Settings
          current={preferences} demo={snapshot.mode === 'demo'} pending={preferenceMutation.isPending} save={preferenceMutation.mutateAsync}
        />}
      </main>
      {editor && <WorkItemEditor
        item={editor.item} onClose={() => setEditor(null)} onSaved={saved} onRemoved={removed}
        onConflict={() => void refetch()}
      />}
    </div>
  )
}
