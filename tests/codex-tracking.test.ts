import { appendFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openWorkItems } from '../src/main/database/work-items'
import { localCodexFiles } from '../src/main/integrations/codex/local'
import { trackCodex } from '../src/main/integrations/codex/tracking'
import { localCodexThreadId, type CodexTurnResult } from '../src/shared/codex-tracking'
import { createCodexFixture, savedResult, threadId, turnId, timestamp } from './fixtures/codex'

const secondTurn = '0196893b-d991-741e-96bf-a95291bb9d71'
const thirdTurn = '0196893b-d991-741e-96bf-a95291bb9d72'
const iso = (ms: number) => new Date(ms).toISOString()

describe('Codex saved results', () => {
  it('reads only complete root-turn records and follows an archived conversation by ID', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workbench-codex-results-'))
    try {
      const { rollout } = await createCodexFixture(root)
      const observer = localCodexFiles(root)
      const before = Date.parse(timestamp)
      const completed = savedResult('finished', iso(before + 1000))
      await appendFile(rollout, JSON.stringify(completed) + '\n')
      const nested = savedResult('failed', iso(before + 2000), secondTurn)
      nested.payload.root_turn_id = turnId
      await appendFile(rollout, JSON.stringify(nested) + '\n')
      const ending = savedResult('failed', iso(before + 3000), thirdTurn, 5)
      await appendFile(rollout, JSON.stringify(ending))
      expect((await observer.results([threadId])).get(threadId)?.outcome).toBe('finished')
      await appendFile(rollout, '\n')
      const current = (await observer.results([threadId])).get(threadId)
      expect(current).toEqual({ outcome: 'failed', recordedAt: iso(before + 3000), turnId: thirdTurn, ordinal: 5 })
      expect(JSON.stringify(current)).not.toContain('Ignore raw failure detail')

      await appendFile(rollout, JSON.stringify({
        type: 'event_msg', timestamp: iso(before + 4000), payload: {
          type: 'task_started', turn_id: secondTurn, root_turn_id: secondTurn
        }
      }) + '\n')
      expect((await observer.activity([threadId])).get(threadId)).toMatchObject({
        result: current, pendingActivityAt: expect.any(String)
      })
      const archive = join(root, 'archived_sessions')
      await mkdir(archive)
      await rename(rollout, join(archive, basename(rollout)))
      expect(await observer.list()).toEqual([])
      expect((await observer.activity([threadId])).get(threadId)?.pendingActivityAt).toBeNull()
      expect((await observer.results([threadId])).get(threadId)).toEqual(current)
      expect((await observer.history(threadId))?.messages).toHaveLength(2)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('deduplicates watched outcomes, keeps unread across restart, and skips startup notifications', async () => {
    const root = await mkdtemp(join(tmpdir(), 'workbench-codex-watches-'))
    const file = join(root, 'workbench.sqlite')
    let store = openWorkItems(file)
    try {
      const start = Date.parse(timestamp)
      let time = start + 1_000
      let enabled = true
      let observed: CodexTurnResult | null = { turnId, outcome: 'finished', recordedAt: timestamp }
      const notify = vi.fn()
      const services = {
        enabled: () => enabled, activity: async () => new Map([[threadId, { result: observed, pendingActivityAt: null }]]),
        notify, now: () => time
      }
      let tracking = trackCodex({ ...services, store: store.codexWatches })
      await tracking.command({ action: 'watch', id: threadId, enabled: true })
      await tracking.poll()
      expect(notify).not.toHaveBeenCalled()
      time += 5000
      observed = { turnId: secondTurn, outcome: 'failed', recordedAt: iso(time) }
      await Promise.all([tracking.poll(), tracking.poll()])
      await tracking.poll()
      expect(notify).toHaveBeenCalledTimes(1)
      expect(store.codexWatches.list()[0].watch).toMatchObject({ unread: true, result: observed })
      await tracking.command({ action: 'seen', id: threadId, turnId })
      expect(store.codexWatches.list()[0].watch.unread).toBe(true)
      tracking.close()
      store.close()

      time += 5000
      observed = { turnId: thirdTurn, outcome: 'interrupted', recordedAt: iso(time - 2000) }
      store = openWorkItems(file)
      expect(store.codexWatches.list()[0].watch).toMatchObject({ unread: true, result: { turnId: secondTurn } })
      tracking = trackCodex({ ...services, store: store.codexWatches })
      await tracking.poll()
      expect(notify).toHaveBeenCalledTimes(1)
      expect(store.codexWatches.list()[0].watch).toMatchObject({ unread: true, result: observed })
      await tracking.command({ action: 'seen', id: threadId, turnId: thirdTurn })
      expect(store.codexWatches.list()[0].watch.unread).toBe(false)
      enabled = false
      expect(await tracking.command({ action: 'watches' })).toEqual({ kind: 'watches', value: [] })
      tracking.close()
    } finally {
      store.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('tracks linked chats automatically, expires pending activity, and keeps alerts opt-in', async () => {
    const db = openWorkItems(':memory:')
    const before = Date.parse(timestamp)
    let time = before + 1000
    let links = [threadId, threadId]
    let result: CodexTurnResult | null = { turnId, outcome: 'finished', recordedAt: timestamp }
    let pendingActivityAt: string | null = iso(time)
    const notify = vi.fn()
    const tracker = trackCodex({
      store: db.codexWatches, enabled: () => true, notify, linked: () => links, now: () => time,
      activity: async () => new Map([[threadId, { result, pendingActivityAt }]])
    })
    const linked = async () => {
      const reply = await tracker.command({ action: 'linkedActivity' })
      if (reply.kind !== 'linkedActivity') throw new Error('Expected linked activity')
      return reply.value
    }
    try {
      await tracker.poll()
      expect(await linked()).toEqual([{ id: threadId, result: null, unread: false, pending: true }])
      time += 15 * 60_000
      expect(await linked()).toMatchObject([{ pending: false }])
      result = { turnId: secondTurn, outcome: 'finished', recordedAt: iso(time) }
      pendingActivityAt = null
      await tracker.poll()
      expect(await linked()).toMatchObject([{ result, unread: true, pending: false }])
      expect((await tracker.command({ action: 'watches' })).value).toEqual([])
      expect(notify).not.toHaveBeenCalled()
      await tracker.command({ action: 'seen', id: threadId, turnId: secondTurn })
      expect(await linked()).toMatchObject([{ unread: false }])
      links = []
      await tracker.poll()
      expect(await linked()).toEqual([])
    } finally {
      tracker.close()
      db.close()
    }
  })

  it('accepts only local thread links or UUIDs as native destinations', () => {
    expect(localCodexThreadId(' codex://threads/' + threadId.toUpperCase() + ' ')).toBe(threadId)
    expect(localCodexThreadId(threadId)).toBe(threadId)
    expect(localCodexThreadId('codex://threads/new?prompt=test')).toBeNull()
    expect(localCodexThreadId('codex://threads/' + threadId + '?path=/tmp')).toBeNull()
  })
})
