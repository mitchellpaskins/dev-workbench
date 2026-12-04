import { expect, it } from 'vitest'
import { githubPullRequest, githubSnapshot } from '../src/shared/github'
import { githubService } from '../src/main/integrations/github/service'
import { attentionEntries } from '../src/renderer/features/mission/attention'

const now = new Date('2026-12-04T10:00:00Z')
const owned = {
  number: 11, title: 'Improve sync', updatedAt: now.toISOString(), isDraft: false, state: 'OPEN',
  repository: { nameWithOwner: 'Example/Workbench', isArchived: false }, reviewDecision: 'CHANGES_REQUESTED',
  reviewRequests: { nodes: [{ id: 'review-1', requestedReviewer: { login: 'developer' } }] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: 'FAILURE' } } }] }
}
const page = (nodes: unknown[]) => ({ issueCount: nodes.length, nodes })

it('enables GitHub explicitly, scopes search, merges categories and derives one actionable review', async () => {
  let settings = { enabled: false, repos: ['example/workbench'] }
  let calls = 0
  let fail = false
  let viewerId = 12
  const service = githubService({
    now: () => now,
    getToken: async () => 'fixture_token',
    openExternal: async () => {},
    store: { read: async () => settings, save: async (value) => { settings = value } },
    request: async (input, init) => {
      calls++
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture_token')
      expect(init?.redirect).toBe('error')
      if (String(input) === 'https://api.github.com/user') return Response.json({ id: viewerId, login: 'developer' })
      expect(String(input)).toBe('https://api.github.com/graphql')
      const { query, variables } = JSON.parse(String(init?.body))
      expect(query).toContain('statusCheckRollup')
      expect(variables.mine).toContain('author:developer repo:example/workbench')
      expect(variables.review).toContain('review-requested:developer')
      expect(variables.mine).toContain('is:open archived:false')
      expect(variables.review).toContain('is:open archived:false')
      expect(variables).not.toHaveProperty('merged')
      if (fail) return Response.json({}, { status: 503 })
      return Response.json({ data: {
        mine: page([owned, { ...owned, number: 22, reviewDecision: 'APPROVED' }, {
          ...owned, number: 33, repository: { nameWithOwner: 'Other/Hidden', isArchived: false }
        }, { ...owned, number: 44, state: 'CLOSED' }, { ...owned, number: 55, state: 'MERGED' }]),
        review: page([
          { ...owned, repository: { nameWithOwner: 'example/workbench', isArchived: false } },
          { ...owned, number: 66, repository: { ...owned.repository, isArchived: true } }
        ])
      } })
    }
  })
  expect((await service({ action: 'read' })).settings.enabled).toBe(false)
  expect(calls).toBe(0)
  const [enabled] = await Promise.all([
    service({ action: 'configure', settings: { ...settings, enabled: true } }),
    service({ action: 'refresh' })
  ])
  expect(calls).toBe(2)
  expect(githubSnapshot.parse(enabled)).toMatchObject({ account: { login: 'developer' }, rows: [
    { ref: { number: 11 }, categories: ['open', 'changes', 'failed', 'review'], reviewId: 'review-1' },
    { ref: { number: 22 }, categories: ['open', 'approved', 'failed'] }
  ] })
  const attention = attentionEntries({ live: [], saved: [], deadlines: [], archived: () => false,
    titleFor: () => '', github: enabled })
  expect(attention).toMatchObject([{ target: { kind: 'github', ref: { number: 11 } }, reason: 'GitHub review requested' }])
  expect(attention[0].key).toContain('review-1')
  fail = true
  expect(await service({ action: 'refresh' })).toMatchObject({ rows: enabled.rows, error: expect.any(String) })
  viewerId = 99
  expect(await service({ action: 'refresh' })).toMatchObject({ account: { id: '99' }, rows: [], syncedAt: null })
  expect(await service({ action: 'configure', settings: { ...settings, enabled: false } })).toMatchObject({ account: null, rows: [] })
})

it('constructs an external URL for a validated pull request and ignores lookalike links', async () => {
  const opened: string[] = []
  const ref = githubPullRequest('https://github.com/exam/ple/pull/5?from=workbench')
  expect(ref).toEqual({ repo: 'exam/ple', number: 5 })
  expect(githubPullRequest('https://github.com.example.test/exam/ple/pull/5')).toBeNull()
  expect(githubPullRequest('https://user@github.com/exam/ple/pull/5')).toBeNull()
  if (!ref) throw new Error('Expected GitHub pull request')
  const service = githubService({
    openExternal: async (url) => { opened.push(url) },
    store: { read: async () => ({ enabled: false, repos: [] }), save: async () => {} }
  })
  await service({ action: 'open', ref })
  expect(opened).toEqual(['https://github.com/exam/ple/pull/5'])
})
