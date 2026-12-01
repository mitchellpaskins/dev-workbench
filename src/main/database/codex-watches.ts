import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { codexWatch, compareResults, type CodexTurnResult } from '../../shared/codex-tracking'

export function openCodexWatches(db: DatabaseSync) {
  const select = db.prepare('SELECT * FROM codex_watches ORDER BY watched_at DESC, id')
  const get = db.prepare('SELECT * FROM codex_watches WHERE id = ?')
  const add = db.prepare('INSERT OR IGNORE INTO codex_watches (id, generation, watched_at) VALUES (?, ?, ?)')
  const remove = db.prepare('DELETE FROM codex_watches WHERE id = ?')
  const observe = db.prepare(`
    UPDATE codex_watches SET result = ?, unread = 1
    WHERE id = ? AND generation = ? AND result IS ?
  `)
  const acknowledge = db.prepare(`
    UPDATE codex_watches SET unread = 0
    WHERE id = ? AND json_extract(result, '$.turnId') = ?
  `)

  return {
    list: () => select.all().map((row) => ({
      generation: String(row.generation),
      watch: codexWatch.parse({
        id: row.id, watchedAt: row.watched_at,
        result: row.result === null ? null : JSON.parse(String(row.result)), unread: row.unread === 1
      })
    })),
    watch(id: string, at: string) {
      add.run(id, randomUUID(), at)
    },
    remove: (id: string) => { remove.run(id) },
    observe(id: string, generation: string, result: CodexTurnResult) {
      const row = get.get(id)
      if (!row || row.generation !== generation || Date.parse(result.recordedAt) <= Date.parse(String(row.watched_at))) return false
      const previous = row.result === null ? null : JSON.parse(String(row.result)) as CodexTurnResult
      if (previous && (previous.turnId === result.turnId || compareResults(result, previous) <= 0)) return false
      return observe.run(JSON.stringify(result), id, generation, row.result ?? null).changes === 1
    },
    markSeen: (id: string, turnId: string) => { acknowledge.run(id, turnId) }
  }
}

export type CodexWatchStore = ReturnType<typeof openCodexWatches>
