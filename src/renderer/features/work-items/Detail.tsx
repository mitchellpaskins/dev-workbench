import { asanaRef, type AsanaRef } from '../../../shared/asana'
import { useAsanaConnection, useAsanaTask } from '../asana/queries'
import type { ExternalRef, WorkItem } from '../../../shared/domain'
import { codexOutcomeLabels, localCodexThreadId, type CodexWatch, type LinkedCodexActivity } from '../../../shared/codex-tracking'
import type { LiveRuntime } from '../../../shared/codex-live'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { OrganisationControls } from '../organisation/Sections'
import { sourceRef, useOrganisation, workPriorityRef, workRef } from '../organisation/organisation'
import { Checklist } from '../checklist/Checklist'
import { useCodexWatchAction } from '../codex/tracking'
import { workActivity, WorkActivityDots } from './activity'
import { OpenConversation } from '../codex/desktop'
import { LiveChatButton } from '../codex/LiveChat'
import { ContinueDesktop } from '../codex/ContinueDesktop'
import { ChatPromptActions } from '../prompts/ChatActions'
import { AttachAsana } from './AttachAsana'
import { Ingest } from './Ingest'
import { sameRef } from './work-items'
import { useProduct } from '../../product'
import { githubPullRequest, linkedGitHubRow, type GitHubRef, type GitHubRow } from '../../../shared/github'
import { GitHubBadges } from '../mission/GitHubActivity'
import type { Project } from '../../../shared/projects'

const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const activityDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const formatDue = (iso: string) => date.format(new Date(iso))

export function Detail({ item, snapshot, edit, manageAsana, browseCodex, watches, linkedActivity, liveActivity, onUpdated, project, openProject, githubRows, openPullRequest, setupCodexChat, canCreateCodexChat }: {
  item: WorkItem; snapshot: WorkbenchSnapshot; edit: () => void; manageAsana: (ref: AsanaRef) => void
  browseCodex: (ref: ExternalRef) => void; watches: CodexWatch[]
  onUpdated: (item: WorkItem) => void
  linkedActivity: Map<string, LinkedCodexActivity>
  liveActivity: Map<string, LiveRuntime>
  project?: Project
  openProject: (project: Project) => void
  setupCodexChat: () => void
  canCreateCodexChat: boolean
  githubRows?: GitHubRow[]
  openPullRequest: (ref: GitHubRef) => void
}) {
  const organisation = useOrganisation()
  const { asana, github } = useProduct()
  const markSeen = useCodexWatchAction()
  const reference = asanaRef.safeParse(item.asana)
  const connection = useAsanaConnection(asana && snapshot.mode === 'local' && reference.success)
  const asanaLive = Boolean(reference.success && snapshot.mode === 'local' &&
    connection.data?.account?.selected.includes(reference.data.scope))
  const details = useAsanaTask(item.asana, asanaLive)
  const ticket = asanaLive && details.data ? details.data : snapshot.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))
  const conversations = item.conversations.map((link) => ({
    link,
    archived: organisation.archived(sourceRef('codex', link)),
    data: snapshot.codex.conversations.find(({ ref }) => sameRef(link, ref)),
    watch: link.scope === 'local' ? watches.find(({ id }) => id === link.id.toLowerCase()) : undefined,
    activity: link.scope === 'local' ? linkedActivity.get(link.id.toLowerCase()) : undefined
  }))
  const checklist = item.asana ? { kind: 'asana' as const, ...item.asana } : workRef(item.id)
  const liveEnabled = snapshot.codex.capabilities.events === 'available'
  const liveTargets = conversations.flatMap(({ link, data, archived }) => {
    const id = link.scope === 'local' && !archived && localCodexThreadId(link.id)
    return id ? [{ id, title: data?.title || link.role || id }] : []
  })
  return (
    <aside id="work-item-inspector" className="detail" aria-label="Work item details">
      <header className="detail-heading">
        <div className="detail-title-row">
          <p className="eyebrow">{item.asana?.id ?? 'Independent work'}</p>
          <div className="button-group">
            {asana && <Ingest item={item} ticket={ticket} snapshot={snapshot} onUpdated={onUpdated} />}
            <button type="button" className="action" onClick={edit}>Edit</button>
          </div>
        </div>
        <h2>{ticket?.title || item.title}</h2>
        <p className="muted">Updated {activityDate.format(new Date(item.updatedAt))}</p>
        {project && <p className="work-project-link"><button type="button" className="action" onClick={() => openProject(project)}>{project.name}</button></p>}
        {item.tags.length > 0 && <ul className="tags" aria-label="Tags">
          {item.tags.map((tag, index) => <li key={index} className="pill">{tag}</li>)}
        </ul>}
      </header>
      <OrganisationControls reference={workRef(item.id)} priorityReference={workPriorityRef(item)} title={ticket?.title || item.title} />
      {asana && <details open>
        <summary>Asana ticket</summary>
        <p>{ticket ? [ticket.project, ticket.status, ticket.dueOn && `Due ${formatDue(ticket.dueOn)}`].filter(Boolean).join(' · ') : item.asana ? item.asana.scope + ' / ' + item.asana.id : 'No linked ticket'}</p>
        {!item.asana && <AttachAsana item={item} onUpdated={onUpdated} />}
        {reference.success && (asanaLive || ticket) && <button type="button" className="action linked-asana" onClick={() => manageAsana(reference.data)}>View Asana task</button>}
      </details>}
      <details open>
        <summary>Codex conversations <span className="count">{conversations.length}</span></summary>
        {canCreateCodexChat && <LiveChatButton work={item} onUpdated={onUpdated} targets={liveTargets} />}
        {canCreateCodexChat && !item.repository && <LiveChatButton work={item} onUpdated={onUpdated} targets={liveTargets} chooseWorktree />}
        {snapshot.mode === 'local' && !canCreateCodexChat && <button type="button" className="action"
          onClick={setupCodexChat}>Set up Workbench chat</button>}
        {conversations.length ? (
          <ul>{conversations.map(({ link, data, watch, archived, activity }) => (
            <li key={JSON.stringify([link.scope, link.id])}>
              {data?.title ?? archived?.title ?? link.id}
              <small>{[data ? null : link.scope, link.role, archived && 'Archived', data?.execution.status, data?.execution.evidence === 'inferred' && 'Inferred'].filter(Boolean).join(' · ')}</small>
              {data && <small>Recorded activity {activityDate.format(new Date(data.updatedAt))}</small>}
              {watch?.result && <small className={watch.unread ? 'new-result' : undefined}>
                Saved result · {codexOutcomeLabels[watch.result.outcome]}{watch.unread && ' · New'}
              </small>}
              {!archived && <WorkActivityDots value={workActivity([activity], [link.scope === 'local' ? liveActivity.get(link.id.toLowerCase()) : undefined])} showLabels />}
              <div className="button-group codex-link-actions">
                {!archived && activity?.unread && activity.result && <button type="button" className="action" disabled={markSeen.isPending}
                  onClick={() => activity.result && markSeen.mutate({ action: 'seen', id: activity.id, turnId: activity.result.turnId })}>
                  Mark as read
                </button>}
                {!archived && link.scope === 'local' ? <ContinueDesktop id={link.id} workId={item.id} onLinked={onUpdated} /> :
                  <OpenConversation reference={link} available={snapshot.codex.capabilities.openInDesktop === 'available'} />}
                {liveEnabled && !archived && link.scope === 'local' &&
                  <LiveChatButton id={link.id} title={data?.title || link.role || 'Codex chat'} work={item} targets={liveTargets} />}
                {(data || archived) && <button type="button" className="action" onClick={() => browseCodex(link)}>View in Workbench</button>}
              </div>
              {!archived && <ChatPromptActions chat={link} title={data?.title || link.id} item={item} ticket={ticket} snapshot={snapshot} />}
            </li>
          ))}</ul>
        ) : <p>No linked conversations</p>}
        {markSeen.error && <p className="error-text" role="alert">{markSeen.error.message}</p>}
      </details>
      <Checklist key={JSON.stringify(checklist)} owner={checklist} />
      <details open>
        <summary>Repository</summary>
        <p>{item.repository?.path ?? 'No repository linked'}</p>
        {item.repository?.branches.map((branch) => <code key={branch}>{branch}</code>)}
      </details>
      {item.pullRequests.length > 0 && <details open>
        <summary>Pull requests</summary>
        <ul>{item.pullRequests.map((url, index) => {
          const ref = github ? githubPullRequest(url) : null
          const row = ref && linkedGitHubRow(url, githubRows)
          return <li key={index}>
            {ref ? <button type="button" className="action" onClick={() => openPullRequest(ref)}>{row?.title ?? url}</button> : url}
            {row && <GitHubBadges row={row} />}
          </li>
        })}</ul>
      </details>}
      <details open>
        <summary>Notes</summary>
        <p className="notes">{item.notes || 'No notes'}</p>
      </details>
    </aside>
  )
}
