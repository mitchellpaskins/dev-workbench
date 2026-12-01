import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { codexWatch, compareResults, type CodexTurnResult } from '../../shared/codex-tracking'

export const linkedActivityMigration = `
  ALTER TABLE codex_watches ADD COLUMN manual INTEGER NOT NULL DEFAULT 1 CHECK (manual IN (0, 1));
`

export function openCodexWatches(db: DatabaseSync) {
  const select = db.prepare('SELECT * FROM codex_watches ORDER BY watched_at DESC, id')
  const get = db.prepare('SELECT * FROM codex_watches WHERE id = ?')
  const add = db.prepare(`
    INSERT INTO codex_watches (id, generation, watched_at, manual) VALUES (?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET manual = 1
  `)
  const addLinked = db.prepare(`
    INSERT OR IGNORE INTO codex_watches (id, generation, watched_at, manual)
    SELECT value, lower(hex(randomblob(16))), ?, 0 FROM json_each(?)
  `)
  const removeUnlinked = db.prepare(`
    DELETE FROM codex_watches WHERE manual = 0 AND id NOT IN (SELECT value FROM json_each(?))
  `)
  const mute = db.prepare('UPDATE codex_watches SET manual = 0 WHERE id = ?')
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
      manual: row.manual === 1,
      watch: codexWatch.parse({
        id: row.id, watchedAt: row.watched_at,
        result: row.result === null ? null : JSON.parse(String(row.result)), unread: row.unread === 1
      })
    })),
    watch(id: string, at: string) {
      add.run(id, randomUUID(), at)
    },
    syncLinked(ids: string[], at: string) {
      const references = JSON.stringify(ids)
      db.exec('BEGIN IMMEDIATE')
      try {
        addLinked.run(at, references)
        removeUnlinked.run(references)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    remove(id: string, linked: boolean) {
      if (linked) mute.run(id)
      else remove.run(id)
    },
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
