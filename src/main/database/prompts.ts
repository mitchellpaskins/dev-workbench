import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { promptDraft, promptTemplate, type PromptDraft, type PromptTemplate } from '../../shared/domain'
import { findVariables } from '../../shared/prompt-context'

type TemplateVersion = Pick<PromptTemplate, 'id' | 'updatedAt'>

function materialize(input: PromptDraft, id: string, createdAt: string, updatedAt: string) {
  const draft = promptDraft.parse(input)
  return { ...draft, id, createdAt, updatedAt, variables: findVariables(draft.body) }
}

function decode(row: Record<string, unknown>) {
  return promptTemplate.parse({ ...JSON.parse(String(row.document)), order: row.position })
}

export function openPrompts(db: DatabaseSync) {
  const list = db.prepare('SELECT position, document FROM prompt_templates ORDER BY position, id')
  const find = db.prepare('SELECT position, document FROM prompt_templates WHERE id = ? AND updated_at = ?')
  const insert = db.prepare(`
    INSERT INTO prompt_templates (id, updated_at, position, document)
    SELECT ?, ?, COALESCE(MAX(position) + 1, 0), ? FROM prompt_templates
    RETURNING position, document
  `)
  const update = db.prepare(`
    UPDATE prompt_templates SET updated_at = ?, document = ? WHERE id = ? AND updated_at = ?
    RETURNING position, document
  `)
  const remove = db.prepare('DELETE FROM prompt_templates WHERE id = ? AND updated_at = ?')
  const ordered = db.prepare('SELECT id, position FROM prompt_templates ORDER BY position, id')
  const setPosition = db.prepare('UPDATE prompt_templates SET position = ? WHERE id = ?')

  return {
    list: () => list.all().map(decode),
    save(draft: PromptDraft, previous?: TemplateVersion): PromptTemplate | null {
      if (!previous) {
        const now = new Date().toISOString()
        const record = materialize(draft, randomUUID(), now, now)
        return decode(insert.get(record.id, now, JSON.stringify(record))!)
      }
      const current = find.get(previous.id, previous.updatedAt)
      if (!current) return null
      const { id, createdAt } = decode(current)
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString()
      const record = materialize(draft, id, createdAt, updatedAt)
      const value = update.get(updatedAt, JSON.stringify(record), id, previous.updatedAt)
      return value ? decode(value) : null
    },
    remove: (previous: TemplateVersion) => remove.run(previous.id, previous.updatedAt).changes === 1,
    move(id: string, direction: 'up' | 'down'): boolean {
      db.exec('BEGIN IMMEDIATE')
      try {
        const rows = ordered.all()
        const index = rows.findIndex((row) => row.id === id)
        const neighbor = rows[index + (direction === 'up' ? -1 : 1)]
        if (index >= 0 && neighbor) {
          setPosition.run(neighbor.position, id)
          setPosition.run(rows[index].position, neighbor.id)
        }
        db.exec('COMMIT')
        return index >= 0 && Boolean(neighbor)
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  }
}
