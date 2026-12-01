import type { DatabaseSync } from 'node:sqlite'
import { organisationSnapshot, type OrganisationRef, type OrganisationRequest } from '../../shared/organisation'

export const organisationMigration = `
  CREATE TABLE organisation_entries (
    kind TEXT NOT NULL CHECK (kind IN ('work-item', 'codex', 'asana')),
    scope TEXT NOT NULL,
    id TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
    archived_at TEXT,
    archived_title TEXT,
    CHECK ((archived_at IS NULL) = (archived_title IS NULL)),
    PRIMARY KEY (kind, scope, id)
  ) STRICT;
  CREATE TABLE organisation_sections (
    kind TEXT NOT NULL CHECK (kind IN ('work-item', 'codex', 'asana')),
    section TEXT NOT NULL CHECK (section IN ('high', 'normal', 'low', 'archive')),
    PRIMARY KEY (kind, section)
  ) STRICT;
  CREATE TRIGGER remove_work_item_organisation AFTER DELETE ON work_items
  BEGIN
    DELETE FROM organisation_entries WHERE kind = 'work-item' AND scope = 'local' AND id = OLD.id;
  END;
`

export const sharedAsanaPriorityMigration = `
  INSERT INTO organisation_entries (kind, scope, id, priority)
  SELECT 'asana', json_extract(w.document, '$.asana.scope'), json_extract(w.document, '$.asana.id'),
    CASE WHEN MAX(o.priority = 'high') THEN 'high' ELSE 'low' END
  FROM work_items w
  JOIN organisation_entries o ON o.kind = 'work-item' AND o.scope = 'local' AND o.id = w.id
  WHERE json_type(w.document, '$.asana') = 'object' AND o.priority <> 'normal'
  GROUP BY json_extract(w.document, '$.asana.scope'), json_extract(w.document, '$.asana.id')
  ON CONFLICT(kind, scope, id) DO UPDATE SET priority = excluded.priority
  WHERE organisation_entries.priority = 'normal';

  UPDATE organisation_entries SET priority = 'normal'
  WHERE kind = 'work-item' AND scope = 'local' AND id IN (
    SELECT id FROM work_items WHERE json_type(document, '$.asana') = 'object'
  );
  DELETE FROM organisation_entries WHERE kind = 'work-item' AND priority = 'normal' AND archived_at IS NULL;

  CREATE TRIGGER seed_asana_priority_on_link AFTER UPDATE OF document ON work_items
  WHEN json_type(OLD.document, '$.asana') = 'null' AND json_type(NEW.document, '$.asana') = 'object'
  BEGIN
    INSERT INTO organisation_entries (kind, scope, id, priority)
    SELECT 'asana', json_extract(NEW.document, '$.asana.scope'), json_extract(NEW.document, '$.asana.id'), priority
    FROM organisation_entries WHERE kind = 'work-item' AND scope = 'local' AND id = NEW.id AND priority <> 'normal'
    ON CONFLICT(kind, scope, id) DO NOTHING;
    UPDATE organisation_entries SET priority = 'normal' WHERE kind = 'work-item' AND scope = 'local' AND id = NEW.id;
    DELETE FROM organisation_entries WHERE kind = 'work-item' AND scope = 'local' AND id = NEW.id
      AND priority = 'normal' AND archived_at IS NULL;
  END;

  CREATE TRIGGER retain_work_item_priority_on_unlink AFTER UPDATE OF document ON work_items
  WHEN json_type(OLD.document, '$.asana') = 'object' AND json_type(NEW.document, '$.asana') = 'null'
  BEGIN
    INSERT INTO organisation_entries (kind, scope, id, priority)
    SELECT 'work-item', 'local', NEW.id, priority FROM organisation_entries
    WHERE kind = 'asana' AND scope = json_extract(OLD.document, '$.asana.scope')
      AND id = json_extract(OLD.document, '$.asana.id') AND priority <> 'normal'
    ON CONFLICT(kind, scope, id) DO UPDATE SET priority = excluded.priority;
  END;
`

export function openOrganisation(db: DatabaseSync) {
  const entries = db.prepare('SELECT * FROM organisation_entries')
  const sections = db.prepare('SELECT kind, section FROM organisation_sections')
  const workItem = db.prepare(`
    SELECT json_extract(document, '$.asana.scope') AS asana_scope,
      json_extract(document, '$.asana.id') AS asana_id FROM work_items WHERE id = ?
  `)
  const prioritise = db.prepare(`
    INSERT INTO organisation_entries (kind, scope, id, priority) VALUES (?, ?, ?, ?)
    ON CONFLICT(kind, scope, id) DO UPDATE SET priority = excluded.priority
  `)
  const archive = db.prepare(`
    INSERT INTO organisation_entries (kind, scope, id, archived_at, archived_title) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(kind, scope, id) DO UPDATE SET archived_at = excluded.archived_at, archived_title = excluded.archived_title
    WHERE organisation_entries.archived_at IS NULL
  `)
  const restore = db.prepare(`
    UPDATE organisation_entries SET archived_at = NULL, archived_title = NULL WHERE kind = ? AND scope = ? AND id = ?
  `)
  const prune = db.prepare(`
    DELETE FROM organisation_entries WHERE kind = ? AND scope = ? AND id = ? AND priority = 'normal' AND archived_at IS NULL
  `)
  const collapse = db.prepare('INSERT OR IGNORE INTO organisation_sections VALUES (?, ?)')
  const expand = db.prepare('DELETE FROM organisation_sections WHERE kind = ? AND section = ?')

  const isArchived = db.prepare(`SELECT 1 FROM organisation_entries WHERE kind = ? AND scope = ? AND id = ? AND archived_at IS NOT NULL`)

  function command(request: OrganisationRequest) {
    if (request.action === 'collapse') {
      const { kind, section } = request.group
      const statement = request.collapsed ? collapse : expand
      statement.run(kind, section)
    } else if (request.action !== 'read') {
      const { kind, scope, id } = request.ref
      const local = kind === 'work-item' ? workItem.get(id) : null
      if (kind === 'work-item' && !local) throw new Error('Work item no longer exists')
      if (request.action === 'priority') {
        if (typeof local?.asana_scope === 'string' && typeof local.asana_id === 'string') {
          prioritise.run('asana', local.asana_scope, local.asana_id, request.priority)
        } else {
          prioritise.run(kind, scope, id, request.priority)
          if (kind !== 'asana') prune.run(kind, scope, id)
        }
      }
      if (request.action === 'archive') archive.run(kind, scope, id, new Date().toISOString(), request.title)
      if (request.action === 'restore') {
        restore.run(kind, scope, id)
        if (kind !== 'asana') prune.run(kind, scope, id)
      }
    }
    return organisationSnapshot.parse({
      entries: entries.all().map(({ kind, scope, id, priority, archived_at, archived_title }) => ({
        kind, scope, id, priority, archive: archived_at ? { at: archived_at, title: archived_title } : null
      })),
      collapsed: sections.all()
    })
  }

  return {
    command,
    isArchived: ({ kind, scope, id }: OrganisationRef) => Boolean(isArchived.get(kind, scope, id))
  }
}
