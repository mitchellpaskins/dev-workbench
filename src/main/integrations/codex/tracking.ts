import type { CodexWatchStore } from '../../database/codex-watches'
import type { CodexTrackingReply, CodexTrackingRequest, CodexTurnResult } from '../../../shared/codex-tracking'

export type RecordedUpdate = { id: string; result: CodexTurnResult }

export function trackCodex({
  store, enabled, results, notify, now = Date.now
}: {
  store: CodexWatchStore
  enabled: () => boolean
  results: (ids: string[]) => Promise<Map<string, CodexTurnResult | null>>
  notify: (updates: RecordedUpdate[]) => void
  now?: () => number
}) {
  const startedAt = now()
  let busy = false
  let closed = false

  const active = () => !closed && enabled()
  function listing(): CodexTrackingReply {
    return { kind: 'watches', value: active() ? store.list().map(({ watch }) => watch) : [] }
  }

  return {
    async poll() {
      if (busy || !active()) return
      const watches = store.list()
      if (!watches.length) return
      busy = true
      try {
        const observed = await results(watches.map(({ watch }) => watch.id))
        if (!active()) return
        const updates: RecordedUpdate[] = []
        for (const { generation, watch } of watches) {
          const result = observed.get(watch.id)
          if (!result) continue
          if (store.observe(watch.id, generation, result) && Date.parse(result.recordedAt) >= startedAt) {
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
      if (!active()) return { kind: 'error', value: 'Enable local Codex discovery to watch saved results.' }
      const id = request.id.toLowerCase()
      switch (request.action) {
        case 'result': {
          const observed = await results([id])
          return { kind: 'result', value: active() ? observed.get(id) ?? null : null }
        }
        case 'watch':
          if (request.enabled) {
            const available = (await results([id])).has(id)
            if (!active() || !available) return { kind: 'error', value: 'This conversation is unavailable in the local catalogue.' }
            store.watch(id, new Date(now()).toISOString())
          } else {
            store.remove(id)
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
