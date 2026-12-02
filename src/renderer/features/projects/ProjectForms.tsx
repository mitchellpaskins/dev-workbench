import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { defaultProjectLayout, projectDraft, type Project, type ProjectDraft, type ProjectModule, type ProjectNote, type ProjectRequest } from '../../../shared/projects'
import { webLink } from '../../../shared/transcript-links'
import { useProduct } from '../../product'

export const moduleNames: Record<ProjectModule, string> = {
  notes: 'Notes', checklist: 'Checklist', 'work-items': 'Work items', chats: 'Chats',
  files: 'Files and attachments', links: 'Links', repositories: 'Repositories', journal: 'Journal'
}

export function ProjectDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className="item-dialog project-dialog" aria-label={title}
    onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="dialog-heading"><h2>{title}</h2>
      <button type="button" className="action" onClick={close}>Close</button>
    </header>
    {children}
  </dialog>
}

export function ProjectEditor({ project, pending, requestError, save, close }: {
  project?: Project; pending: boolean; requestError?: string; save: (draft: ProjectDraft) => void; close: () => void
}) {
  const product = useProduct()
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const tags = Array.from(new Set(String(form.get('tags')).split(',').map((tag) => tag.trim()).filter(Boolean)))
    const layout = project?.layout ?? defaultProjectLayout.map((entry) => ({
      ...entry, visible: !['repositories', 'journal', ...(product.asana ? [] : ['work-items', 'chats'])].includes(entry.id)
    }))
    const result = projectDraft.safeParse({
      name: form.get('name'), description: form.get('description'), tags, layout, pinned: project?.pinned ?? false
    })
    if (result.success) {
      setError('')
      save(result.data)
    } else setError('Enter a project name and use up to 30 tags of 60 characters each.')
  }
  return <ProjectDialog title={project ? 'Edit project' : 'New project'} close={close}>
    <form className="project-form" onSubmit={submit}>
      <label>Name<input name="name" defaultValue={project?.name} required maxLength={160} autoFocus /></label>
      <label>Description<textarea name="description" rows={4} maxLength={8000} defaultValue={project?.description} /></label>
      <label>Tags<input name="tags" placeholder="Separate tags with commas" defaultValue={project?.tags.join(', ')} /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      {requestError && <p className="error-text" role="alert">{requestError}</p>}
      <button className="action primary" disabled={pending}>Save project</button>
    </form>
  </ProjectDialog>
}

export function ProjectLayoutEditor({ project, pending, requestError, save, close }: {
  project: Project; pending: boolean; requestError?: string; save: (layout: ProjectDraft['layout']) => void; close: () => void
}) {
  const [layout, setLayout] = useState(project.layout)
  function move(from: number, offset: -1 | 1) {
    const to = from + offset
    const next = [...layout]
    if (!next[to]) return
    const entry = next[from]
    next[from] = next[to]
    next[to] = entry
    setLayout(next)
  }
  return <ProjectDialog title="Project modules" close={close}>
    <form className="project-form" onSubmit={(event) => { event.preventDefault(); save(layout) }}>
      <ul className="project-module-options">{layout.map((entry, index) => <li key={entry.id}>
        <label><input type="checkbox" checked={entry.visible} onChange={(event) => {
          const visible = event.target.checked
          setLayout((current) => current.map((item) => item.id === entry.id ? { ...item, visible } : item))
        }} />{moduleNames[entry.id]}</label>
        <div className="button-group">
          <button type="button" className="action" aria-label={'Move ' + moduleNames[entry.id] + ' up'} disabled={index === 0}
            onClick={() => move(index, -1)}>↑</button>
          <button type="button" className="action" aria-label={'Move ' + moduleNames[entry.id] + ' down'} disabled={index === layout.length - 1}
            onClick={() => move(index, 1)}>↓</button>
        </div>
      </li>)}</ul>
      {requestError && <p className="error-text" role="alert">{requestError}</p>}
      <button className="action primary" disabled={pending}>Save modules</button>
    </form>
  </ProjectDialog>
}

export function NoteEditor({ projectId, note, kind, pending, requestError, submit, close }: {
  projectId: string; note?: ProjectNote; kind: ProjectNote['kind']; pending: boolean
  requestError?: string; submit: (request: ProjectRequest) => void; close: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const previous = note && { id: note.id, updatedAt: note.updatedAt }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title')).trim()
    if (!title) return
    submit({ action: 'save-note', projectId, previous, draft: { kind, title, body: String(form.get('body')) } })
  }
  return <ProjectDialog title={note ? 'Edit ' + (kind === 'note' ? 'note' : 'journal entry') : 'New ' + (kind === 'note' ? 'note' : 'journal entry')} close={close}>
    <form className="project-form" onSubmit={save}>
      <label>Title<input name="title" required maxLength={160} defaultValue={note?.title} autoFocus /></label>
      <label>Text<textarea name="body" rows={8} maxLength={100000} defaultValue={note?.body} /></label>
      {requestError && <p className="error-text" role="alert">{requestError}</p>}
      {confirm && previous ? <div className="button-group">
        <button type="button" className="action" onClick={() => setConfirm(false)}>Keep entry</button>
        <button type="button" className="action danger" disabled={pending} onClick={() => submit({ action: 'delete-note', projectId, previous })}>Confirm deletion</button>
      </div> : <div className="button-group">
        <button className="action primary" disabled={pending}>Save entry</button>
        {note && <button type="button" className="action" onClick={() => setConfirm(true)}>Delete entry</button>}
      </div>}
    </form>
  </ProjectDialog>
}

export function LinkEditor({ pending, requestError, save, close }: {
  pending: boolean; requestError?: string; save: (label: string, url: string) => void; close: () => void
}) {
  const [error, setError] = useState('')
  return <ProjectDialog title="Add project link" close={close}>
    <form className="project-form" onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const url = webLink(String(form.get('url')))
      const label = String(form.get('label')).trim()
      if (!url || !label) { setError('Enter a label and an HTTP or HTTPS link.'); return }
      save(label, url)
    }}>
      <label>Label<input name="label" maxLength={240} required autoFocus /></label>
      <label>URL<input name="url" type="url" maxLength={4096} required /></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      {requestError && <p className="error-text" role="alert">{requestError}</p>}
      <button className="action primary" disabled={pending}>Save link</button>
    </form>
  </ProjectDialog>
}
