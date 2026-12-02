import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { checklistItems, type ChecklistRequest } from '../../shared/checklist.ts'

export const checklistMigration = `
  CREATE TABLE checklist_items (
    position INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    owner_kind TEXT NOT NULL CHECK (owner_kind IN ('asana', 'work-item')),
    owner_scope TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
  ) STRICT;
  CREATE INDEX checklist_owner ON checklist_items (owner_kind, owner_scope, owner_id, position);
  CREATE TRIGGER move_work_item_checklist_to_asana AFTER UPDATE OF document ON work_items
  WHEN json_type(OLD.document, '$.asana') = 'null' AND json_type(NEW.document, '$.asana') = 'object'
  BEGIN
    UPDATE checklist_items SET owner_kind = 'asana',
      owner_scope = json_extract(NEW.document, '$.asana.scope'),
      owner_id = json_extract(NEW.document, '$.asana.id')
    WHERE owner_kind = 'work-item' AND owner_scope = 'local' AND owner_id = NEW.id;
  END;
  CREATE TRIGGER remove_work_item_checklist AFTER DELETE ON work_items
  BEGIN
    DELETE FROM checklist_items WHERE owner_kind = 'work-item' AND owner_scope = 'local' AND owner_id = OLD.id;
  END;
`

export const projectChecklistMigration = `
  DROP TRIGGER move_work_item_checklist_to_asana;
  DROP TRIGGER remove_work_item_checklist;
  DROP INDEX checklist_owner;
  ALTER TABLE checklist_items RENAME TO previous_checklist_items;
  ${checklistMigration.replace("IN ('asana', 'work-item')", "IN ('asana', 'work-item', 'project')")}
  INSERT INTO checklist_items SELECT * FROM previous_checklist_items ORDER BY position;
  DROP TABLE previous_checklist_items;
  CREATE TRIGGER remove_project_checklist AFTER DELETE ON projects
  BEGIN
    DELETE FROM checklist_items WHERE owner_kind = 'project' AND owner_scope = 'local' AND owner_id = OLD.id;
  END;
`

export function openChecklist(db: DatabaseSync) {
  const workItem = db.prepare('SELECT 1 FROM work_items WHERE id = ?')
  const owner = 'owner_kind = ? AND owner_scope = ? AND owner_id = ?'
  const select = db.prepare(`SELECT id, text, done FROM checklist_items WHERE ${owner} ORDER BY position`)
  const add = db.prepare('INSERT INTO checklist_items (owner_kind, owner_scope, owner_id, id, text) VALUES (?, ?, ?, ?, ?)')
  const rename = db.prepare(`UPDATE checklist_items SET text = ? WHERE ${owner} AND id = ? AND text = ?`)
  const set = db.prepare(`UPDATE checklist_items SET done = ? WHERE ${owner} AND id = ?`)
  const remove = db.prepare(`DELETE FROM checklist_items WHERE ${owner} AND id = ? AND text = ?`)

  return (request: ChecklistRequest) => {
    const ref = request.owner
    const args = [ref.kind, ref.scope, ref.id] as const
    if (request.action !== 'list') db.exec('BEGIN IMMEDIATE')
    try {
      let changes: number | bigint = 1
      if (ref.kind === 'work-item' && !workItem.get(ref.id)) changes = 0
      else if (ref.kind === 'project' && !db.prepare('SELECT 1 FROM projects WHERE id = ? AND (archived_at IS NULL OR ?)')
        .get(ref.id, Number(request.action === 'list'))) changes = 0
      else if (request.action === 'add') changes = add.run(...args, randomUUID(), request.text).changes
      else if (request.action === 'rename') changes = rename.run(request.text, ...args, request.id, request.previous).changes
      else if (request.action === 'set') changes = set.run(Number(request.done), ...args, request.id).changes
      else if (request.action === 'remove') changes = remove.run(...args, request.id, request.previous).changes
      const items = checklistItems.parse(select.all(...args).map((row) => ({ ...row, done: row.done === 1 })))
      if (request.action !== 'list') db.exec('COMMIT')
      return { status: changes === 1 || changes === 1n ? 'ok' as const : 'conflict' as const, items }
    } catch (error) {
      if (request.action !== 'list') db.exec('ROLLBACK')
      throw error
    }
  }
}
