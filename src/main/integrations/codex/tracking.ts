import type { CodexWatchStore } from '../../database/codex-watches'
import {
  localCodexThreadId, type CodexTrackingReply, type CodexTrackingRequest, type CodexTurnResult, type SavedCodexActivity
} from '../../../shared/codex-tracking'

export type RecordedUpdate = { id: string; result: CodexTurnResult }

const linkedInterval = 15_000
const pendingWindow = 15 * 60_000

export function trackCodex({
  store, enabled, activity, linked = () => [], notify, now = Date.now
}: {
  store: CodexWatchStore
  enabled: () => boolean
  activity: (ids: string[]) => Promise<Map<string, SavedCodexActivity>>
  linked?: () => string[]
  notify: (updates: RecordedUpdate[]) => void
  now?: () => number
}) {
  const startedAt = now()
  const pending = new Map<string, string>()
  let linkedKey: string | undefined
  let linkedIds = new Set<string>()
  let nextLinkedPoll = 0
  let busy = false
  let closed = false

  const active = () => !closed && enabled()
  function listing(): CodexTrackingReply {
    return { kind: 'watches', value: active() ? store.list().filter(({ manual }) => manual).map(({ watch }) => watch) : [] }
  }

  function syncLinked() {
    const ids = [...new Set(linked().map(localCodexThreadId).filter((id): id is string => Boolean(id)))].sort()
    const key = JSON.stringify(ids)
    if (key === linkedKey) return
    store.syncLinked(ids, new Date(now()).toISOString())
    linkedIds = new Set(ids)
    for (const id of pending.keys()) if (!linkedIds.has(id)) pending.delete(id)
    linkedKey = key
    nextLinkedPoll = 0
  }

  return {
    async poll() {
      if (busy || !active()) return
      syncLinked()
      const scanLinked = now() >= nextLinkedPoll
      const watches = store.list().filter(({ manual }) => manual || scanLinked)
      if (!watches.length) return
      busy = true
      try {
        const observed = await activity(watches.map(({ watch }) => watch.id))
        if (!active()) return
        if (scanLinked) nextLinkedPoll = now() + linkedInterval
        const updates: RecordedUpdate[] = []
        for (const { generation, manual, watch } of watches) {
          const saved = observed.get(watch.id)
          if (linkedIds.has(watch.id)) {
            if (saved?.pendingActivityAt) pending.set(watch.id, saved.pendingActivityAt)
            else pending.delete(watch.id)
          }
          const result = saved?.result
          if (result && store.observe(watch.id, generation, result) && manual && Date.parse(result.recordedAt) >= startedAt) {
            updates.push({ id: watch.id, result })
          }
        }
        if (updates.length) notify(updates)
      } finally {
        busy = false
      }
    },

    async command(request: CodexTrackingRequest): Promise<CodexTrackingReply> {
      if (request.action === 'watches') return listing()
      if (request.action === 'linkedActivity') {
        if (!active()) return { kind: 'linkedActivity', value: [] }
        return { kind: 'linkedActivity', value: store.list().filter(({ watch }) => linkedIds.has(watch.id)).map(({ watch }) => ({
          id: watch.id, result: watch.result, unread: watch.unread,
          pending: now() - Date.parse(pending.get(watch.id) ?? '') < pendingWindow
        })) }
      }
      if (!active()) return { kind: 'error', value: 'Enable local Codex discovery to watch saved results.' }
      const id = request.id.toLowerCase()
      switch (request.action) {
        case 'result': {
          const observed = await activity([id])
          return { kind: 'result', value: active() ? observed.get(id)?.result ?? null : null }
        }
        case 'watch':
          syncLinked()
          if (request.enabled) {
            const available = (await activity([id])).has(id)
            if (!active() || !available) return { kind: 'error', value: 'This conversation is unavailable in the local catalogue.' }
            store.watch(id, new Date(now()).toISOString())
          } else {
            store.remove(id, linkedIds.has(id))
          }
          return listing()
        case 'seen':
          store.markSeen(id, request.turnId)
          return listing()
      }
    },
    close() { closed = true }
  }
}
