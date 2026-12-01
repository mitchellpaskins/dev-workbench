import { useEffect, useState, type FormEvent } from 'react'
import { asanaRef, type AsanaRef } from '../../../shared/asana'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import type { AsanaTask, ExternalRef, WorkItem } from '../../../shared/domain'
import { PrioritySections } from '../organisation/Sections'
import { sourceRef, useOrganisation } from '../organisation/organisation'
import { sameRef } from '../work-items/work-items'
import { Connection } from './Connection'
import { useAsanaConnection } from './queries'
import { TaskPanel } from './TaskPanel'

function dateOnly(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

function projectNames(task: AsanaTask) {
  return task.projectNames ?? (task.project ? [task.project] : [])
}

function statusNames(task: AsanaTask) {
  return [...new Set([...(task.statusNames ?? []), ...(task.status ? [task.status] : [])])]
}

function values(tasks: AsanaTask[], get: (task: AsanaTask) => string[]) {
  return [...new Set(tasks.flatMap(get))].sort((a, b) => a.localeCompare(b))
}

export function AsanaTasks({ tasks, items, focus, codex, onCache, onLinked, onOpenItem, onOpenConversation }: {
  tasks: AsanaTask[]
  items: WorkItem[]
  focus: AsanaRef | null
  codex: WorkbenchSnapshot['codex']
  onOpenConversation: (ref: ExternalRef) => void
  onCache: () => void
  onLinked: (item: WorkItem) => void
  onOpenItem: (id: string) => void
}) {
  const connection = useAsanaConnection()
  const organisation = useOrganisation()
  const [selected, setSelected] = useState<AsanaRef | null>(focus)
  const [search, setSearch] = useState('')
  const [project, setProject] = useState('')
  const [status, setStatus] = useState('')
  const [completion, setCompletion] = useState('open')
  const [due, setDue] = useState('')
  const [lookupScope, setLookupScope] = useState('')
  const [lookupError, setLookupError] = useState('')
  const account = connection.data?.account
  const currentSync = account?.lastSync
  const syncError = account?.syncError
  const today = new Date()
  const week = new Date(today)
  week.setDate(week.getDate() + 7)
  const date = dateOnly(today)
  const through = dateOnly(week)

  useEffect(() => {
    if (currentSync || syncError) onCache()
  }, [currentSync, syncError, onCache])

  const term = search.trim().toLowerCase()
  const activeTasks = tasks.filter(({ ref }) => !organisation.archived(sourceRef('asana', ref)))
  const filtered = activeTasks.filter((task) => {
    if (term && ![task.title, task.ref.id, ...projectNames(task)].some((value) => value.toLowerCase().includes(term))) return false
    if (project && !projectNames(task).includes(project)) return false
    if (status && !statusNames(task).includes(status)) return false
    if ((completion === 'open' && task.completed) || (completion === 'complete' && !task.completed)) return false
    if (due === 'none') return !task.dueOn
    if (due === 'overdue') return Boolean(!task.completed && task.dueOn && task.dueOn < date)
    if (due === 'upcoming') return Boolean(task.dueOn && task.dueOn >= date && task.dueOn <= through)
    return true
  }).sort((a, b) => organisation.comparePriority(sourceRef('asana', a.ref), sourceRef('asana', b.ref)) || (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') || a.title.localeCompare(b.title))
  const ref = selected && !organisation.archived(sourceRef('asana', selected))
    ? selected : filtered[0] ? asanaRef.parse(filtered[0].ref) : null
  const active = ref ? tasks.find((task) => sameRef(ref, task.ref)) : undefined
  const activeValid = ref && (active || account?.selected.includes(ref.scope))
  const demo = connection.data?.mode === 'demo'

  function openById(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const lookup = asanaRef.safeParse({ scope: form.get('scope'), id: form.get('id') })
    if (!lookup.success) { setLookupError('Enter a valid Asana task or subtask ID.'); return }
    if (organisation.archived(sourceRef('asana', lookup.data))) {
      setLookupError('This task is archived in Workbench. Restore it in Archive to open it here.')
      return
    }
    setLookupError('')
    setSelected(lookup.data)
  }

  function filter(set: (value: string) => void, option: string) {
    setSelected(null)
    set(option)
  }

  return (
    <>
      {connection.data && <Connection connected={connection.data} refresh={onCache} />}
      {connection.isPending && <p className="empty" role="status">Loading Asana connection…</p>}
      {connection.error && <p className="workspace-error error-text" role="alert">{connection.error.message}</p>}
      {syncError && tasks.length > 0 && <p className="workspace-error muted" role="status">
        Showing cached tasks. {currentSync ? 'Last successful sync ' + new Date(currentSync).toLocaleString() + '.' : 'Sync is unavailable.'}
      </p>}
      <div className="prompt-library catalogue">
        <section className="prompt-list asana-list" aria-label="Assigned tasks">
          <input type="search" aria-label="Search Asana tasks" placeholder="Search Asana tasks"
            value={search} onChange={(event) => filter(setSearch, event.target.value)} />
          <div className="field-grid asana-filters">
            <label>Project<select value={project} onChange={(event) => filter(setProject, event.target.value)}>
              <option value="">All projects</option>
              {values(activeTasks, projectNames).map((name) => <option key={name}>{name}</option>)}
            </select></label>
            <label>Status<select value={status} onChange={(event) => filter(setStatus, event.target.value)}>
              <option value="">All statuses</option>
              {values(activeTasks, statusNames).map((name) => <option key={name}>{name}</option>)}
            </select></label>
            <label>Completion<select value={completion} onChange={(event) => filter(setCompletion, event.target.value)}>
              <option value="open">Incomplete</option><option value="complete">Completed</option><option value="all">All tasks</option>
            </select></label>
            <label>Due date<select value={due} onChange={(event) => filter(setDue, event.target.value)}>
              <option value="">Any date</option><option value="overdue">Overdue</option>
              <option value="upcoming">Next 7 days</option><option value="none">No due date</option>
            </select></label>
          </div>
          {account && account.selected.length > 0 && <details className="asana-lookup">
            <summary>Open task or subtask by ID</summary>
            <form onSubmit={openById} className="task-form">
              <label>Workspace<select name="scope" value={account.selected.includes(lookupScope) ? lookupScope : account.selected[0]}
                onChange={(event) => setLookupScope(event.target.value)}>
                {account.workspaces.filter(({ gid }) => account.selected.includes(gid))
                  .map(({ gid, name }) => <option key={gid} value={gid}>{name}</option>)}
              </select></label>
              <label>Asana task ID<input name="id" maxLength={128} required /></label>
              <button type="submit" className="action">Open task</button>
            </form>
            {lookupError && <p className="error-text" role="alert">{lookupError}</p>}
          </details>}
          <p className="muted asana-count">{filtered.length} {filtered.length === 1 ? 'task' : 'tasks'}</p>
          {!filtered.length && <p className="muted">{activeTasks.length ? 'No matching tasks.' : tasks.length ? 'All assigned tasks are in the Archive.' : 'No assigned tasks to display.'}</p>}
          <PrioritySections kind="asana" items={filtered} reference={({ ref }) => sourceRef('asana', ref)}>
            {(group) => <ul>{group.map((task) => (
              <li key={JSON.stringify([task.ref.scope, task.ref.id])}>
                <button type="button" className="work-row" aria-pressed={sameRef(ref, task.ref)} onClick={() => setSelected(asanaRef.parse(task.ref))}>
                  <span>{task.title}</span>
                  <small>{[task.project, task.status, task.dueOn && 'Due ' + task.dueOn].filter(Boolean).join(' · ')}</small>
                </button>
              </li>
            ))}</ul>}
          </PrioritySections>
        </section>
        {ref && activeValid && <TaskPanel key={JSON.stringify(ref)} refValue={ref} summary={active}
          live={Boolean(account?.selected.includes(ref.scope))} demo={Boolean(demo)}
          items={items} codex={codex} onOpenConversation={onOpenConversation} onLinked={onLinked} onOpenItem={onOpenItem} onChanged={() => { setSelected(ref); onCache() }} />}
      </div>
    </>
  )
}
