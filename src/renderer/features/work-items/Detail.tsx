import { asanaRef, type AsanaRef } from '../../../shared/asana'
import { useAsanaConnection, useAsanaTask } from '../asana/queries'
import type { ExternalRef, WorkItem } from '../../../shared/domain'
import { codexOutcomeLabels, type CodexWatch } from '../../../shared/codex-tracking'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { OrganisationControls } from '../organisation/Sections'
import { sourceRef, useOrganisation, workRef } from '../organisation/organisation'
import { Checklist } from '../checklist/Checklist'
import { OpenConversation } from '../codex/desktop'
import { PromptToolbar } from '../prompts/Toolbar'
import { sameRef } from './work-items'

const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const activityDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const formatDue = (iso: string) => date.format(new Date(iso))

export function Detail({ item, snapshot, edit, manageAsana, browseCodex, watches }: {
  item: WorkItem; snapshot: WorkbenchSnapshot; edit: () => void; manageAsana: (ref: AsanaRef) => void
  browseCodex: (ref: ExternalRef) => void; watches: CodexWatch[]
}) {
  const organisation = useOrganisation()
  const reference = asanaRef.safeParse(item.asana)
  const connection = useAsanaConnection(snapshot.mode === 'local' && reference.success)
  const asanaLive = Boolean(reference.success && snapshot.mode === 'local' &&
    connection.data?.account?.selected.includes(reference.data.scope))
  const details = useAsanaTask(item.asana, asanaLive)
  const ticket = asanaLive && details.data ? details.data : snapshot.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))
  const conversations = item.conversations.map((link) => ({
    link,
    archived: organisation.archived(sourceRef('codex', link)),
    data: snapshot.codex.conversations.find(({ ref }) => sameRef(link, ref)),
    watch: link.scope === 'local' ? watches.find(({ id }) => id === link.id) : undefined
  }))
  const checklist = item.asana ? { kind: 'asana' as const, ...item.asana } : workRef(item.id)
  return (
    <aside id="work-item-inspector" className="detail" aria-label="Work item details">
      <header className="detail-heading">
        <div className="detail-title-row">
          <p className="eyebrow">{item.asana?.id ?? 'Independent work'}</p>
          <button type="button" className="action" onClick={edit}>Edit</button>
        </div>
        <h2>{ticket?.title || item.title}</h2>
        <p className="muted">Updated {activityDate.format(new Date(item.updatedAt))}</p>
        {item.tags.length > 0 && <ul className="tags" aria-label="Tags">
          {item.tags.map((tag, index) => <li key={index} className="pill">{tag}</li>)}
        </ul>}
      </header>
      <OrganisationControls reference={workRef(item.id)} title={ticket?.title || item.title} />
      <details open>
        <summary>Asana ticket</summary>
        <p>{ticket ? [ticket.project, ticket.status, ticket.dueOn && `Due ${formatDue(ticket.dueOn)}`].filter(Boolean).join(' · ') : item.asana ? item.asana.scope + ' / ' + item.asana.id : 'No linked ticket'}</p>
        {reference.success && (asanaLive || ticket) && <button type="button" className="action linked-asana" onClick={() => manageAsana(reference.data)}>View Asana task</button>}
      </details>
      <details open>
        <summary>Codex conversations <span className="count">{conversations.length}</span></summary>
        {conversations.length ? (
          <ul>{conversations.map(({ link, data, watch, archived }) => (
            <li key={JSON.stringify([link.scope, link.id])}>
              {data?.title ?? archived?.title ?? link.id}
              <small>{[data ? null : link.scope, link.role, archived && 'Archived', data?.execution.status, data?.execution.evidence === 'inferred' && 'Inferred'].filter(Boolean).join(' · ')}</small>
              {data && <small>Recorded activity {activityDate.format(new Date(data.updatedAt))}</small>}
              {watch?.result && <small className={watch.unread ? 'new-result' : undefined}>
                Saved result · {codexOutcomeLabels[watch.result.outcome]}{watch.unread && ' · New'}
              </small>}
              <div className="button-group codex-link-actions">
                <OpenConversation reference={link} available={snapshot.codex.capabilities.openInDesktop === 'available'} />
                {(data || archived) && <button type="button" className="action" onClick={() => browseCodex(link)}>View in Workbench</button>}
              </div>
            </li>
          ))}</ul>
        ) : <p>No linked conversations</p>}
      </details>
      <Checklist key={JSON.stringify(checklist)} owner={checklist} />
      <PromptToolbar item={item} snapshot={snapshot} ticket={ticket} />
      <details open>
        <summary>Repository</summary>
        <p>{item.repository?.path ?? 'No repository linked'}</p>
        {item.repository?.branches.map((branch) => <code key={branch}>{branch}</code>)}
      </details>
      {item.pullRequests.length > 0 && <details open>
        <summary>Pull requests</summary>
        <ul>{item.pullRequests.map((url, index) => <li key={index}>{url}</li>)}</ul>
      </details>}
      <details open>
        <summary>Notes</summary>
        <p className="notes">{item.notes || 'No notes'}</p>
      </details>
    </aside>
  )
}
