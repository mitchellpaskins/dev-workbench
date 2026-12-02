import { useState, type FormEvent } from 'react'
import { ContextView } from '../../Workspace'
import { conversationRole, promptDraft, type PromptDraft, type PromptTemplate } from '../../../shared/domain'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { contextVariables, findVariables } from '../../../shared/prompt-context'
import { PromptComposer } from './Composer'
import { usePromptLibrary } from './queries'

function contents(template: PromptTemplate): PromptDraft {
  return {
    name: template.name, category: template.category, description: template.description,
    body: template.body, icon: template.icon, favorite: template.favorite, roles: template.roles,
    preview: template.preview, submission: template.submission
  }
}

function matches(template: PromptTemplate, term: string) {
  return [template.name, template.category, template.description].some((value) => value.toLowerCase().includes(term))
}

export function PromptLibrary({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  const { data: templates = [], isPending, isError, refetch } = usePromptLibrary()
  const [composing, setComposing] = useState<PromptTemplate>()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<{ template: PromptTemplate | null }>()
  const template = editing === undefined ? templates[0] : editing.template
  const shown = templates.filter((entry) => matches(entry, search.trim().toLowerCase()))
  const position = templates.findIndex((entry) => entry.id === template?.id)

  return (
    <ContextView sidebar={
      <section className="prompt-list" aria-label="Templates">
        <div className="list-tools">
          <input type="search" aria-label="Search templates" placeholder="Search templates" value={search} onChange={(event) => setSearch(event.target.value)} />
          <button type="button" className="action primary" onClick={() => setEditing({ template: null })}>New template</button>
        </div>
        {isPending && <p role="status">Loading templates…</p>}
        {isError && <p role="alert">Could not load templates. <button type="button" className="action" onClick={() => void refetch()}>Retry</button></p>}
        {shown.length === 0 && !isPending && !isError && <p className="muted">{search ? 'No matching templates.' : 'No saved templates.'}</p>}
        <ul>{shown.map((entry) => (
          <li key={entry.id}>
            <button type="button" className="work-row" aria-pressed={entry.id === template?.id}
              onClick={() => setEditing({ template: entry })}>
              <span>{entry.icon && <span aria-hidden="true">{entry.icon} </span>}{entry.name}</span>
              <small>{entry.category}{entry.favorite ? ' · Favourite' : ''}</small>
            </button>
          </li>
        ))}</ul>
      </section>
    }>
      {(!isPending || editing) && <TemplateEditor
        key={template ? template.id + template.updatedAt : 'new'}
        template={template ?? null} position={position} count={templates.length}
        refresh={() => refetch()}
        useTemplate={setComposing}
        choose={(next) => { setSearch(''); setEditing({ template: next }) }}
      />}
      {composing && <PromptComposer snapshot={snapshot} template={composing} close={() => setComposing(undefined)} />}
    </ContextView>
  )
}

function TemplateEditor({ template, position, count, refresh, choose, useTemplate }: {
  template: PromptTemplate | null
  position: number
  count: number
  refresh: () => Promise<unknown>
  choose: (template: PromptTemplate | null) => void
  useTemplate: (template: PromptTemplate) => void
}) {
  const [body, setBody] = useState(template?.body ?? '')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const variables = findVariables(body)
  const previous = template && { id: template.id, updatedAt: template.updatedAt }

  async function act(operation: () => Promise<string | undefined>) {
    if (busy) return
    setBusy(true)
    setFeedback(undefined)
    try {
      const message = await operation()
      if (message) setFeedback({ error: false, text: message })
    } catch (error) {
      setFeedback({
        error: true,
        text: error instanceof StaleTemplate ? 'This template changed elsewhere. Reopen it before saving again.' : 'Could not update the template library.'
      })
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const result = promptDraft.safeParse({
      name: form.get('name'), description: form.get('description'), category: form.get('category'),
      body, icon: String(form.get('icon') ?? '').trim() || undefined,
      favorite: form.has('favorite'), roles: form.getAll('roles'),
      preview: form.has('preview'), submission: form.get('submission')
    })
    if (!result.success) {
      setFeedback({ error: true, text: 'Check the name, category and prompt body.' })
      return
    }
    void act(async () => {
      const saved = await window.workbench.savePrompt({ previous: previous ?? undefined, draft: result.data })
      await refresh()
      if (!saved) throw new StaleTemplate()
      choose(saved)
      return undefined
    })
  }

  function duplicate() {
    if (!template) return
    void act(async () => {
      const saved = await window.workbench.savePrompt({
        draft: { ...contents(template), name: template.name.slice(0, 113) + ' (copy)', favorite: false }
      })
      await refresh()
      if (saved) choose(saved)
      return undefined
    })
  }

  function move(direction: 'up' | 'down') {
    if (!template) return
    void act(async () => {
      const moved = await window.workbench.movePrompt({ id: template.id, direction })
      await refresh()
      return moved ? 'Order saved.' : undefined
    })
  }

  function remove() {
    if (!previous) return
    void act(async () => {
      const removed = await window.workbench.removePrompt(previous)
      await refresh()
      if (!removed) throw new StaleTemplate()
      choose(null)
      return undefined
    })
  }

  return (
    <form className="template-editor" aria-label="Template editor" onSubmit={submit}>
      <header className="detail-title-row">
        <h2>{template ? 'Edit template' : 'New template'}</h2>
        {template && <div className="button-group">
          <button type="button" className="action" disabled={busy || position <= 0} onClick={() => move('up')}>Move up</button>
          <button type="button" className="action" disabled={busy || position < 0 || position >= count - 1} onClick={() => move('down')}>Move down</button>
          <button type="button" className="action" disabled={busy} onClick={duplicate}>Duplicate</button>
          <button type="button" className="action primary" disabled={busy} onClick={() => useTemplate(template)}>Use template</button>
        </div>}
      </header>
      <fieldset className="template-fields" disabled={busy || confirm}>
        <div className="field-grid">
          <label>Name<input name="name" required maxLength={120} defaultValue={template?.name} /></label>
          <label>Category<input name="category" required maxLength={80} defaultValue={template?.category} /></label>
        </div>
        <div className="field-grid">
          <label>Description<input name="description" maxLength={1000} defaultValue={template?.description} /></label>
          <label>Icon <span className="muted">Optional</span><input name="icon" maxLength={12} defaultValue={template?.icon} /></label>
        </div>
        <label>Prompt body<textarea name="body" rows={7} required maxLength={16000} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        {variables.length > 0 && <p className="detected-variables"><strong>Variables</strong> {variables.map((name) => <code key={name}>{name}</code>)}</p>}
        <details className="variable-help">
          <summary>Available context variables</summary>
          <ul>{contextVariables.map((name) => <li key={name}><code>{'{{' + name + '}}'}</code></li>)}</ul>
        </details>
        <fieldset className="role-options">
          <legend>Applicable conversation roles</legend>
          {conversationRole.options.map((role) => (
            <label className="check-field" key={role}><input type="checkbox" name="roles" value={role} defaultChecked={template?.roles.includes(role)} />{role}</label>
          ))}
        </fieldset>
        <div className="field-grid">
          <label>Submission preference
            <select name="submission" defaultValue={template?.submission ?? 'draft'}>
              <option value="draft">Editable draft</option>
              <option value="immediate">Immediate when supported</option>
            </select>
          </label>
          <div className="template-options">
            <label className="check-field"><input type="checkbox" name="favorite" defaultChecked={template?.favorite} />Show in favourites</label>
            <label className="check-field"><input type="checkbox" name="preview" defaultChecked={template?.preview ?? true} />Show preview by default</label>
          </div>
        </div>
      </fieldset>
      {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'error-text' : 'muted'}>{feedback.text}</p>}
      {confirm ? (
        <div className="button-group">
          <span>Delete this template?</span>
          <button type="button" className="action" disabled={busy} onClick={() => setConfirm(false)}>Keep template</button>
          <button type="button" className="action danger" disabled={busy} onClick={remove}>Confirm deletion</button>
        </div>
      ) : (
        <div className="editor-actions">
          {template && <button type="button" className="action quiet danger-text" disabled={busy} onClick={() => setConfirm(true)}>Delete template</button>}
          <button type="submit" className="action primary" disabled={busy}>Save template</button>
        </div>
      )}
    </form>
  )
}

class StaleTemplate extends Error {}
