import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { defaultPreferences, panelWidths, type CodexConversation, type ExternalRef, type Preferences, type WorkItem } from '../shared/domain'
import { asanaRef, type AsanaRef } from '../shared/asana'
import { AsanaTasks } from './features/asana/Tasks'
import type { WorkbenchSnapshot } from '../shared/ipc'
import { CodexCatalogue, LiveChatList, type CatalogueFocus } from './features/codex/Catalogue'
import { LiveChatButton, LiveChatWorkspace, useLiveStatuses } from './features/codex/LiveChat'
import { localCodexThreadId } from '../shared/codex-tracking'
import { useCodexWatches, useLinkedCodexActivity } from './features/codex/tracking'
import { Archive } from './features/organisation/Archive'
import { PrioritySections } from './features/organisation/Sections'
import { refKey, sourceRef, useOrganisation, workPriorityRef, workRef } from './features/organisation/organisation'
import { PromptLibrary } from './features/prompts/Library'
import { Settings } from './features/settings/Settings'
import { CodexServerSettings, useCodexServer } from './features/settings/CodexServer'
import { Splitter, type WidthPreference } from './features/settings/Splitter'
import { workActivity, WorkActivityDots, workActivityStatuses } from './features/work-items/activity'
import { Detail } from './features/work-items/Detail'
import { WorkItemEditor } from './features/work-items/Editor'
import { matchesWorkItem, sameRef, type WorkFilter } from './features/work-items/work-items'
import { useUI } from './state'
import { products } from '../shared/product'
import { ProductContext } from './product'
import { ContextPaneSettings, ContextView, WorkspaceTabs } from './Workspace'
import { activeKey, useNavigation, viewTitles, type ChatTarget, type View } from './navigation'
import { Projects } from './features/projects/Projects'
import { projectsKey, useProjects } from './features/projects/queries'
import { defaultWidgets, type WidgetSettings } from '../shared/mission'
import { asanaDeadlines, attentionEntries, type AttentionTarget } from './features/mission/attention'
import { useDeadlineWindow, useMission } from './features/mission/queries'
import { GeneralChatList, GeneralChatWorkspace, useGeneralChats } from './features/ai/GeneralChat'
import { GitHubActivitySettings, useGitHub } from './features/mission/GitHubActivity'
import { OfficeSourceSettings, useOfficeSources } from './features/mission/MacOffice'
import { FeedNotice, MissionControl, NeedsAttention, WidgetCustomization } from './features/mission/MissionControl'
import { CommandPalette, type PaletteEntry } from './features/mission/CommandPalette'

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
      {providers.filter(({ key }) => key !== 'asana' || products[snapshot.product].asana).map(({ key, name }) => (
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
const rail: { view: View; label: string }[] = [
  { view: 'work-items', label: 'Work items' }, { view: 'asana', label: 'Asana' }, { view: 'projects', label: 'Projects' },
  { view: 'conversations', label: 'Chats' }, { view: 'attention', label: 'Attention' },
  { view: 'archive', label: 'Archive' }, { view: 'prompts', label: 'Prompts' },
  { view: 'integrations', label: 'Services' }, { view: 'settings', label: 'Settings' }
]

function subscribeToViewport(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

const viewportWidth = () => document.documentElement.clientWidth

export function App() {
  const { search, filter, selectedId, select, searchFor, filterBy } = useUI()
  const navigation = useNavigation()
  const { tabs, show, openProject } = navigation
  const active = activeKey(navigation)
  const current = tabs.find(({ key }) => key === active)
  const view = current?.kind === 'chat' || current?.kind === 'general-chat' ? 'conversations' : current?.kind === 'project' ? 'projects' : current?.key ?? 'work-items'
  const queryClient = useQueryClient()
  const projects = useProjects().data ?? []
  const projectTitles = new Map(projects.map(({ id, name }) => [id, name]))
  const [asanaFocus, setAsanaFocus] = useState<AsanaRef | null>(null)
  const [codexFocus, setCodexFocus] = useState<CatalogueFocus>({ key: '' })
  const [palette, setPalette] = useState(false)
  const [showCodexSetup, setShowCodexSetup] = useState(false)
  const mission = useMission()
  const { today, through } = useDeadlineWindow()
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
  const productId = snapshot?.product ?? 'workbench'
  const product = products[productId]
  const generalChatEnabled = snapshot?.mode === 'local' && productId === 'workbench'
  const generalChats = useGeneralChats(generalChatEnabled).data ?? []
  const generalChatTitles = new Map(generalChats.map(({ id, title }) => [id, title]))
  const githubAvailable = product.github && snapshot?.mode === 'local'
  const github = useGitHub(githubAvailable)
  const officeSources = useOfficeSources()
  const availableWidgets = defaultWidgets.map(({ id }) => id).filter((id) =>
    (id !== 'deadlines' || product.asana) && ((id !== 'calendar' && id !== 'inbox') || product.google) &&
    (id !== 'github' || githubAvailable))
  useEffect(() => { document.title = product.name }, [product.name])
  const refreshOverview = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: overviewKey })
  }, [queryClient])
  const codexServer = useCodexServer(snapshot?.mode === 'local', refreshOverview)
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
  const organisation = useOrganisation()
  const archiveCount = organisation.query.data?.entries.filter(({ archive }) => archive).length ?? 0
  const preferences = snapshot?.preferences ?? defaultPreferences
  const trackingEnabled = snapshot?.mode === 'local' && preferences.codexReadLocal
  const tracking = useCodexWatches(trackingEnabled)
  const watches = trackingEnabled ? tracking.data ?? [] : []
  const hasLocalLinks = projects.some(({ archivedAt, chatIds }) => !archivedAt && chatIds.length > 0) ||
    Boolean(snapshot?.workItems.some((item) => item.conversations.some(({ scope }) => scope === 'local')))
  const trackedLinks = useLinkedCodexActivity(Boolean(trackingEnabled && hasLocalLinks))
  const linkedActivity = new Map(trackingEnabled ? trackedLinks.data?.map((entry) => [entry.id, entry]) : [])
  const liveEnabled = snapshot?.codex.capabilities.events === 'available'
  const canCreateCodexChat = liveEnabled && !(codexServer.status?.state === 'running'
    && ['signed-out', 'unknown'].includes(codexServer.status.account))

  function setupCodexChat() {
    show('conversations')
    setShowCodexSetup(true)
    if (!codexServer.status || ['stopped', 'failed', 'missing-cli'].includes(codexServer.status.state)) {
      codexServer.command('start')
    }
  }
  const live = useLiveStatuses(liveEnabled)
  const runtime = liveEnabled ? live.data ?? [] : []
  const liveActivity = new Map(runtime.map((entry) => [entry.id, entry]))
  const activeWatches = watches.filter(({ id }) => !organisation.archived(sourceRef('codex', { scope: 'local', id })))
  const unreadCodex = activeWatches.filter(({ unread }) => unread).length
  const availableWidth = useSyncExternalStore(subscribeToViewport, viewportWidth)
  const dockMission = availableWidth >= 980 && preferences.missionOpen
  const missionWidth = layoutPreview.missionWidth ?? preferences.missionWidth
  const sidebarMax = Math.min(panelWidths.sidebarWidth.max, Math.max(panelWidths.sidebarWidth.min,
    availableWidth - 398 - (dockMission ? missionWidth : 0)))
  const sidebarWidth = Math.min(layoutPreview.sidebarWidth ?? preferences.sidebarWidth, sidebarMax)
  const layoutStyle = { '--sidebar-width': sidebarWidth + 'px', '--mission-width': missionWidth + 'px' } as CSSProperties

  const activeItems = snapshot?.workItems.filter(({ id }) => !organisation.archived(workRef(id))) ?? []
  const statusByItem = new Map(activeItems.map((item) => {
    const links = item.conversations.filter((link) => link.scope === 'local' && !organisation.archived(sourceRef('codex', link)))
    return [item.id, workActivity(links.map(({ id }) => linkedActivity.get(id.toLowerCase())),
      links.map(({ id }) => liveActivity.get(id.toLowerCase())))]
  }))
  const visibleActivity = new Set([...statusByItem.values()].flat())
  const navActivity = workActivityStatuses.filter((status) => visibleActivity.has(status))
  const workItemDisplayTitle = (item: WorkItem) => snapshot?.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))?.title || item.title
  const items = activeItems.filter((item) => matchesWorkItem(item, search, filter) ||
    (item.asana && matchesWorkItem({ ...item, title: workItemDisplayTitle(item) }, search, filter)))
  items.sort((a, b) => organisation.comparePriority(workPriorityRef(a), workPriorityRef(b)) ||
    (preferences.sort === 'title' ? workItemDisplayTitle(a).localeCompare(workItemDisplayTitle(b))
      : b.updatedAt.localeCompare(a.updatedAt)) || a.id.localeCompare(b.id))
  const selected = items.find(({ id }) => id === selectedId) ?? items[0]
  const hasSidebar = ['work-items', 'asana', 'projects', 'conversations', 'prompts'].includes(view)
  const liveChats = new Map<string, ChatTarget>()
  for (const tab of tabs) if (tab.kind === 'chat') liveChats.set(tab.id, tab)
  for (const item of activeItems) for (const ref of item.conversations) {
    const id = ref.scope === 'local' && localCodexThreadId(ref.id)
    if (id && !liveChats.has(id)) liveChats.set(id, { id, title: ref.role ?? item.title })
  }
  for (const project of projects) for (const id of project.archivedAt ? [] : project.chatIds) {
    if (!liveChats.has(id)) liveChats.set(id, { id, title: 'Codex chat ' + id.slice(-6) })
  }
  for (const { id, name } of runtime) liveChats.set(id, { id, title: name || liveChats.get(id)?.title || 'Codex chat ' + id.slice(-6) })
  for (const { ref, title } of snapshot?.codex.conversations ?? []) {
    if (ref.scope === 'local' && title && liveChats.has(ref.id)) liveChats.set(ref.id, { id: ref.id, title })
  }
  const chatList = [...liveChats.values()].filter(({ id }) => !organisation.archived(sourceRef('codex', { scope: 'local', id })))
  const projectChatChoices = new Map(chatList.map((chat) => [chat.id, chat]))
  for (const { ref, title } of snapshot?.codex.conversations ?? []) {
    const id = ref.scope === 'local' && localCodexThreadId(ref.id)
    if (id && !organisation.archived(sourceRef('codex', ref))) {
      projectChatChoices.set(id, { id, title: title ?? projectChatChoices.get(id)?.title ?? 'Codex chat ' + id.slice(-6) })
    }
  }
  const savedIds = new Set(snapshot?.codex.conversations.filter(({ ref }) => ref.scope === 'local').map(({ ref }) => ref.id))
  const running = chatList.filter(({ id }) => liveActivity.get(id)?.running)
  const archivedChat = (id: string) => Boolean(organisation.archived(sourceRef('codex', { scope: 'local', id })))
  const titleForChat = (id: string) => projectChatChoices.get(id)?.title ?? 'Codex chat ' + id.slice(-6)
  const deadlines = product.asana && snapshot ? asanaDeadlines(snapshot.asana.tasks.filter(({ ref }) =>
    !organisation.archived(sourceRef('asana', ref))), today, through) : []
  const attention = attentionEntries({ live: runtime, saved: [...activeWatches, ...linkedActivity.values()], deadlines,
    archived: archivedChat, titleFor: titleForChat, github: product.github ? github.feed.data : undefined })
  const acknowledged = new Set(mission.query.data?.acknowledged)
  const outstanding = attention.filter(({ key }) => !acknowledged.has(key))
  const missionError = mission.actions.error?.message ?? mission.query.error?.message ?? null
  const widgets = mission.query.data?.widgets ?? defaultWidgets
  const widgetsPending = mission.query.isPending || mission.actions.isPending
  const changeWidgets = (next: WidgetSettings) => mission.actions.mutate({ action: 'configure', widgets: next })
  const codexFeed = {
    loading: Boolean((liveEnabled && live.isPending) || (trackingEnabled && tracking.isPending)),
    error: Boolean((liveEnabled && live.isError) || (trackingEnabled && (tracking.isError || trackedLinks.isError))),
    refresh: () => {
      if (liveEnabled) void live.refetch()
      if (trackingEnabled) void tracking.refetch()
      if (trackingEnabled && hasLocalLinks) void trackedLinks.refetch()
    }
  }
  const liveFeed = { loading: liveEnabled && live.isPending, error: liveEnabled && live.isError,
    refresh: () => { if (liveEnabled) void live.refetch() } }
  const overviewFeed = { loading: isPending, error: isError, refresh: refreshOverview }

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
    void queryClient.invalidateQueries({ queryKey: projectsKey })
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
  function openConversation(ref?: ExternalRef, fallback?: CodexConversation) {
    const reference = ref && sourceRef('codex', ref)
    if (reference && organisation.archived(reference)) { show('archive'); return }
    setCodexFocus({ key: reference ? refKey(reference) : '', fallback })
    show('conversations')
  }

  function openTarget(target: AttentionTarget) {
    if (target.kind === 'github') {
      github.actions.mutate({ action: 'open', ref: target.ref })
    } else if (target.kind === 'asana') {
      const ref = asanaRef.safeParse(target.ref)
      if (ref.success && product.asana) { setAsanaFocus(ref.data); show('asana') }
    } else if (target.live && liveEnabled) {
      navigation.openChat({ id: target.id, title: titleForChat(target.id) })
    } else {
      const ref = { scope: 'local', id: target.id }
      const timestamp = attention.find((entry) => entry.target.kind === 'chat' && entry.target.id === target.id && entry.at)?.at
      openConversation(ref, timestamp ? { ref, title: titleForChat(target.id), cwd: null, git: null, updatedAt: timestamp,
        execution: { status: 'unknown', evidence: 'unavailable' } } : undefined)
    }
  }

  const paletteEntries: PaletteEntry[] = [
    ...rail.filter(({ view }) => view !== 'asana' || product.asana).map(({ view }) =>
      ({ id: 'view:' + view, title: viewTitles[view], category: 'Navigate', run: () => show(view) })),
    ...activeItems.map((item) => ({ id: item.id, title: workItemDisplayTitle(item), keywords: item.tags.join(' '),
      category: 'Work item', run: () => openWorkItem(item.id) })),
    ...projects.filter(({ archivedAt }) => !archivedAt).map((project) => ({ id: project.id, title: project.name, keywords: project.tags.join(' '),
      category: 'Project', run: () => openProject(project) })),
    ...[...projectChatChoices.values()].map((chat) => ({ id: 'codex:' + chat.id, title: chat.title, keywords: chat.id,
      category: 'Codex chat', run: () => openTarget({ kind: 'chat', id: chat.id, live: liveActivity.has(chat.id) || (liveEnabled === true && !savedIds.has(chat.id)) }) })),
    ...(product.asana ? snapshot?.asana.tasks ?? [] : []).filter(({ completed, ref }) => !completed && !organisation.archived(sourceRef('asana', ref)))
      .map(({ title, ref }) => ({ id: refKey(sourceRef('asana', ref)), title, category: 'Asana task',
        keywords: ref.id, run: () => openTarget({ kind: 'asana', ref }) }))
  ]

  const workView = snapshot && <ContextView sidebar={
    <section className="work-list" aria-label="Work item list">
      <div className="list-tools">
        <label className="search">
          <span className="sr-only">Search work items</span>
          <input type="search" placeholder="Search work items" value={search} onChange={(event) => searchFor(event.target.value)} />
        </label>
        {product.asana && <label>
          <span className="sr-only">Filter work items</span>
          <select value={filter} onChange={(event) => filterBy(event.target.value as WorkFilter)}>
            <option value="all">All work</option><option value="asana">Asana-linked</option><option value="independent">Independent</option>
          </select>
        </label>}
      </div>
      <PrioritySections kind="work-item" items={items} reference={workPriorityRef}>
        {(entries) => <ul>{entries.map((item) => {
          const ticket = snapshot.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))
          const activity = statusByItem.get(item.id) ?? []
          return <li key={item.id}>
            <button className="work-row" data-work-activity={activity[0]} aria-pressed={selected?.id === item.id}
              onClick={() => select(item.id)}
              style={item.display.color ? { '--item-colour': item.display.color } as CSSProperties : undefined}>
              <span>{ticket?.title || item.title}</span>
              <small>{[ticket?.project ?? (item.asana ? 'Asana ticket' : 'Independent work'),
                item.conversations.length === 1 ? '1 conversation' : `${item.conversations.length} conversations`].join(' · ')}</small>
              <WorkActivityDots value={activity} showLabels />
            </button>
          </li>
        })}</ul>}
      </PrioritySections>
    </section>
  }>
    {selected ? <Detail key={selected.id} item={selected} snapshot={snapshot} edit={() => setEditor({ item: selected })}
      project={projects.find(({ workItemIds }) => workItemIds.includes(selected.id))} openProject={openProject}
      manageAsana={(ref) => {
        if (organisation.archived(sourceRef('asana', ref))) { show('archive'); return }
        setAsanaFocus(ref)
        show('asana')
      }}
      browseCodex={openConversation} watches={watches} linkedActivity={linkedActivity} liveActivity={liveActivity}
      setupCodexChat={setupCodexChat} canCreateCodexChat={Boolean(canCreateCodexChat)} githubRows={github.feed.data?.rows} openPullRequest={(ref) => github.actions.mutate({ action: 'open', ref })}
      onUpdated={(item) => updateItems(item.id, item)} /> : <div className="empty">
      <h2>{activeItems.length ? 'No matching work items' : snapshot.workItems.length ? 'No active work items' : 'No work items yet'}</h2>
      <p>{activeItems.length ? 'Try a different search or filter.' : snapshot.workItems.length
        ? 'Restore a work item from the Archive.' : 'Create a work item to organise a piece of work.'}</p>
    </div>}
  </ContextView>

  const projectView = snapshot && {
    snapshot, chats: [...projectChatChoices.values()], onOpenItem: openWorkItem, githubRows: product.github ? github.feed.data?.rows : undefined
  }
  const sectionContent = snapshot ? {
    'work-items': workView,
    asana: product.asana && <AsanaTasks snapshot={snapshot} focus={asanaFocus}
      onCache={refreshOverview} onLinked={(item) => updateItems(item.id, item)}
      onOpenItem={openWorkItem} onOpenConversation={openConversation} />,
    conversations: <CodexCatalogue snapshot={snapshot} refresh={refetch} settings={() => show('settings')}
      onLinked={(item) => updateItems(item.id, item)} watches={activeWatches} linkedActivity={linkedActivity} focus={codexFocus}
      liveChats={snapshot.codex.capabilities.events === 'available' ? chatList.filter(({ id }) => !savedIds.has(id)) : []}
      liveStatus={liveActivity} onOpenItem={openWorkItem}
      generalChats={generalChatEnabled && <GeneralChatList chats={generalChats} />} />,
    projects: projectView && <Projects {...projectView} />,
    attention: <NeedsAttention entries={attention} acknowledged={acknowledged} staleAsana={snapshot.asana.state === 'degraded'}
      pending={mission.query.isPending || mission.actions.isPending} error={missionError} openTarget={openTarget}
      partial={codexFeed.loading || codexFeed.error || (product.asana && (overviewFeed.loading || overviewFeed.error))}
      sourceNotice={<><FeedNotice feed={codexFeed} cached={attention.some(({ source }) => source === 'live' || source === 'saved')} label="Codex activity" />
        {product.asana && <FeedNotice feed={overviewFeed} cached={deadlines.length > 0} label="Asana deadlines" />}
        {product.github && github.feed.data?.settings.enabled && github.feed.data.error &&
          <FeedNotice feed={{ loading: false, error: true, refresh: () => github.actions.mutate({ action: 'refresh' }) }}
            cached={attention.some(({ source }) => source === 'github')} label="GitHub activity" />}</>}
      acknowledge={(key, value) => mission.actions.mutate({ action: 'acknowledge', key, acknowledged: value })} />,
    archive: <Archive snapshot={snapshot} />,
    prompts: <PromptLibrary snapshot={snapshot} />,
    integrations: <Integrations snapshot={snapshot} />,
    settings: <Settings current={preferences} codexServer={codexServer} demo={snapshot.mode === 'demo'}
      pending={preferenceMutation.isPending} save={preferenceMutation.mutateAsync}>
      <WidgetCustomization widgets={widgets} available={availableWidgets} pending={widgetsPending} error={missionError} change={changeWidgets} />
      {snapshot.macOffice && <OfficeSourceSettings sources={officeSources} />}
      {githubAvailable && <GitHubActivitySettings source={github} />}
    </Settings>
  } : undefined
  const waitingForOrganisation = ['work-items', 'asana', 'conversations', 'archive'].includes(view)
  const applyLayout = (patch: Partial<Preferences>) => preferenceMutation.mutate(patch)
  const visibleProviders = providers.filter(({ key }) => key !== 'asana' || (snapshot && product.asana))

  return <ProductContext value={productId}>
    <ContextPaneSettings value={{
      width: sidebarWidth, max: sidebarMax, visible: !preferences.sidebarCollapsed, pending: preferenceMutation.isPending,
      preview: (width) => previewWidth('sidebarWidth', width), commit: (width) => commitWidth('sidebarWidth', width)
    }}>
      <div className="app workspace-shell" data-theme={preferences.theme} data-mission={dockMission ? 'docked' : undefined} style={layoutStyle}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' &&
            !(event.target instanceof HTMLElement && event.target.closest('dialog'))) {
            event.preventDefault()
            setPalette(true)
            return
          }
          if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key) ||
            (event.target instanceof HTMLElement && event.target.matches('input, textarea, select, [contenteditable]'))) return
          event.preventDefault()
          navigation.move(event.key === 'ArrowLeft' ? -1 : 1)
        }}>
        <aside className="navigation-rail" aria-label={product.name}>
          {snapshot && <div className="brand" title={product.name}><span className="mark" aria-hidden="true">{product.mark}</span>
            <span className="sr-only">{product.name}</span></div>}
          <nav aria-label="Main navigation">
            {rail.filter((entry) => entry.view !== 'asana' || (snapshot && product.asana)).map((entry) => (
              <button key={entry.view} type="button" aria-label={viewTitles[entry.view]} title={viewTitles[entry.view]}
                aria-current={view === entry.view ? 'page' : undefined} onClick={() => show(entry.view)}>
                <span>{entry.label}</span>
                {entry.view === 'work-items' && <WorkActivityDots value={navActivity} />}
                {entry.view === 'conversations' && unreadCodex > 0 && <span className="count new-result" title="Unread results">{unreadCodex}</span>}
                {entry.view === 'attention' && outstanding.length > 0 && <span className="count">{outstanding.length}</span>}
                {entry.view === 'archive' && archiveCount > 0 && <span className="count">{archiveCount}</span>}
              </button>
            ))}
          </nav>
        </aside>
        <main className="main">
          <WorkspaceTabs chatTitles={liveChats} projectTitles={projectTitles} generalChatTitles={generalChatTitles} />
          <header className="page-heading">
            <div className="button-group">
              {hasSidebar && <button type="button" className="icon-action" aria-expanded={!preferences.sidebarCollapsed}
                disabled={preferenceMutation.isPending}
                aria-label={(preferences.sidebarCollapsed ? 'Show' : 'Hide') + ' contextual sidebar'}
                title="Toggle contextual sidebar" onClick={() => applyLayout({ sidebarCollapsed: !preferences.sidebarCollapsed })}>▥</button>}
              <h1>{viewTitles[view]}</h1>
            </div>
            <div className="button-group">
              {snapshot?.mode === 'demo' && <span className="pill demo-label">Demo data</span>}
              {snapshot && view === 'work-items' && <button type="button" className="action primary" onClick={() => setEditor({ item: null })}>
                <span aria-hidden="true">+</span> New work item
              </button>}
              {snapshot?.mode === 'local' && current?.key === 'conversations' && (canCreateCodexChat
                ? <LiveChatButton primary />
                : <button type="button" className="action primary" aria-expanded={showCodexSetup}
                  onClick={setupCodexChat}>New Codex chat</button>)}
              {snapshot && <button type="button" className="action" aria-expanded={preferences.missionOpen}
                disabled={preferenceMutation.isPending}
                aria-controls={preferences.missionOpen ? 'mission-control' : undefined}
                onClick={() => applyLayout({ missionOpen: !preferences.missionOpen })}>Mission Control</button>}
              <button type="button" className="icon-action workspace-search" title="Search workspace" aria-label="Search workspace"
                onClick={() => setPalette(true)}>⌕</button>
            </div>
          </header>
          {current?.key === 'conversations' && showCodexSetup && !canCreateCodexChat && <div className="settings codex-setup">
            <CodexServerSettings {...codexServer} />
            <button type="button" className="action" onClick={() => setShowCodexSetup(false)}>Close Codex setup</button>
          </div>}
          {isPending && <p className="empty" role="status">Loading workspace…</p>}
          {isError && <div className="empty" role="alert">
            <p>Could not load the workspace.</p><button className="action" onClick={() => void refetch()}>Retry</button>
          </div>}
          {preferenceMutation.isError && <p className="workspace-error error-text" role="alert">Could not save workspace preferences. Try again.</p>}
          {snapshot && waitingForOrganisation && organisation.query.isPending &&
            <p className="empty" role="status">Loading priorities and archive…</p>}
          {snapshot && waitingForOrganisation && organisation.query.isError &&
            <div className="empty" role="alert"><p>Could not load priorities and archive.</p>
              <button type="button" className="action" onClick={() => void organisation.query.refetch()}>Retry</button></div>}
          {sectionContent && tabs.map((tab) => {
            const shown = tab.key === active
            const work = tab.kind === 'chat' ? activeItems.find(({ id }) => id === tab.workId) : undefined
            const targets = work?.conversations.flatMap((ref) => {
              const id = ref.scope === 'local' && localCodexThreadId(ref.id)
              const target = id ? chatList.find((entry) => entry.id === id) : undefined
              return target ? [target] : []
            })
            return <div className="workspace-panel" key={tab.key} role="tabpanel" id={'panel-' + tab.key}
              aria-labelledby={'tab-' + tab.key} hidden={!shown}>
              {tab.kind === 'chat' ? <ContextView sidebar={
                <div className="prompt-list"><button type="button" className="action" onClick={() => show('conversations')}>Browse chats</button>
                  {projects.some(({ chatIds }) => chatIds.includes(tab.id)) && <section className="conversation-group" aria-label="Related projects">
                    <h2>Projects</h2>
                    {projects.filter(({ chatIds }) => chatIds.includes(tab.id)).map((project) => <button type="button" key={project.id}
                      className="work-row" onClick={() => openProject(project)}>{project.name}</button>)}
                  </section>}
                  <LiveChatList chats={chatList} status={liveActivity} active={tab.id} /></div>
              }>
                <LiveChatWorkspace tab={{ ...tab, title: liveChats.get(tab.id)?.title ?? tab.title }} active={shown} targets={targets} />
              </ContextView> : tab.kind === 'general-chat' ? <ContextView sidebar={
                <div className="prompt-list">
                  <button type="button" className="action" onClick={() => show('conversations')}>Browse chats</button>
                  <GeneralChatList chats={generalChats} active={tab.id} />
                </div>
              }><GeneralChatWorkspace id={tab.id} active={shown} /></ContextView>
                : tab.kind === 'project' ? projectView && <Projects {...projectView} id={tab.id} />
                : (organisation.query.data || !['work-items', 'asana', 'conversations', 'archive'].includes(tab.key))
                && sectionContent[tab.key]}
            </div>
          })}
        </main>
        {preferences.missionOpen && <>
          {dockMission && <Splitter preference="missionWidth" panelId="mission-control" label="Resize Mission Control"
            width={missionWidth} reverse pending={preferenceMutation.isPending}
            preview={(width) => previewWidth('missionWidth', width)} commit={(width) => commitWidth('missionWidth', width)} />}
          <MissionControl widgets={widgets} available={availableWidgets} entries={outstanding} running={running}
            deadlines={deadlines} connections={visibleProviders.map(({ key, name }) => ({ name, status: snapshot?.[key] }))}
            sources={{ attention: codexFeed, live: liveFeed, overview: overviewFeed }} hasAsana={product.asana}
            hasMacOffice={Boolean(snapshot?.macOffice)} officeSources={officeSources} github={githubAvailable ? github : null}
            pending={widgetsPending} error={missionError} change={changeWidgets}
            openAttention={() => { if (!dockMission) applyLayout({ missionOpen: false }); show('attention') }}
            openTarget={(target) => { if (!dockMission) applyLayout({ missionOpen: false }); openTarget(target) }}
            close={() => applyLayout({ missionOpen: false })} />
        </>}
        {palette && <CommandPalette entries={paletteEntries} close={() => setPalette(false)} />}
        {editor && <WorkItemEditor item={editor.item} onClose={() => setEditor(null)} onSaved={saved} onRemoved={removed}
          onConflict={() => void refetch()} />}
      </div>
    </ContextPaneSettings>
  </ProductContext>
}
