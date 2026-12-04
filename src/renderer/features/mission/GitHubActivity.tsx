import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  githubCategories, githubLabels, githubRefKey, githubRepos, type GitHubRequest, type GitHubRow, type GitHubSettings
} from '../../../shared/github'

const queryKey = ['github-activity'] as const
type Filter = 'all' | typeof githubCategories[number]

export function useGitHub(enabled: boolean) {
  const client = useQueryClient()
  const actions = useMutation({
    mutationFn: (request: GitHubRequest) => window.workbench.github(request),
    onSuccess: async (snapshot, input) => {
      if (input.action === 'open' && !snapshot.error) return
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, snapshot)
    }
  })
  const feed = useQuery({
    queryKey, queryFn: () => window.workbench.github({ action: 'read' }), enabled: enabled && !actions.isPending, retry: false,
    refetchInterval: (query) => query.state.data?.settings.enabled ? 120_000 : false
  })
  return { actions, feed }
}

function GitHubSettingsForm({ settings, busy, save }: {
  settings: GitHubSettings; busy: boolean; save: (settings: GitHubSettings) => void
}) {
  const [text, setText] = useState(settings.repos.join('\n'))
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = [...new Set(text.trim().split(/[\s,]+/).filter(Boolean).map((repo) => repo.toLowerCase()))]
    const parsed = githubRepos.safeParse(values)
    if (!parsed.success) {
      setError('Enter up to 10 repositories as owner/name.')
      return
    }
    setError('')
    save({ enabled: true, repos: parsed.data })
  }
  return <form className="service-form" onSubmit={submit}>
    <label>Repositories (owner/name)
      <textarea rows={2} value={text} onChange={(event) => setText(event.target.value)} disabled={busy} />
    </label>
    <small className="muted">Leave blank for all accessible repositories.</small>
    {error && <p className="error-text" role="status">{error}</p>}
    <button className="action" type="submit" disabled={busy}>{settings.enabled ? 'Save repositories' : 'Enable GitHub activity'}</button>
  </form>
}

export function GitHubBadges({ row }: { row: GitHubRow }) {
  return <small className="muted">{[row.draft ? 'Draft' : '', ...row.categories.map((category) => githubLabels[category])]
    .filter(Boolean).join(' · ')}</small>
}

export function GitHubActivitySettings({ source }: { source: ReturnType<typeof useGitHub> }) {
  const { feed, actions } = source
  const snapshot = feed.data
  const error = actions.error?.message || (feed.isError ? 'Could not load GitHub activity.' : snapshot?.error)
  return <section className="settings-section" aria-labelledby="github-settings-heading">
    <h2 id="github-settings-heading">GitHub activity</h2>
    {!snapshot && !error && <p className="muted" role="status">Loading GitHub settings…</p>}
    {error && <p className="error-text" role="status">{error}</p>}
    {snapshot && <>
      <p className="muted">{snapshot.account ? `Signed in as ${snapshot.account.login}.` : 'Uses the account signed in to GitHub CLI.'} Archived repositories are skipped automatically.</p>
      <GitHubSettingsForm key={JSON.stringify(snapshot.settings)} settings={snapshot.settings} busy={actions.isPending}
        save={(settings) => actions.mutate({ action: 'configure', settings })} />
      {snapshot.settings.enabled && <button type="button" className="action" disabled={actions.isPending} onClick={() =>
        actions.mutate({ action: 'configure', settings: { ...snapshot.settings, enabled: false } })}>Disable GitHub activity</button>}
    </>}
  </section>
}

export function GitHubActivity({ source }: { source: ReturnType<typeof useGitHub> }) {
  const [filter, setFilter] = useState<Filter>('all')
  const { feed, actions } = source
  const snapshot = feed.data
  const rows = snapshot?.rows.filter((row) => filter === 'all' || row.categories.includes(filter)) ?? []
  const error = actions.error?.message || (feed.isError ? 'Could not load GitHub activity.' : snapshot?.error)
  return <>
    {!snapshot && !error && <p className="muted" role="status">Loading GitHub activity…</p>}
    {error && <p className="error-text" role="status">{error}</p>}
    {snapshot && !snapshot.settings.enabled && <p className="muted">Enable GitHub activity in Settings.</p>}
    {snapshot?.settings.enabled && <>
      {snapshot.account && <p className="muted service-account">{snapshot.account.login}</p>}
      {snapshot.partial && <p className="muted" role="status">GitHub returned a limited set of results.</p>}
      {error && snapshot.syncedAt && <p className="muted">Showing the last successful GitHub refresh.</p>}
      <button type="button" className="action" disabled={actions.isPending} onClick={() => actions.mutate({ action: 'refresh' })}>Refresh GitHub</button>
      <label className="github-filter">GitHub activity filter
        <select value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
          <option value="all">All activity</option>
          {githubCategories.map((category) => <option value={category} key={category}>{githubLabels[category]}</option>)}
        </select>
      </label>
      {rows.length ? <ul className="mission-rows" aria-label="GitHub pull requests">{rows.map((row) => <li key={githubRefKey(row.ref)}>
        <button type="button" className="work-row" onClick={() => actions.mutate({ action: 'open', ref: row.ref })}>
          <strong>{row.title}</strong>
          <small>{row.ref.repo} #{row.ref.number}</small>
          <GitHubBadges row={row} />
        </button>
      </li>)}</ul> : !error && <p className="muted">No matching pull requests.</p>}
    </>}
  </>
}
