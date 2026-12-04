import { execFile } from 'node:child_process'
import { delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { githubRef, githubRefKey, type GitHubRow } from '../../../shared/github'

export class GitHubError extends Error {}

export async function githubToken() {
  const name = process.platform === 'win32' ? 'gh.exe' : 'gh'
  const configured = process.env.WORKBENCH_GH_BIN
  const candidates = configured ? [configured] : [
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map((directory) => join(directory, name)),
    ...(process.platform === 'darwin' ? ['/opt/homebrew/bin/gh', '/usr/local/bin/gh'] : [])
  ]
  for (const binary of new Set(candidates.filter(isAbsolute))) {
    const result = await new Promise<{ token?: string; missing?: boolean }>((resolve) => {
      execFile(binary, ['auth', 'token', '--hostname', 'github.com'], {
        encoding: 'utf8', timeout: 5000, maxBuffer: 16_384, windowsHide: true,
        env: { ...process.env, GH_PROMPT_DISABLED: '1' }
      }, (error, stdout) => resolve(error ? { missing: error.code === 'ENOENT' } : { token: stdout.trim() }))
    })
    if (result.token && /^[A-Za-z0-9_]+$/.test(result.token)) return result.token
    if (!result.missing) throw new GitHubError('Sign in with GitHub CLI for github.com, then refresh.')
  }
  throw new GitHubError('Install GitHub CLI and sign in for github.com, then refresh.')
}

const graphQuery = `
query WorkbenchPullRequests($mine: String!, $review: String!, $merged: String!) {
  mine: search(query: $mine, type: ISSUE, first: 20) { issueCount nodes { ...WorkbenchPull } }
  review: search(query: $review, type: ISSUE, first: 20) { issueCount nodes { ...WorkbenchPull } }
  merged: search(query: $merged, type: ISSUE, first: 20) { issueCount nodes { ...WorkbenchPull } }
}
fragment WorkbenchPull on PullRequest {
  number title updatedAt isDraft state reviewDecision
  repository { nameWithOwner }
  reviewRequests(first: 25) { nodes { id requestedReviewer { ... on User { login } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`
const ghDate = z.iso.datetime({ offset: true })
const ghAccount = z.object({ id: z.number().int().positive(), login: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/) })
const pull = z.object({
  number: z.number().int().positive(), title: z.string(), updatedAt: ghDate, isDraft: z.boolean(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']), reviewDecision: z.string().nullish(),
  repository: z.object({ nameWithOwner: z.string() }),
  reviewRequests: z.object({ nodes: z.array(z.object({
    id: z.string().max(500), requestedReviewer: z.object({ login: z.string().optional() }).nullish()
  }).nullable()).nullable() }).nullish(),
  commits: z.object({ nodes: z.array(z.object({
    commit: z.object({ statusCheckRollup: z.object({ state: z.string() }).nullish() })
  }).nullable()).nullable() }).nullish()
})
const search = z.object({ issueCount: z.number().int().nonnegative(), nodes: z.array(pull.nullable()) })
const data = z.object({ mine: search.nullish(), review: search.nullish(), merged: search.nullish() })
const reply = z.object({ data: data.nullish(), errors: z.array(z.unknown()).optional() })

async function githubApi(request: typeof fetch, token: string, endpoint: 'user' | 'graphql', body?: string) {
  const response = await request('https://api.github.com/' + endpoint, {
    method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Workbench' }
  })
  if (response.status === 401) throw new GitHubError('GitHub CLI authentication expired. Sign in again, then refresh.')
  if (response.status === 403 || response.status === 429) throw new GitHubError('GitHub limited access. Check account permissions or try again later.')
  if (!response.ok) throw new GitHubError('GitHub activity could not be refreshed. Try again shortly.')
  return response.json()
}

export async function githubAccount(request: typeof fetch, token: string) {
  const account = ghAccount.parse(await githubApi(request, token, 'user'))
  return { id: String(account.id), login: account.login }
}

export async function githubActivity(request: typeof fetch, token: string, login: string, repos: string[], now: Date) {
  const scope = repos.map((repo) => 'repo:' + repo).join(' ')
  const cutoff = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)
  const body = JSON.stringify({ query: graphQuery, variables: {
    mine: ['is:pr is:open', 'author:' + login, scope, 'sort:updated-desc'].join(' '),
    review: ['is:pr is:open', 'review-requested:' + login, scope, 'sort:updated-desc'].join(' '),
    merged: ['is:pr is:merged', 'author:' + login, 'merged:>=' + cutoff, scope, 'sort:updated-desc'].join(' ')
  } })
  const parsed = reply.parse(await githubApi(request, token, 'graphql', body))
  if (!parsed.data || !Object.values(parsed.data).some(Boolean)) {
    throw new GitHubError('GitHub returned no activity data. Check repository access and refresh.')
  }
  const selected = new Set(repos.map((repo) => repo.toLowerCase()))
  const rows = new Map<string, GitHubRow>()
  let partial = Boolean(parsed.errors?.length)
  for (const group of ['mine', 'review', 'merged'] as const) {
    const results = parsed.data[group]
    if (!results || results.issueCount > results.nodes.length || results.nodes.some((node) => node === null)) partial = true
    for (const node of results?.nodes ?? []) {
      if (!node) continue
      const ref = githubRef.safeParse({ repo: node.repository.nameWithOwner, number: node.number })
      if (!ref.success || (selected.size && !selected.has(ref.data.repo.toLowerCase()))) continue
      if (group === 'merged' ? node.state !== 'MERGED' : node.state !== 'OPEN') continue
      const key = githubRefKey(ref.data)
      const row: GitHubRow = rows.get(key) ?? {
        ref: ref.data, title: node.title.trim().slice(0, 500) || '(No title)',
        updatedAt: new Date(node.updatedAt).toISOString(), categories: [], reviewId: null, draft: node.isDraft
      }
      row.categories.push(group === 'mine' ? 'open' : group)
      if (group === 'review') row.reviewId = node.reviewRequests?.nodes?.find(
        (review) => review?.requestedReviewer?.login?.toLowerCase() === login.toLowerCase())?.id ?? null
      if (group === 'mine') {
        if (node.reviewDecision === 'APPROVED') row.categories.push('approved')
        if (node.reviewDecision === 'CHANGES_REQUESTED') row.categories.push('changes')
        const check = node.commits?.nodes?.at(-1)?.commit.statusCheckRollup?.state
        if (check === 'FAILURE' || check === 'ERROR') row.categories.push('failed')
      }
      row.categories = [...new Set(row.categories)]
      rows.set(key, row)
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) ||
    githubRefKey(a.ref).localeCompare(githubRefKey(b.ref))), partial }
}
