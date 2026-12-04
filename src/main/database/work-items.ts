import { randomUUID } from 'node:crypto'
import { backup, DatabaseSync } from 'node:sqlite'
import {
  preferences, workItem,
  type Preferences, type WorkItem, type WorkItemDraft
} from '../../shared/domain'
import { checklistMigration, openChecklist, projectChecklistMigration } from './checklist'
import { openProjects, projectsMigration } from './projects'
import { openMission, missionMigration } from './mission'
import { linkedActivityMigration, openCodexWatches } from './codex-watches'
import { openOrganisation, organisationMigration, sharedAsanaPriorityMigration } from './organisation'
import { openPrompts } from './prompts'
import { starterPrompts } from './starter-prompts'
import { chatWorktree, type ChatWorktree } from '../../shared/codex-worktree'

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
  linkedActivityMigration,
  'ALTER TABLE preferences ADD COLUMN codexManaged INTEGER NOT NULL DEFAULT 0 CHECK (codexManaged IN (0, 1));',
  `CREATE TABLE IF NOT EXISTS codex_worktrees (
    id TEXT PRIMARY KEY NOT NULL,
    document TEXT NOT NULL CHECK (json_valid(document))
  ) STRICT;`,
  `ALTER TABLE preferences ADD COLUMN missionWidth INTEGER NOT NULL DEFAULT 240;
  ALTER TABLE preferences ADD COLUMN sidebarCollapsed INTEGER NOT NULL DEFAULT 0 CHECK (sidebarCollapsed IN (0, 1));
  ALTER TABLE preferences ADD COLUMN missionOpen INTEGER NOT NULL DEFAULT 0 CHECK (missionOpen IN (0, 1));`,
  projectsMigration + projectChecklistMigration,
  missionMigration
]

function migrate(db: DatabaseSync, through = migrations.length) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const actual = db.prepare('PRAGMA user_version').get()?.user_version
    if (typeof actual !== 'number' || actual > migrations.length || actual < 0) {
      throw new Error('Unsupported Workbench database version')
    }
    for (const [index, sql] of migrations.slice(0, through).entries()) {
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

export function verifyWorkspaceBackup(filename: string) {
  const expected = new DatabaseSync(':memory:')
  try {
    const source = new DatabaseSync(filename, { readOnly: true })
    try {
      source.exec('PRAGMA trusted_schema = OFF')
      const version = source.prepare('PRAGMA user_version').get()?.user_version
      if (typeof version !== 'number' || version < 12 || version > migrations.length) {
        throw new Error('Unsupported workspace schema')
      }
      migrate(expected, version)
      const schema = "SELECT type, name, sql FROM sqlite_schema WHERE substr(name, 1, 7) <> 'sqlite_' ORDER BY type, name"
      if (JSON.stringify(source.prepare(schema).all()) !== JSON.stringify(expected.prepare(schema).all()) ||
        source.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
        source.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Invalid workspace database')
      }
    } finally {
      source.close()
    }
  } finally {
    expected.close()
  }
}

export interface WorkItems {
  list(): WorkItem[]
}

type WorkItemVersion = Pick<WorkItem, 'id' | 'updatedAt'>
function decodePreferences(row: Record<string, unknown> | undefined) {
  return preferences.parse({ ...row, codexReadLocal: row?.codexReadLocal === 1,
    sidebarCollapsed: row?.sidebarCollapsed === 1, missionOpen: row?.missionOpen === 1 })
}

const decodeWorkItem = (document: unknown) => workItem.parse(JSON.parse(String(document)))

export function openWorkItems(filename: string) {
  const db = new DatabaseSync(filename, { timeout: 5000 })
  try {
    db.exec('PRAGMA foreign_keys = ON')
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
  const settingsFields = 'theme, sort, sidebarWidth, detailWidth, codexReadLocal, missionWidth, sidebarCollapsed, missionOpen'
  const readSettings = db.prepare(`SELECT ${settingsFields} FROM preferences WHERE singleton = 1`)
  const readManagedCodex = db.prepare('SELECT codexManaged FROM preferences WHERE singleton = 1')
  const writeManagedCodex = db.prepare('UPDATE preferences SET codexManaged = ? WHERE singleton = 1')
  const readChatWorktree = db.prepare('SELECT document FROM codex_worktrees WHERE id = ?')
  const writeChatWorktree = db.prepare(`
    INSERT INTO codex_worktrees(id, document) VALUES(?, ?)
    ON CONFLICT(id) DO UPDATE SET document = excluded.document
  `)
  const writeSettings = db.prepare(`
    UPDATE preferences SET theme = COALESCE(?, theme), sort = COALESCE(?, sort),
      sidebarWidth = COALESCE(?, sidebarWidth), detailWidth = COALESCE(?, detailWidth),
      codexReadLocal = COALESCE(?, codexReadLocal), missionWidth = COALESCE(?, missionWidth),
      sidebarCollapsed = COALESCE(?, sidebarCollapsed), missionOpen = COALESCE(?, missionOpen)
    WHERE singleton = 1
    RETURNING ${settingsFields}
  `)
  const linkedCodex = db.prepare(`
    SELECT DISTINCT lower(json_extract(link.value, '$.id')) AS id
    FROM work_items, json_each(document, '$.conversations') AS link
    WHERE json_extract(link.value, '$.scope') = 'local'
    UNION SELECT project_chats.chat_id FROM project_chats INNER JOIN projects ON projects.id = project_chats.project_id
    WHERE projects.archived_at IS NULL ORDER BY id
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
    mission: openMission(db),
    projects: openProjects(db),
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
    managedCodexEnabled: () => readManagedCodex.get()?.codexManaged === 1,
    rememberManagedCodex: (enabled: boolean) => { writeManagedCodex.run(Number(enabled)) },
    chatWorktree(id: string): ChatWorktree | null {
      const row = readChatWorktree.get(id)
      return row ? chatWorktree.parse(JSON.parse(String(row.document))) : null
    },
    rememberChatWorktree(id: string, value: ChatWorktree) {
      writeChatWorktree.run(id, JSON.stringify(chatWorktree.parse(value)))
    },
    updatePreferences(input: Partial<Preferences>): Preferences {
      const { theme, sort, sidebarWidth, detailWidth, codexReadLocal, missionWidth, sidebarCollapsed, missionOpen } = preferences.partial().parse(input)
      return decodePreferences(writeSettings.get(
        theme ?? null, sort ?? null, sidebarWidth ?? null, detailWidth ?? null,
        codexReadLocal === undefined ? null : Number(codexReadLocal), missionWidth ?? null,
        sidebarCollapsed === undefined ? null : Number(sidebarCollapsed), missionOpen === undefined ? null : Number(missionOpen)
      ))
    },
    backupTo: (path: string) => backup(db, path),
    close: () => db.close()
  }
}

export type WorkspaceStore = ReturnType<typeof openWorkItems>
