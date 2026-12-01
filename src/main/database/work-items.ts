import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import {
  preferences, workItem,
  type Preferences, type WorkItem, type WorkItemDraft
} from '../../shared/domain'
import { checklistMigration, openChecklist } from './checklist'
import { linkedActivityMigration, openCodexWatches } from './codex-watches'
import { openOrganisation, organisationMigration, sharedAsanaPriorityMigration } from './organisation'
import { openPrompts } from './prompts'
import { starterPrompts } from './starter-prompts'

const migrations = [
  `CREATE TABLE work_items (
    id TEXT PRIMARY KEY NOT NULL,
    updated_at TEXT NOT NULL,
    document TEXT NOT NULL CHECK (json_valid(document))
  ) STRICT;
  CREATE INDEX work_items_recent ON work_items(updated_at DESC, id);`,
  `CREATE TABLE preferences (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    theme TEXT NOT NULL,
    sort TEXT NOT NULL,
    sidebarWidth INTEGER NOT NULL,
    detailWidth INTEGER NOT NULL
  ) STRICT;
  INSERT INTO preferences VALUES (1, 'system', 'recent', 188, 365);`,
  `ALTER TABLE preferences ADD COLUMN codexReadLocal INTEGER NOT NULL DEFAULT 0 CHECK (codexReadLocal IN (0, 1));
  CREATE TABLE prompt_templates (
    id TEXT PRIMARY KEY NOT NULL,
    updated_at TEXT NOT NULL,
    position INTEGER NOT NULL,
    document TEXT NOT NULL CHECK (json_valid(document))
  ) STRICT;
  CREATE INDEX prompt_templates_position ON prompt_templates(position, id);`,
  `CREATE TABLE codex_watches (
    id TEXT PRIMARY KEY NOT NULL,
    generation TEXT NOT NULL,
    watched_at TEXT NOT NULL,
    result TEXT CHECK (json_valid(result)),
    unread INTEGER NOT NULL DEFAULT 0 CHECK (unread IN (0, 1))
  ) STRICT;`,
  organisationMigration,
  checklistMigration,
  sharedAsanaPriorityMigration,
  linkedActivityMigration
]

function migrate(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const actual = db.prepare('PRAGMA user_version').get()?.user_version
    if (typeof actual !== 'number' || actual > migrations.length || actual < 0) {
      throw new Error('Unsupported Workbench database version')
    }
    for (const [index, sql] of migrations.entries()) {
      if (index < actual) continue
      db.exec(sql)
      if (index === 2) {
        const prompts = openPrompts(db)
        for (const draft of starterPrompts) prompts.save(draft)
      }
      db.exec(`PRAGMA user_version = ${index + 1}`)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export interface WorkItems {
  list(): WorkItem[]
}

type WorkItemVersion = Pick<WorkItem, 'id' | 'updatedAt'>
function decodePreferences(row: Record<string, unknown> | undefined) {
  return preferences.parse({ ...row, codexReadLocal: row?.codexReadLocal === 1 })
}

const decodeWorkItem = (document: unknown) => workItem.parse(JSON.parse(String(document)))

export function openWorkItems(filename: string) {
  const db = new DatabaseSync(filename, { timeout: 5000 })
  try {
    migrate(db)
    db.exec('PRAGMA journal_mode = WAL')
  } catch (error) {
    db.close()
    throw error
  }
  const select = db.prepare('SELECT document FROM work_items ORDER BY updated_at DESC, id')
  const find = db.prepare('SELECT document FROM work_items WHERE id = ?')
  const getVersion = db.prepare('SELECT document FROM work_items WHERE id = ? AND updated_at = ?')
  const insert = db.prepare('INSERT INTO work_items (id, updated_at, document) VALUES (?, ?, ?)')
  const replace = db.prepare('UPDATE work_items SET updated_at = ?, document = ? WHERE id = ? AND updated_at = ?')
  const remove = db.prepare('DELETE FROM work_items WHERE id = ? AND updated_at = ?')
  const upsert = db.prepare(`
    INSERT INTO work_items (id, updated_at, document) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, document = excluded.document
  `)
  const readSettings = db.prepare('SELECT theme, sort, sidebarWidth, detailWidth, codexReadLocal FROM preferences WHERE singleton = 1')
  const writeSettings = db.prepare(`
    UPDATE preferences SET theme = COALESCE(?, theme), sort = COALESCE(?, sort),
      sidebarWidth = COALESCE(?, sidebarWidth), detailWidth = COALESCE(?, detailWidth),
      codexReadLocal = COALESCE(?, codexReadLocal)
    WHERE singleton = 1
    RETURNING theme, sort, sidebarWidth, detailWidth, codexReadLocal
  `)
  const linkedCodex = db.prepare(`
    SELECT DISTINCT lower(json_extract(link.value, '$.id')) AS id
    FROM work_items, json_each(document, '$.conversations') AS link
    WHERE json_extract(link.value, '$.scope') = 'local' ORDER BY id
  `)
  const ticketHasChat = db.prepare(`
    SELECT 1 FROM work_items WHERE json_extract(document, '$.asana.scope') = ?
      AND json_extract(document, '$.asana.id') = ? AND json_array_length(document, '$.conversations') > 0
    LIMIT 1
  `)
  const linkInitialChat = db.prepare(`
    UPDATE work_items SET updated_at = ?, document = ?
    WHERE id = ? AND updated_at = ?
      AND NOT EXISTS (
        SELECT 1 FROM organisation_entries
        WHERE kind = 'work-item' AND scope = 'local' AND id = work_items.id AND archived_at IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM work_items AS sibling
        WHERE json_extract(sibling.document, '$.asana.scope') = ?
          AND json_extract(sibling.document, '$.asana.id') = ?
          AND json_array_length(sibling.document, '$.conversations') > 0
      )
  `)
  const organisation = openOrganisation(db)
  return {
    prompts: openPrompts(db),
    codexWatches: openCodexWatches(db),
    organise: organisation.command,
    isArchived: organisation.isArchived,
    ticketHasChat: ({ scope, id }: NonNullable<WorkItem['asana']>) => Boolean(ticketHasChat.get(scope, id)),
    linkedCodexIds: () => linkedCodex.all().map(({ id }) => String(id)),
    checklist: openChecklist(db),
    list(): WorkItem[] {
      return select.all().map(({ document }) => decodeWorkItem(document))
    },
    find(id: string): WorkItem | null {
      const row = find.get(id)
      return row ? decodeWorkItem(row.document) : null
    },
    save(input: WorkItem) {
      const item = workItem.parse(input)
      upsert.run(item.id, item.updatedAt, JSON.stringify(item))
    },
    create(draft: WorkItemDraft): WorkItem {
      const now = new Date().toISOString()
      const item = workItem.parse({ ...draft, id: randomUUID(), createdAt: now, updatedAt: now })
      insert.run(item.id, item.updatedAt, JSON.stringify(item))
      return item
    },
    update(previous: WorkItemVersion, draft: WorkItemDraft): WorkItem | null {
      const row = getVersion.get(previous.id, previous.updatedAt)
      if (!row) return null
      const { id, createdAt } = decodeWorkItem(row.document)
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString()
      const item = workItem.parse({ ...draft, id, createdAt, updatedAt })
      const updated = replace.run(updatedAt, JSON.stringify(item), id, previous.updatedAt)
      return updated.changes === 1 ? item : null
    },
    linkInitialChat(previous: WorkItem, id: string): WorkItem | null {
      if (!previous.asana || previous.conversations.length) return null
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(previous.updatedAt) + 1)).toISOString()
      const item = workItem.parse({ ...previous, updatedAt, conversations: [{ scope: 'local', id, role: 'investigation' }] })
      const result = linkInitialChat.run(updatedAt, JSON.stringify(item), item.id, previous.updatedAt,
        previous.asana.scope, previous.asana.id)
      return result.changes === 1 ? item : null
    },
    remove(previous: WorkItemVersion): boolean {
      return remove.run(previous.id, previous.updatedAt).changes === 1
    },
    readPreferences(): Preferences {
      return decodePreferences(readSettings.get())
    },
    updatePreferences(input: Partial<Preferences>): Preferences {
      const { theme, sort, sidebarWidth, detailWidth, codexReadLocal } = preferences.partial().parse(input)
      return decodePreferences(writeSettings.get(
        theme ?? null, sort ?? null, sidebarWidth ?? null, detailWidth ?? null,
        codexReadLocal === undefined ? null : Number(codexReadLocal)
      ))
    },
    close: () => db.close()
  }
}

export type WorkspaceStore = ReturnType<typeof openWorkItems>
