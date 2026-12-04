import { z } from 'zod'

const owner = '[A-Za-z0-9][A-Za-z0-9-]{0,38}'
const repository = '[A-Za-z0-9_.-]{1,100}'
export const githubRepo = z.string().regex(new RegExp('^' + owner + '/' + repository + '$'))
  .refine((value) => !['.', '..'].includes(value.split('/')[1]))
export const githubRef = z.strictObject({ repo: githubRepo, number: z.number().int().positive().max(2_147_483_647) })
export type GitHubRef = z.infer<typeof githubRef>
export const githubCategories = ['review', 'open', 'changes', 'failed', 'approved', 'merged'] as const
export const githubLabels: Record<typeof githubCategories[number], string> = {
  review: 'Review requested', open: 'My open pull requests', changes: 'Changes requested',
  failed: 'Failed checks', approved: 'Approved', merged: 'Recently merged'
}
const githubCategory = z.enum(githubCategories)
export const githubRepos = z.array(githubRepo).max(10)
  .refine((repos) => new Set(repos.map((repo) => repo.toLowerCase())).size === repos.length)
export const githubSettings = z.strictObject({ enabled: z.boolean(), repos: githubRepos })
export type GitHubSettings = z.infer<typeof githubSettings>
const githubRow = z.strictObject({
  ref: githubRef, title: z.string().min(1).max(500), updatedAt: z.iso.datetime(),
  categories: z.array(githubCategory), reviewId: z.string().max(500).nullable(), draft: z.boolean()
})
export const githubSnapshot = z.strictObject({
  settings: githubSettings, account: z.strictObject({ id: z.string().min(1), login: z.string().min(1) }).nullable(),
  rows: z.array(githubRow), syncedAt: z.iso.datetime().nullable(), error: z.string().nullable(), partial: z.boolean()
})
const githubRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('refresh') }),
  z.strictObject({ action: z.literal('configure'), settings: githubSettings }),
  z.strictObject({ action: z.literal('open'), ref: githubRef })
])
export const githubArgs = z.tuple([githubRequest])
export const githubChannel = 'workbench:github'
export type GitHubRequest = z.infer<typeof githubRequest>
export type GitHubSnapshot = z.infer<typeof githubSnapshot>
export type GitHubRow = z.infer<typeof githubRow>

export function githubRefKey(ref: GitHubRef) {
  return ref.repo.toLowerCase() + '#' + ref.number
}

export function githubPullRequest(url: string) {
  const parsed = URL.parse(url)
  if (!parsed || parsed.origin !== 'https://github.com' || parsed.username || parsed.password) return null
  const match = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(parsed.pathname)
  if (!match) return null
  const ref = githubRef.safeParse({ repo: match[1] + '/' + match[2], number: Number(match[3]) })
  return ref.success ? ref.data : null
}

export function linkedGitHubRow(url: string, rows?: GitHubRow[]) {
  const ref = githubPullRequest(url)
  return ref && rows?.find((row) => githubRefKey(row.ref) === githubRefKey(ref))
}
