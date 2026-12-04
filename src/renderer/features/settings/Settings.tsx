import { useState, type FormEvent, type ReactNode } from 'react'
import { CodexServerSettings, type useCodexServer } from './CodexServer'
import { defaultPreferences, preferences, type Preferences } from '../../../shared/domain'
import { WorkspaceBackup } from './WorkspaceBackup'
import { useProduct } from '../../product'

export function Settings({ current, codexServer, demo, pending, save, children }: {
  current: Preferences
  codexServer: ReturnType<typeof useCodexServer>
  demo: boolean
  pending: boolean
  save: (patch: Partial<Preferences>) => Promise<Preferences>
  children: ReactNode
}) {
  const [feedback, setFeedback] = useState('')
  const [theme, setTheme] = useState(current.theme)
  const [sort, setSort] = useState(current.sort)
  const product = useProduct()

  async function apply(patch: Partial<Preferences>, message: string) {
    setFeedback('')
    try {
      await save(patch)
      setFeedback(message)
    } catch {
      // The workspace displays the save error for both preference entry points.
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void apply({ theme, sort }, 'Settings saved.')
  }

  return (
    <section className="settings" aria-label="Workspace preferences">
      <form className="settings-section" onSubmit={submit}>
        <h2>Appearance and sorting</h2>
        <label>Theme
          <select value={theme} onChange={(event) => {
            setFeedback('')
            setTheme(preferences.shape.theme.parse(event.target.value))
          }}>
            <option value="system">Follow system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label>Work item order
          <select value={sort} onChange={(event) => {
            setFeedback('')
            setSort(preferences.shape.sort.parse(event.target.value))
          }}>
            <option value="recent">Most recently updated</option>
            <option value="title">Title A–Z</option>
          </select>
        </label>
        <button type="submit" className="action primary" disabled={pending || (theme === current.theme && sort === current.sort)}>Save settings</button>
      </form>
      <section className="settings-section" aria-labelledby="layout-heading">
        <h2 id="layout-heading">Panel widths</h2>
        <dl className="settings-widths">
          <div><dt>Contextual sidebar</dt><dd>{current.sidebarWidth} px</dd></div>
          <div><dt>Mission Control</dt><dd>{current.missionWidth} px</dd></div>
        </dl>
        <button type="button" className="action" disabled={pending || (
          current.sidebarWidth === defaultPreferences.sidebarWidth && current.missionWidth === defaultPreferences.missionWidth
        )} onClick={() => void apply({
          sidebarWidth: defaultPreferences.sidebarWidth,
          missionWidth: defaultPreferences.missionWidth
        }, 'Panel widths reset.')}>Reset panel widths</button>
      </section>
      {children}
      {!demo && product.workspaceBackup && <WorkspaceBackup />}
      {!demo && <CodexServerSettings {...codexServer} />}
      {!demo && <section className="settings-section" aria-labelledby="codex-settings-heading">
        <h2 id="codex-settings-heading">Codex local discovery</h2>
        <p className="muted">{product.sharedCodex
          ? 'Read recent Codex session files on this computer, including compatible files left by previous sign-ins.'
          : 'Read recent Codex session files from The Study’s private profile.'} {product.name} leaves the files untouched.</p>
        <button type="button" className="action" disabled={pending} onClick={() => void apply(
          { codexReadLocal: !current.codexReadLocal },
          current.codexReadLocal ? 'Local Codex discovery disabled.' : 'Local Codex discovery enabled.'
        )}>{current.codexReadLocal ? 'Disable local discovery' : 'Enable local discovery'}</button>
      </section>}
      <p className="muted" role="status" aria-label="Preference changes">{feedback}</p>
    </section>
  )
}
