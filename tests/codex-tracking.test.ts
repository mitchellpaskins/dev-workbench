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

      const archive = join(root, 'archived_sessions')
      await mkdir(archive)
      await rename(rollout, join(archive, basename(rollout)))
      expect(await observer.list()).toEqual([])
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
        enabled: () => enabled, results: async () => new Map([[threadId, observed]]),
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

  it('accepts only local thread links or UUIDs as native destinations', () => {
    expect(localCodexThreadId(' codex://threads/' + threadId.toUpperCase() + ' ')).toBe(threadId)
    expect(localCodexThreadId(threadId)).toBe(threadId)
    expect(localCodexThreadId('codex://threads/new?prompt=test')).toBeNull()
    expect(localCodexThreadId('codex://threads/' + threadId + '?path=/tmp')).toBeNull()
  })
})
