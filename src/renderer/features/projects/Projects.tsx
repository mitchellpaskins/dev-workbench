import { useState, type FormEvent, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { linkedGitHubRow, type GitHubRow } from '../../../shared/github'
import { localCodexThreadId } from '../../../shared/codex-tracking'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import type { Project, ProjectDraft, ProjectModule, ProjectNote, ProjectReply, ProjectRequest, ProjectResource } from '../../../shared/projects'
import { ContextView } from '../../Workspace'
import { useNavigation, type ChatTarget } from '../../navigation'
import { GitHubBadges } from '../mission/GitHubActivity'
import { Checklist } from '../checklist/Checklist'
import { LiveChatButton } from '../codex/LiveChat'
import { OpenConversation } from '../codex/desktop'
import { sourceRef, useOrganisation, workRef } from '../organisation/organisation'
import { LinkEditor, moduleNames, NoteEditor, ProjectDialog, ProjectEditor, ProjectLayoutEditor } from './ProjectForms'
import { projectsKey, useProjectActions, useProjectDetails, useProjects } from './queries'

type Edit = { kind: 'project' | 'layout' | 'link' | 'delete' }
  | { kind: 'note'; type: ProjectNote['kind']; note?: ProjectNote }
  | { kind: 'remove-resource'; value: ProjectResource }
type Action = (request: ProjectRequest, completed?: (reply: ProjectReply) => void) => void
const version = ({ id, updatedAt }: { id: string; updatedAt: string }) => ({ id, updatedAt })
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export function Projects({ id, snapshot, chats, onOpenItem, githubRows }: {
  id?: string; snapshot: WorkbenchSnapshot; chats: ChatTarget[]; onOpenItem: (id: string) => void
  githubRows?: GitHubRow[]
}) {
  const query = useProjects()
  const details = useProjectDetails(id)
  const actions = useProjectActions()
  const openProject = useNavigation((state) => state.openProject)
  const show = useNavigation((state) => state.show)
  const closeTab = useNavigation((state) => state.close)
  const [search, setSearch] = useState('')
  const [edit, setEdit] = useState<Edit>()
  const projects = query.data ?? []
  const current = projects.find((project) => project.id === id)
  const term = search.trim().toLowerCase()
  const filtered = projects.filter((project) => [project.name, project.description, ...project.tags].some((value) => value.toLowerCase().includes(term)))
  const pinned = filtered.filter(({ pinned, archivedAt }) => pinned && !archivedAt)
  const recent = filtered.filter(({ pinned, archivedAt }) => !pinned && !archivedAt)
  const archived = filtered.filter(({ archivedAt }) => archivedAt)
  const error = actions.error?.message

  function editor(next: Edit) {
    actions.reset()
    setEdit(next)
  }

  const run: Action = (request, completed) => {
    if (actions.isPending) return
    actions.mutate(request, { onSuccess: (reply) => { if (reply.status !== 'cancelled') completed?.(reply) } })
  }

  function save(draft: ProjectDraft, existing?: Project) {
    run({ action: 'save', previous: existing && version(existing), draft }, (reply) => {
      if (reply.status !== 'saved') return
      setEdit(undefined)
      openProject(reply.project)
    })
  }

  function update(partial: Partial<ProjectDraft>) {
    if (!current) return
    const { name, description, tags, layout, pinned } = current
    save({ name, description, tags, layout, pinned, ...partial }, current)
  }

  function list(entries: Project[]) {
    return <ul>{entries.map((project) => <li key={project.id}><button type="button" className="work-row"
      aria-pressed={id === project.id} onClick={() => openProject(project)}>
      <span>{project.name}</span>
      {project.tags.length > 0 && <small>{project.tags.join(' · ')}</small>}
    </button></li>)}</ul>
  }

  return <ContextView sidebar={
    <section className="prompt-list project-list" aria-label="Project list">
      <input type="search" aria-label="Search projects" placeholder="Search projects" value={search}
        onChange={(event) => setSearch(event.target.value)} />
      {pinned.length > 0 && <section aria-label="Pinned projects"><h3>Pinned</h3>{list(pinned)}</section>}
      {recent.length > 0 && list(recent)}
      {archived.length > 0 && <details open={term ? true : undefined}>
        <summary>Archived ({archived.length})</summary>{list(archived)}
      </details>}
      {term && !filtered.length && <p className="muted">No matching projects.</p>}
    </section>
  }>
    {query.isPending ? <p className="empty" role="status">Loading projects…</p>
      : query.isError ? <p className="empty error-text" role="alert">Could not load projects. <button className="action" onClick={() => void query.refetch()}>Retry</button></p>
        : !current ? <div className="project-page">
          {id ? <p>This project is unavailable.</p> : <h2>{projects.length ? 'Select a project' : 'No projects yet'}</h2>}
          <button type="button" className="action primary" onClick={() => editor({ kind: 'project' })}>New project</button>
        </div>
          : <article className="project-page" aria-label="Project details">
            <header className="project-heading">
              <div><h2>{current.name}</h2>{current.archivedAt && <p className="muted">Archived {date.format(new Date(current.archivedAt))}</p>}</div>
              <div className="button-group">
                {current.archivedAt ? <>
                  <button type="button" className="action" disabled={actions.isPending}
                    onClick={() => run({ action: 'archive', previous: version(current), archived: false })}>Restore project</button>
                  <button type="button" className="action" onClick={() => editor({ kind: 'delete' })}>Delete project</button>
                </> : <>
                  <button type="button" className="action" onClick={() => editor({ kind: 'project' })}>Edit project</button>
                  <button type="button" className="action" disabled={actions.isPending}
                    onClick={() => update({ pinned: !current.pinned })}>{current.pinned ? 'Unpin project' : 'Pin project'}</button>
                  <button type="button" className="action" onClick={() => editor({ kind: 'layout' })}>Modules</button>
                  <button type="button" className="action" disabled={actions.isPending}
                    onClick={() => run({ action: 'archive', previous: version(current), archived: true })}>Archive project</button>
                </>}
              </div>
            </header>
            {current.description && <p className="notes">{current.description}</p>}
            {current.tags.length > 0 && <ul className="tags" aria-label="Project tags">{current.tags.map((tag) => <li className="pill" key={tag}>{tag}</li>)}</ul>}
            {error && !edit && <p className="error-text" role="alert">{error}</p>}
            {details.isError && <p className="error-text" role="alert">Could not load project contents. <button className="action" onClick={() => void details.refetch()}>Retry</button></p>}
            {current.layout.filter(({ visible }) => visible).map(({ id: module }) => <ProjectModuleView key={module}
              module={module} project={current} projects={projects} snapshot={snapshot} chats={chats}
              notes={details.data?.notes ?? []} resources={details.data?.resources ?? []}
              pending={actions.isPending} run={run} editor={editor} onOpenItem={onOpenItem} githubRows={githubRows} />)}
          </article>}
    {edit?.kind === 'project' && <ProjectEditor project={current} pending={actions.isPending} requestError={error}
      close={() => setEdit(undefined)} save={(draft) => save(draft, current)} />}
    {edit?.kind === 'layout' && current && <ProjectLayoutEditor project={current} pending={actions.isPending} requestError={error}
      close={() => setEdit(undefined)} save={(layout) => update({ layout })} />}
    {edit?.kind === 'note' && current && <NoteEditor projectId={current.id} note={edit.note} kind={edit.type}
      pending={actions.isPending} requestError={error} close={() => setEdit(undefined)}
      submit={(request) => run(request, () => setEdit(undefined))} />}
    {edit?.kind === 'link' && current && <LinkEditor pending={actions.isPending} requestError={error} close={() => setEdit(undefined)}
      save={(label, url) => run({ action: 'add-link', projectId: current.id, label, url }, () => setEdit(undefined))} />}
    {edit?.kind === 'delete' && current && <ProjectDialog title="Delete project" close={() => setEdit(undefined)}>
      <div className="project-form">
        <p>Delete {current.name} and its notes, checklist and saved attachment copies? Linked Work Items and chats will still be available.</p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="button" className="action danger" disabled={actions.isPending}
          onClick={() => run({ action: 'delete', previous: version(current) }, () => {
            setEdit(undefined)
            show('projects')
            closeTab('project:' + current.id)
          })}>Permanently delete project</button>
      </div>
    </ProjectDialog>}
    {edit?.kind === 'remove-resource' && current && <ProjectDialog title="Remove project resource" close={() => setEdit(undefined)}>
      <div className="project-form">
        <p>{edit.value.kind === 'attachment' ? 'Delete the attachment copy of ' : 'Remove the link to '}{edit.value.label}?</p>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="button" className="action danger" disabled={actions.isPending}
          onClick={() => run({ action: 'remove-resource', projectId: current.id, resourceId: edit.value.id }, () => setEdit(undefined))}>Confirm removal</button>
      </div>
    </ProjectDialog>}
  </ContextView>
}

function Module({ id, actions, children }: { id: ProjectModule; actions?: ReactNode; children: ReactNode }) {
  return <section className="project-module" aria-label={moduleNames[id]}>
    <header><h3>{moduleNames[id]}</h3>{actions}</header>
    {children}
  </section>
}

function ProjectModuleView({ module, project, projects, snapshot, chats, notes, resources, pending, run, editor, onOpenItem, githubRows }: {
  module: ProjectModule; project: Project; projects: Project[]; snapshot: WorkbenchSnapshot; chats: ChatTarget[]
  notes: ProjectNote[]; resources: ProjectResource[]; pending: boolean; githubRows?: GitHubRow[]
  run: Action; editor: (edit: Edit) => void; onOpenItem: (id: string) => void
}) {
  const organisation = useOrganisation()
  const queryClient = useQueryClient()
  const [chatInput, setChatInput] = useState('')
  const projectId = project.id
  const readOnly = Boolean(project.archivedAt)
  const live = snapshot.codex.capabilities.events === 'available'
  const workItemAction = (itemId: string, linked: boolean) => run({ action: 'work-item', projectId, itemId, linked })

  if (module === 'checklist') return <Checklist owner={{ kind: 'project', scope: 'local', id: projectId }} readOnly={readOnly} />
  if (module === 'notes' || module === 'journal') {
    const type = module === 'notes' ? 'note' : 'journal'
    const entries = notes.filter(({ kind }) => kind === type)
    return <Module id={module} actions={!readOnly && <button type="button" className="action"
      onClick={() => editor({ kind: 'note', type })}>{type === 'note' ? 'New note' : 'New journal entry'}</button>}>
      {entries.length > 0 && <ul className="project-list-rows">{entries.map((note) => <li key={note.id}>
        <details><summary>{note.title}</summary><p className="notes">{note.body}</p>
          {!readOnly && <button type="button" className="action" onClick={() => editor({ kind: 'note', type, note })}>Edit {type === 'note' ? 'note' : 'entry'}</button>}
        </details>
      </li>)}</ul>}
    </Module>
  }
  if (module === 'work-items') {
    const assigned = new Set(projects.flatMap(({ workItemIds }) => workItemIds))
    const available = snapshot.workItems.filter(({ id }) => !assigned.has(id) && !organisation.archived(workRef(id)))
    const related = snapshot.workItems.filter(({ id }) => project.workItemIds.includes(id))
    return <Module id={module} actions={!readOnly && available.length > 0 && <form className="button-group" onSubmit={(event) => {
      event.preventDefault()
      const value = String(new FormData(event.currentTarget).get('item'))
      if (value) workItemAction(value, true)
    }}>
      <select name="item" aria-label="Work item to link" defaultValue="" required>
        <option value="" disabled>Choose work item</option>
        {available.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
      <button className="action" disabled={pending}>Link work item</button>
    </form>}>
      {related.length ? <ul className="project-list-rows">{related.map((item) => <li key={item.id} className="project-row">
        <button type="button" className="action" onClick={() => onOpenItem(item.id)}>{item.title}</button>
        {!readOnly && <button type="button" className="action" aria-label={'Unlink ' + item.title} disabled={pending}
          onClick={() => workItemAction(item.id, false)}>Unlink</button>}
      </li>)}</ul> : <p className="muted">Create work items from the Work items view.</p>}
    </Module>
  }
  if (module === 'chats') {
    const available = chats.filter(({ id }) => !project.chatIds.includes(id))
    const lookup = new Map(chats.map((chat) => [chat.id, chat.title]))
    const linked = project.chatIds.map((id) => ({ id, title: lookup.get(id) ?? id }))
    const attach = async (chatId: string) => {
      const reply = await window.workbench.projects({ action: 'chat', projectId, chatId, linked: true })
      await queryClient.invalidateQueries({ queryKey: projectsKey })
      return reply.status === 'ok'
    }
    function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault()
      const selected = localCodexThreadId(String(new FormData(event.currentTarget).get('chat') || ''))
      const id = chatInput ? localCodexThreadId(chatInput) : selected
      if (id) run({ action: 'chat', projectId, chatId: id, linked: true }, () => setChatInput(''))
    }
    return <Module id={module} actions={!readOnly && live && <LiveChatButton onCreated={attach} />}>
      {!readOnly && <form className="button-group project-chat-link" onSubmit={submit}>
        {available.length > 0 && <select name="chat" aria-label="Chat to link" defaultValue="">
          <option value="">Choose chat</option>
          {available.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        </select>}
        <input aria-label="Codex chat link or ID" placeholder="Codex chat link or ID" maxLength={512} value={chatInput} onChange={(event) => setChatInput(event.target.value)} />
        <button className="action" disabled={pending || Boolean(chatInput && !localCodexThreadId(chatInput))}>Link chat</button>
      </form>}
      {linked.length > 0 && <ul className="project-list-rows">{linked.map(({ id, title }) => {
        const ref = { scope: 'local', id }
        const archived = organisation.archived(sourceRef('codex', ref))
        return <li key={id} className="project-row">
          <span className="wrap-text">{title}{archived ? ' · Archived' : ''}</span>
          {live && !archived && <LiveChatButton id={id} title={title} targets={linked} />}
          {!live && !archived && <OpenConversation reference={ref} available={snapshot.codex.capabilities.openInDesktop === 'available'} />}
          {!readOnly && <button type="button" className="action" aria-label={'Unlink chat ' + title} disabled={pending}
            onClick={() => run({ action: 'chat', projectId, chatId: id, linked: false })}>Unlink</button>}
        </li>
      })}</ul>}
    </Module>
  }
  const selected = resources.filter(({ kind }) => module === 'links' ? kind === 'web' : module === 'repositories'
    ? kind === 'repository' : kind !== 'web' && kind !== 'repository')
  const pick = (kind: 'attachment' | 'file' | 'folder' | 'repository') => run({ action: 'pick-resource', projectId, kind })
  return <Module id={module} actions={!readOnly && <div className="button-group">
    {module === 'links' ? <button type="button" className="action" onClick={() => editor({ kind: 'link' })}>Add link</button>
      : snapshot.mode === 'local' && (module === 'repositories'
        ? <button type="button" className="action" disabled={pending} onClick={() => pick('repository')}>Add repository</button>
        : <>
          <button type="button" className="action" disabled={pending} onClick={() => pick('attachment')}>Copy attachment</button>
          <button type="button" className="action" disabled={pending} onClick={() => pick('file')}>Link file</button>
          <button type="button" className="action" disabled={pending} onClick={() => pick('folder')}>Link folder</button>
        </>)}
  </div>}>
    {selected.length > 0 && <ul className="project-list-rows">{selected.map((resource) => {
      const row = resource.kind === 'web' && linkedGitHubRow(resource.url, githubRows)
      return <li key={resource.id} className="project-row">
        <span className="wrap-text" title={'path' in resource ? resource.path : 'url' in resource ? resource.url : undefined}>
          {resource.label}{resource.kind === 'attachment' && <small> · Copy</small>}
          {row && <GitHubBadges row={row} />}
        </span>
        <button type="button" className="action" disabled={pending}
          onClick={() => run({ action: 'open-resource', projectId, resourceId: resource.id })}>{resource.kind === 'web' ? 'Open link' : 'Reveal'}</button>
        {!readOnly && <button type="button" className="action" aria-label={'Remove ' + resource.label}
          onClick={() => editor({ kind: 'remove-resource', value: resource })}>Remove</button>}
      </li>
    })}</ul>}
  </Module>
}
