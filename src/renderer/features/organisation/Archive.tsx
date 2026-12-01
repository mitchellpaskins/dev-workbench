import { useState } from 'react'
import { organisationKind, type OrganisationKind, type OrganisationSnapshot, type Priority } from '../../../shared/organisation'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { OpenConversation } from '../codex/desktop'
import { sameRef } from '../work-items/work-items'
import { asanaCall } from '../asana/queries'
import { asanaRef } from '../../../shared/asana'
import { CollapsibleSection, priorityLabels } from './Sections'
import { refKey, sourceRef, useOrganisation, useOrganisationAction, workPriorityRef, workRef } from './organisation'

const labels: Record<OrganisationKind, string> = {
  'work-item': 'Work items', codex: 'Codex conversations', asana: 'Asana tasks'
}
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
type Entry = OrganisationSnapshot['entries'][number]

function ArchiveRow({ entry, title, priority, snapshot }: {
  entry: Entry; title: string; priority: Priority; snapshot: WorkbenchSnapshot
}) {
  const restore = useOrganisationAction()
  const [openFailed, setOpenFailed] = useState(false)
  const ref = asanaRef.safeParse({ scope: entry.scope, id: entry.id })
  if (!entry.archive) return null
  return <li className="archive-row">
    <div>
      <strong>{title}</strong>
      <small>{priorityLabels[priority]} priority · Archived <time dateTime={entry.archive.at}>
        {date.format(new Date(entry.archive.at))}
      </time></small>
    </div>
    <div className="button-group">
      {entry.kind === 'codex' && entry.scope === 'local' && snapshot.codex.capabilities.openInDesktop === 'available' &&
        <OpenConversation reference={{ scope: entry.scope, id: entry.id }} available />}
      {entry.kind === 'asana' && ref.success && snapshot.mode !== 'demo' && <button className="action" type="button"
        onClick={() => {
          setOpenFailed(false)
          void asanaCall({ action: 'openTask', ref: ref.data }, 'done').catch(() => setOpenFailed(true))
        }}>Open in Asana</button>}
      <button className="action" type="button" aria-label={'Restore ' + title} disabled={restore.isPending}
        onClick={() => restore.mutate({ action: 'restore', ref: { kind: entry.kind, scope: entry.scope, id: entry.id } })}>Restore</button>
    </div>
    {(restore.isError || openFailed) && <p className="error-text" role="alert">
      {restore.isError ? 'Could not restore this item. Try again.' : 'Could not open this task in Asana.'}
    </p>}
  </li>
}

export function Archive({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  const organisation = useOrganisation()
  const [search, setSearch] = useState('')
  const names = new Map<string, string>([
    ...snapshot.workItems.map((item) => [refKey(workRef(item.id)),
      snapshot.asana.tasks.find(({ ref }) => sameRef(item.asana, ref))?.title || item.title] as const),
    ...snapshot.asana.tasks.map((task) => [refKey(sourceRef('asana', task.ref)), task.title] as const),
    ...snapshot.codex.conversations.map((chat) => [refKey(sourceRef('codex', chat.ref)), chat.title ?? ''] as const)
  ])
  const archived = (organisation.query.data?.entries ?? []).filter((entry) => entry.archive)
  const workPriorities = new Map(snapshot.workItems.map((item) => [
    refKey(workRef(item.id)), organisation.priority(workPriorityRef(item))
  ]))
  const title = (entry: Entry) => names.get(refKey(entry))?.trim() || entry.archive?.title || entry.id
  const results = archived.filter((entry) => title(entry).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => (b.archive?.at ?? '').localeCompare(a.archive?.at ?? '') || title(a).localeCompare(title(b)))
  return <section className="archive-list" aria-label="Archived items">
    <p className="muted">Archive hides items in Workbench. Restore returns them to their priority section.</p>
    {archived.length > 0 && <input type="search" aria-label="Search archive" placeholder="Search archive"
      value={search} onChange={(event) => setSearch(event.target.value)} />}
    {!results.length && <p className="empty">{archived.length ? 'No matching archived items.' : 'No archived items yet.'}</p>}
    {organisationKind.options.map((kind) => {
      const entries = results.filter((entry) => entry.kind === kind)
      return entries.length > 0 && <CollapsibleSection key={kind} group={{ kind, section: 'archive' }}
        label={labels[kind]} count={entries.length}>
        <ul>{entries.map((entry) => <ArchiveRow key={refKey(entry)} entry={entry} title={title(entry)} priority={workPriorities.get(refKey(entry)) ?? entry.priority} snapshot={snapshot} />)}</ul>
      </CollapsibleSection>
    })}
  </section>
}
