import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AsanaRef, AsanaTaskDetail, AsanaUpdate, AsanaWorkflow } from '../../../shared/asana'
import { conversationRole, type AsanaTask, type ExternalRef, type WorkItem } from '../../../shared/domain'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { Checklist } from '../checklist/Checklist'
import { OpenConversation } from '../codex/desktop'
import { sourceRef, useOrganisation } from '../organisation/organisation'
import { OrganisationControls } from '../organisation/Sections'
import { sameRef } from '../work-items/work-items'
import { ChatPromptActions } from '../prompts/ChatActions'
import { asanaCall, asanaDataKey, taskKey, useAsanaTask } from './queries'

const dated = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

export function TaskPanel({ refValue, summary, live, demo, snapshot, onOpenConversation, onLinked, onChanged, onOpenItem, onOpenRelated }: {
  refValue: AsanaRef
  summary?: AsanaTask
  live: boolean
  demo: boolean
  snapshot: WorkbenchSnapshot
  onOpenConversation: (ref: ExternalRef) => void
  onLinked: (item: WorkItem) => void
  onChanged: () => void
  onOpenItem: (id: string) => void
  onOpenRelated: (ref: ExternalRef) => void
}) {
  const client = useQueryClient()
  const task = useAsanaTask(refValue, live)
  const [openError, setOpenError] = useState('')
  const update = useMutation({
    mutationFn: (value: AsanaUpdate) => asanaCall({ action: 'update', ref: refValue, update: value }, 'task'),
    onSuccess: (value) => {
      client.setQueryData(taskKey(refValue), value)
      onChanged()
    }
  })
  const displayed = task.data ?? summary

  async function open() {
    setOpenError('')
    try {
      await asanaCall({ action: 'openTask', ref: refValue }, 'done')
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : 'Could not open Asana.')
    }
  }

  return (
    <section className="conversation-detail asana-task-panel" aria-label="Asana task details">
      <header>
        <div className="detail-title-row">
          <h2>{displayed?.title ?? 'Asana task'}</h2>
          {!demo && <button type="button" className="action" onClick={() => void open()}>Open in Asana</button>}
        </div>
        <p className="muted">{[displayed?.project, displayed?.status,
          displayed?.dueOn && 'Due ' + displayed.dueOn, displayed?.completed && 'Completed'].filter(Boolean).join(' · ')}</p>
      </header>
      {displayed && <OrganisationControls reference={sourceRef('asana', refValue)} title={displayed.title} />}
      {openError && <p className="error-text" role="alert">{openError}</p>}
      {live && task.isPending && <p role="status">Loading task details…</p>}
      {live && task.error && <p className="error-text" role="alert">
        {task.error.message} <button className="action" onClick={() => void task.refetch()}>Retry</button>
      </p>}
      <section className="conversation-link" aria-label="Description">
        <h3>Description</h3>
        <p className="notes wrap-text">{displayed?.description || (task.data ? 'No description.' : 'Description available when the task loads.')}</p>
        {displayed?.acceptanceCriteria && <>
          <h3>Acceptance criteria</h3>
          <p className="notes wrap-text">{displayed.acceptanceCriteria}</p>
        </>}
      </section>
      {displayed && <>
        <TaskRelationships task={displayed} live={live} open={onOpenRelated} />
        <Checklist owner={{ kind: 'asana', ...refValue }} />
        <WorkItemLink task={displayed} snapshot={snapshot} onLinked={onLinked}
          onOpen={onOpenItem} onOpenConversation={onOpenConversation} />
      </>}
      {live && task.data && (
        <>
          <TaskUpdates task={task.data} update={update.mutate} pending={update.isPending} />
          {update.error && <p className="error-text" role="alert">{update.error.message}</p>}
          {task.data.fields.length > 0 && (
            <details className="asana-task-details">
              <summary>Custom field values</summary>
              <dl className="asana-field-values">
                {task.data.fields.map((field) => (
                  <div key={field.gid}>
                    <dt>{field.name}</dt>
                    <dd>{field.display || (field.values.map(({ name }) => name).join(', ') || 'Unset')}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          <WorkflowFields task={task.data} update={update.mutate} pending={update.isPending} />
          <Comments refValue={refValue} />
        </>
      )}
    </section>
  )
}

function TaskRelationships({ task, live, open }: { task: AsanaTask; live: boolean; open: (ref: ExternalRef) => void }) {
  const [expanded, setExpanded] = useState(false)
  const organisation = useOrganisation()
  const { scope, id } = task.ref
  const children = useQuery({
    queryKey: [...asanaDataKey, 'subtasks', scope, id], enabled: live && expanded, gcTime: 0,
    queryFn: () => asanaCall({ action: 'subtasks', ref: { scope, id } }, 'subtasks')
  })
  const visible = children.data?.filter(({ gid }) => !organisation.archived(sourceRef('asana', { scope, id: gid })))
  const parentArchived = task.parent && organisation.archived(sourceRef('asana', task.parent.ref))
  if (!task.parent && !live) return null
  return <section className="conversation-link" aria-label="Asana task relationships">
    {task.parent && <p>Parent task{' '}
      {parentArchived ? <span>{task.parent.title} · Archived in Workbench</span> :
        <button className="action" type="button" onClick={() => task.parent && open(task.parent.ref)}>
          {task.parent.title || task.parent.ref.id}
        </button>}
    </p>}
    {live && <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>Incomplete subtasks</summary>
      {children.isPending && <p role="status">Loading subtasks…</p>}
      {children.error && <p className="error-text" role="alert">{children.error.message}{' '}
        <button type="button" className="action" onClick={() => void children.refetch()}>Retry</button>
      </p>}
      {visible?.length === 0 && <p className="muted">No incomplete subtasks to display.</p>}
      {Boolean(visible?.length) && <ul>{visible?.map(({ gid, name }) => (
        <li key={gid}><button type="button" className="work-row" onClick={() => open({ scope, id: gid })}>{name}</button></li>
      ))}</ul>}
    </details>}
  </section>
}

function WorkItemLink({ task, snapshot, onLinked, onOpen, onOpenConversation }: {
  task: AsanaTask
  snapshot: WorkbenchSnapshot
  onLinked: (item: WorkItem) => void
  onOpen: (id: string) => void
  onOpenConversation: (ref: ExternalRef) => void
}) {
  const { workItems: items, codex } = snapshot
  const [selected, setSelected] = useState('')
  const [chatKey, setChatKey] = useState('')
  const [role, setRole] = useState<(typeof conversationRole.options)[number] | ''>('')
  const organisation = useOrganisation()
  const linked = items.filter(({ asana }) => sameRef(asana, task.ref))
  const candidates = items.filter(({ asana }) => !asana)
  const key = (ref: { scope: string; id: string }) => JSON.stringify([ref.scope, ref.id])
  const attached = [...new Map(linked.flatMap(({ conversations }) => conversations)
    .map((entry) => [key(entry), entry])).values()]
  const candidatesForChat = codex.conversations.filter(({ ref }) => !organisation.archived(sourceRef('codex', ref)) &&
    !attached.some((entry) => sameRef(entry, ref)))
  const chat = candidatesForChat.find(({ ref }) => key(ref) === chatKey)
  const mutation = useMutation({
    mutationFn: async ({ item, attach }: { item?: WorkItem; attach?: WorkItem['conversations'][number] }) => {
      const result = await window.workbench.saveWorkItem({
        previous: item && { id: item.id, updatedAt: item.updatedAt },
        draft: {
          title: item?.title ?? (task.title.trim().slice(0, 240) || 'Asana task'),
          asana: task.ref, notes: item?.notes ?? '',
          conversations: [...(item?.conversations ?? []), ...(attach ? [attach] : [])], todoist: item?.todoist ?? [],
          repository: item?.repository ?? null, pullRequests: item?.pullRequests ?? [],
          tags: item?.tags ?? [], display: item?.display ?? {}
        }
      })
      if (result.status === 'conflict') throw new Error('This work item changed elsewhere. Choose it again after refreshing.')
      return result.item
    },
    onSuccess: (item, { attach }) => {
      onLinked(item)
      if (attach) { setChatKey(''); setRole('') }
    }
  })
  const target = candidates.find(({ id }) => id === selected)
  return (
    <section className="conversation-link" aria-label="Workbench links">
      <h3>Work items</h3>
      {linked.map(({ id, title }) => <button type="button" className="action" key={id} onClick={() => onOpen(id)}>{title}</button>)}
      {!linked.length && <div className="button-group">
        <button type="button" className="action" disabled={mutation.isPending} onClick={() => mutation.mutate({})}>Create work item</button>
        {candidates.length > 0 && <>
          <select aria-label="Work item to link" value={selected} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Choose existing work item</option>
            {candidates.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
          <button type="button" className="action" disabled={!target || mutation.isPending} onClick={() => mutation.mutate({ item: target })}>Link work item</button>
        </>}
      </div>}
      <h3>Codex chats</h3>
      {attached.length > 0 && <ul aria-label="Linked Codex chats">{attached.map((entry) => {
        const conversation = codex.conversations.find(({ ref }) => sameRef(entry, ref))
        const archived = organisation.archived(sourceRef('codex', entry))
        return <li className="asana-chat" key={key(entry)}>
          <div className="wrap-text">{conversation?.title ?? archived?.title ?? entry.id}
            {(entry.role || archived) && <small>{[entry.role, archived && 'Archived'].filter(Boolean).join(' · ')}</small>}
          </div>
          <div className="button-group">
            {conversation && <button type="button" className="action" onClick={() => onOpenConversation(entry)}>
              View in Workbench
            </button>}
            <OpenConversation reference={entry} available={codex.capabilities.openInDesktop === 'available'} />
          </div>
          {!archived && <ChatPromptActions chat={entry} title={conversation?.title || entry.id} ticket={task}
            item={linked.find((work) => work.conversations.some((ref) => sameRef(ref, entry)))} snapshot={snapshot} />}
        </li>
      })}</ul>}
      {candidatesForChat.length > 0 && <>
        <div className="field-grid">
          <label>Codex chat<select aria-label="Codex chat" value={chatKey} onChange={(event) => setChatKey(event.target.value)}>
            <option value="">Choose a chat</option>
            {candidatesForChat.map(({ ref, title }) => <option value={key(ref)} key={key(ref)}>{title || ref.id}</option>)}
          </select></label>
          <label>Conversation role<select value={role} onChange={(event) => {
            setRole(event.target.value ? conversationRole.parse(event.target.value) : '')
          }}>
            <option value="">Unassigned</option>
            {conversationRole.options.map((option) => <option key={option}>{option}</option>)}
          </select></label>
        </div>
        <button type="button" className="action" disabled={!chat || mutation.isPending}
          onClick={() => chat && mutation.mutate({ item: linked[0] ?? target, attach: { ...chat.ref, role: role || undefined } })}>
          Link Codex chat
        </button>
      </>}
      {!attached.length && !candidatesForChat.length && <p className="muted">Link a saved chat by ID from the work item editor.</p>}
      {mutation.error && <p className="error-text" role="alert">{mutation.error.message}</p>}
    </section>
  )
}

type UpdateFn = (update: AsanaUpdate) => void

function TaskUpdates({ task, update, pending }: { task: AsanaTaskDetail; update: UpdateFn; pending: boolean }) {
  const [assigning, setAssigning] = useState(false)
  const [search, setSearch] = useState('')
  const assignees = useQuery({
    queryKey: [...asanaDataKey, 'assignees', task.ref.scope], enabled: assigning,
    queryFn: () => asanaCall({ action: 'assignees', ref: task.ref }, 'assignees'), gcTime: 0
  })
  const users = (assignees.data ?? []).filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 120)
  if (task.assignee && !users.some(({ gid }) => gid === task.assignee?.gid)) users.unshift(task.assignee)

  function setDue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('due') ?? '') || null
    if (value !== task.dueOn) update({ kind: 'due', value })
  }

  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('assignee') ?? '') || null
    if (value !== (task.assignee?.gid ?? null)) update({ kind: 'assignee', value })
  }

  return (
    <section className="conversation-link" aria-label="Task changes">
      <h3>Task changes</h3>
      <button type="button" className="action" disabled={pending}
        onClick={() => update({ kind: 'completed', value: !task.completed })}>
        {task.completed ? 'Mark incomplete' : 'Mark complete'}
      </button>
      <form className="task-form" onSubmit={setDue} key={task.dueOn}>
        <label>Due date<input name="due" type="date" defaultValue={task.dueOn ?? ''} disabled={pending} /></label>
        <button type="submit" className="action" disabled={pending}>Save due date</button>
      </form>
      <div className="button-group">
        <p className="muted">Assignee · {task.assignee?.name ?? 'Unassigned'}</p>
        <button type="button" className="action" aria-expanded={assigning} onClick={() => setAssigning(!assigning)}>Change assignee</button>
      </div>
      {assigning && <>
        {assignees.isPending && <p role="status">Loading workspace members…</p>}
        {assignees.error && <p className="error-text" role="alert">{assignees.error.message}</p>}
        {assignees.data && <>
          <input type="search" aria-label="Search workspace members" placeholder="Search workspace members"
            value={search} onChange={(event) => setSearch(event.target.value)} />
          <form className="task-form" onSubmit={assign} key={task.assignee?.gid}>
            <label>Assignee<select name="assignee" disabled={pending} defaultValue={task.assignee?.gid ?? ''}>
              <option value="">Unassigned</option>
              {users.map(({ gid, name }) => <option key={gid} value={gid}>{name}</option>)}
            </select></label>
            <button type="submit" className="action" disabled={pending}>Save assignee</button>
          </form>
        </>}
      </>}
    </section>
  )
}

function WorkflowFields({ task, update, pending }: { task: AsanaTaskDetail; update: UpdateFn; pending: boolean }) {
  const [show, setShow] = useState(false)
  const [selected, setSelected] = useState('')
  const project = task.memberships.find((value) => value.project.gid === selected) ?? task.memberships[0]
  const workflow = useQuery({
    queryKey: [...asanaDataKey, 'workflow', task.ref.scope, task.ref.id, project?.project.gid],
    enabled: show && Boolean(project),
    queryFn: () => asanaCall({ action: 'workflow', ref: task.ref, project: project.project.gid }, 'workflow'),
    gcTime: 0
  })
  if (!project) return null
  return (
    <details className="asana-task-details" onToggle={(event) => setShow(event.currentTarget.open)}>
      <summary>Project workflow</summary>
      <div className="conversation-link">
        <label>Project<select value={project.project.gid} onChange={(event) => setSelected(event.target.value)} disabled={pending}>
          {task.memberships.map(({ project }) => <option key={project.gid} value={project.gid}>{project.name}</option>)}
        </select></label>
        {show && workflow.isPending && <p role="status">Loading project workflow…</p>}
        {show && workflow.error && <p className="error-text" role="alert">{workflow.error.message}</p>}
        {workflow.data && <WorkflowForm workflow={workflow.data} task={task} pending={pending} update={update} />}
      </div>
    </details>
  )
}

function WorkflowForm({ workflow, task, pending, update }: {
  workflow: AsanaWorkflow
  task: AsanaTaskDetail
  pending: boolean
  update: UpdateFn
}) {
  const currentSection = task.memberships.find(({ project }) => project.gid === workflow.project.gid)?.section
  const setSection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('section') ?? '')
    if (value && value !== currentSection?.gid) update({ kind: 'section', project: workflow.project.gid, value })
  }
  return (
    <>
      {workflow.unavailable.length > 0 && <p className="muted">{workflow.unavailable.join(' and ')} could not be loaded.</p>}
      {workflow.sections.length > 0 && <form className="task-form" key={workflow.project.gid + currentSection?.gid} onSubmit={setSection}>
        <label>Section<select name="section" defaultValue={currentSection?.gid ?? ''} disabled={pending} required>
          <option value="" disabled>Choose section</option>
          {workflow.sections.map(({ gid, name }) => <option key={gid} value={gid}>{name}</option>)}
        </select></label>
        <button type="submit" className="action" disabled={pending}>Move section</button>
      </form>}
      {workflow.fields.map((field) => {
        const current = task.fields.find(({ gid }) => gid === field.gid)
        const values = current?.values.map(({ gid }) => gid) ?? []
        function save(event: FormEvent<HTMLFormElement>) {
          event.preventDefault()
          const next = new FormData(event.currentTarget).getAll('value').map(String).filter(Boolean)
          if (next.length !== values.length || next.some((value) => !values.includes(value))) {
            update({ kind: 'field', project: workflow.project.gid, field: field.gid, values: next })
          }
        }
        return (
          <form key={field.gid + JSON.stringify(values)} className="task-form" onSubmit={save}>
            <label>{field.name}
              <select name="value" multiple={field.kind === 'multi_enum'} disabled={pending}
                defaultValue={field.kind === 'multi_enum' ? values : values[0] ?? ''}>
                {field.kind === 'enum' && <option value="">Unset</option>}
                {field.options.map(({ gid, name }) => <option key={gid} value={gid}>{name}</option>)}
              </select>
            </label>
            <button type="submit" className="action" disabled={pending}>Save {field.name}</button>
          </form>
        )
      })}
      {!workflow.sections.length && !workflow.fields.length && !workflow.unavailable.length && <p className="muted">No sections or editable enum fields.</p>}
    </>
  )
}

function Comments({ refValue }: { refValue: AsanaRef }) {
  const [show, setShow] = useState(false)
  const [text, setText] = useState('')
  const comments = useQuery({
    queryKey: [...asanaDataKey, 'comments', refValue.scope, refValue.id],
    queryFn: () => asanaCall({ action: 'comments', ref: refValue }, 'comments'),
    enabled: show, gcTime: 0
  })
  const send = useMutation({
    mutationFn: () => asanaCall({ action: 'comment', ref: refValue, text }, 'done'),
    onSuccess: () => { setText(''); void comments.refetch() }
  })
  return (
    <details className="asana-task-details" onToggle={(event) => setShow(event.currentTarget.open)}>
      <summary>Comments</summary>
      <div className="conversation-link">
        {show && comments.isPending && <p role="status">Loading comments…</p>}
        {show && comments.error && <p role="alert" className="error-text">
          {comments.error.message} <button type="button" className="action" onClick={() => void comments.refetch()}>Retry</button>
        </p>}
        {comments.data?.length === 0 && <p className="muted">No comments.</p>}
        {comments.data && <ol className="conversation-history">{comments.data.map((comment) => (
          <li key={comment.gid}>
            <strong>{comment.author}</strong> <small>{dated.format(new Date(comment.createdAt))}</small>
            <p className="notes wrap-text">{comment.text}</p>
          </li>
        ))}</ol>}
        <form className="asana-comment-form" onSubmit={(event) => {
          event.preventDefault()
          if (text.trim() && !send.isPending) send.mutate()
        }}>
          <label>Add a comment<textarea value={text} rows={3} maxLength={10000}
            onChange={(event) => setText(event.target.value)} disabled={send.isPending} /></label>
          <button type="submit" className="action primary" disabled={!text.trim() || send.isPending}>Post to Asana</button>
        </form>
        {send.error && <p className="error-text" role="alert">{send.error.message}</p>}
      </div>
    </details>
  )
}
