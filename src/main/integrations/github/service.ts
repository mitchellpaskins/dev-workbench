import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { githubSettings, type GitHubRequest, type GitHubSettings, type GitHubSnapshot } from '../../../shared/github'
import { githubAccount, githubActivity, GitHubError, githubToken } from './client'

const defaults: GitHubSettings = { enabled: false, repos: [] }
const empty = (settings: GitHubSettings = defaults): GitHubSnapshot =>
  ({ settings, account: null, rows: [], syncedAt: null, error: null, partial: false })

export function githubSettingsFile(path: string) {
  return {
    async read() {
      try {
        return githubSettings.parse(JSON.parse(await readFile(path, 'utf8')))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaults
        throw new GitHubError('Workbench could not read GitHub settings. Save your repository selection again.')
      }
    },
    async save(settings: GitHubSettings) {
      const temp = path + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temp, JSON.stringify(settings), { mode: 0o600, flag: 'wx' })
        await rename(temp, path)
      } finally {
        await rm(temp, { force: true })
      }
    }
  }
}

export function unavailableGitHub() {
  return { ...empty(), error: 'GitHub activity is unavailable in this workspace.' }
}

export function githubService({ store, openExternal, getToken = githubToken, request = fetch, now = () => new Date() }: {
  store: ReturnType<typeof githubSettingsFile>
  openExternal: (url: string) => Promise<void>
  getToken?: () => Promise<string>
  request?: typeof fetch
  now?: () => Date
}) {
  let snapshot = empty()
  let loaded = false
  let checkedAt = -Infinity
  let inFlight: Promise<GitHubSnapshot> | undefined

  async function refresh() {
    checkedAt = now().getTime()
    try {
      if (!loaded) {
        snapshot = empty(await store.read())
        loaded = true
      }
      if (!snapshot.settings.enabled) return
      let token: string
      try {
        token = await getToken()
      } catch (error) {
        snapshot = empty(snapshot.settings)
        throw error
      }
      const account = await githubAccount(request, token)
      if (account.id !== snapshot.account?.id) snapshot = empty(snapshot.settings)
      snapshot = { ...snapshot, account }
      const activity = await githubActivity(request, token, account.login, snapshot.settings.repos, now())
      snapshot = { ...snapshot, ...activity, syncedAt: now().toISOString(), error: null }
    } catch (error) {
      snapshot = { ...snapshot, error: error instanceof GitHubError ? error.message : 'Could not refresh GitHub activity. Try again shortly.' }
    }
  }

  async function configure(settings: GitHubSettings) {
    try {
      await store.save(settings)
      loaded = true
      snapshot = empty(settings)
      await refresh()
    } catch {
      snapshot = { ...snapshot, error: 'Workbench could not save GitHub settings.' }
    }
  }

  function run(operation: () => Promise<void>) {
    inFlight = operation().then(() => snapshot).finally(() => { inFlight = undefined })
    return inFlight
  }

  async function command(input: GitHubRequest): Promise<GitHubSnapshot> {
    if (input.action === 'open') {
      try {
        await openExternal('https://github.com/' + input.ref.repo + '/pull/' + input.ref.number)
        return snapshot
      } catch {
        return { ...snapshot, error: 'Workbench could not open this pull request.' }
      }
    }
    if (input.action === 'configure') {
      while (inFlight) await inFlight
      return run(() => configure(input.settings))
    }
    if (inFlight) return inFlight
    if (input.action === 'read' && loaded && (!snapshot.settings.enabled || now().getTime() - checkedAt < 110_000)) return snapshot
    return run(refresh)
  }

  return command
}
