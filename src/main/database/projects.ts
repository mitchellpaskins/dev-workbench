import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  projectDraft, type Project, type ProjectDraft, type ProjectNote, type ProjectReply, type ProjectResource
} from '../../shared/projects'

export const projectsMigration = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY NOT NULL,
    document TEXT NOT NULL CHECK (json_valid(document)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
  ) STRICT;
  CREATE TABLE project_work_items (
    item_id TEXT PRIMARY KEY NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX project_work_items_owner ON project_work_items(project_id);
  CREATE TABLE project_chats (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    chat_id TEXT NOT NULL,
    PRIMARY KEY(project_id, chat_id)
  ) STRICT;
  CREATE TABLE project_notes (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('note', 'journal')),
    updated_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX project_notes_owner ON project_notes(project_id);
  CREATE TABLE project_resources (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    document TEXT NOT NULL CHECK (json_valid(document))
  ) STRICT;
  CREATE INDEX project_resources_owner ON project_resources(project_id);
`

type Version = Pick<Project, 'id' | 'updatedAt'>
type NoteDraft = Pick<ProjectNote, 'title' | 'body' | 'kind'>
const versionAfter = (at?: string) => new Date(at ? Math.max(Date.now(), Date.parse(at) + 1) : Date.now()).toISOString()

export function openProjects(db: DatabaseSync) {
  const list = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC, id')
  const find = db.prepare('SELECT * FROM projects WHERE id = ?')
  const active = db.prepare('SELECT 1 FROM projects WHERE id = ? AND archived_at IS NULL')
  const insert = db.prepare('INSERT INTO projects (id, document, created_at, updated_at) VALUES (?, ?, ?, ?)')
  const update = db.prepare('UPDATE projects SET document = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND archived_at IS NULL')
  const setArchive = db.prepare('UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ? AND updated_at = ?')
  const remove = db.prepare('DELETE FROM projects WHERE id = ? AND updated_at = ? AND archived_at IS NOT NULL')
  const items = db.prepare('SELECT item_id FROM project_work_items WHERE project_id = ? ORDER BY item_id')
  const chats = db.prepare('SELECT chat_id FROM project_chats WHERE project_id = ? ORDER BY chat_id')
  const itemExists = db.prepare('SELECT 1 FROM work_items WHERE id = ?')
  const ownerOfItem = db.prepare('SELECT project_id FROM project_work_items WHERE item_id = ?')
  const addItem = db.prepare('INSERT INTO project_work_items (item_id, project_id) VALUES (?, ?)')
  const unlinkItem = db.prepare('DELETE FROM project_work_items WHERE project_id = ? AND item_id = ?')
  const addChat = db.prepare('INSERT OR IGNORE INTO project_chats VALUES (?, ?)')
  const unlinkChat = db.prepare('DELETE FROM project_chats WHERE project_id = ? AND chat_id = ?')
  const notes = db.prepare('SELECT id, title, body, kind, updated_at AS updatedAt FROM project_notes WHERE project_id = ? ORDER BY updated_at DESC, id')
  const addNote = db.prepare('INSERT INTO project_notes (id, project_id, title, body, kind, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
  const editNote = db.prepare('UPDATE project_notes SET title = ?, body = ?, kind = ?, updated_at = ? WHERE project_id = ? AND id = ? AND updated_at = ?')
  const deleteNote = db.prepare('DELETE FROM project_notes WHERE project_id = ? AND id = ? AND updated_at = ?')
  const resources = db.prepare('SELECT document FROM project_resources WHERE project_id = ? ORDER BY rowid')
  const resource = db.prepare('SELECT document FROM project_resources WHERE project_id = ? AND id = ?')
  const addResource = db.prepare('INSERT INTO project_resources (id, project_id, document) VALUES (?, ?, ?)')
  const deleteResource = db.prepare('DELETE FROM project_resources WHERE project_id = ? AND id = ?')

  function decode(row: Record<string, unknown>): Project {
    const id = String(row.id)
    return {
      ...projectDraft.parse(JSON.parse(String(row.document))), id, createdAt: String(row.created_at),
      updatedAt: String(row.updated_at), archivedAt: row.archived_at === null ? null : String(row.archived_at),
      workItemIds: items.all(id).map(({ item_id }) => String(item_id)),
      chatIds: chats.all(id).map(({ chat_id }) => String(chat_id))
    }
  }

  function transaction<T>(operation: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function change(projectId: string, operation: () => ProjectReply): ProjectReply {
    return transaction(() => active.get(projectId) ? operation() : { status: 'unavailable' })
  }

  const status = (changed: boolean): ProjectReply => ({ status: changed ? 'ok' : 'conflict' })
  const getResource = (projectId: string, id: string): ProjectResource | null => {
    const row = resource.get(projectId, id)
    return row ? JSON.parse(String(row.document)) : null
  }
  const listResources = (projectId: string): ProjectResource[] =>
    resources.all(projectId).map(({ document }) => JSON.parse(String(document)))

  return {
    list: () => list.all().map(decode),
    details(projectId: string): ProjectReply {
      if (!find.get(projectId)) return { status: 'unavailable' }
      return { status: 'details', contents: { notes: notes.all(projectId) as ProjectNote[], resources: listResources(projectId) } }
    },
    save(draft: ProjectDraft, previous?: Version): ProjectReply {
      return transaction(() => {
        const id = previous?.id ?? randomUUID()
        const updatedAt = versionAfter(previous?.updatedAt)
        const result = previous ? update.run(JSON.stringify(draft), updatedAt, id, previous.updatedAt)
          : insert.run(id, JSON.stringify(draft), updatedAt, updatedAt)
        if (!result.changes) return { status: 'conflict' }
        return { status: 'saved', project: decode(find.get(id)!) }
      })
    },
    archive(previous: Version, archived: boolean): ProjectReply {
      const next = versionAfter(previous.updatedAt)
      return status(Boolean(setArchive.run(archived ? next : null, next, previous.id, previous.updatedAt).changes))
    },
    delete(previous: Version) {
      return Boolean(remove.run(previous.id, previous.updatedAt).changes)
    },
    workItem(projectId: string, itemId: string, linked: boolean): ProjectReply {
      return change(projectId, () => {
        if (!linked) return status(Boolean(unlinkItem.run(projectId, itemId).changes))
        if (!itemExists.get(itemId)) return { status: 'unavailable' }
        const owner = ownerOfItem.get(itemId)?.project_id
        if (owner) return { status: owner === projectId ? 'ok' : 'assigned' }
        addItem.run(itemId, projectId)
        return { status: 'ok' }
      })
    },
    chat(projectId: string, id: string, linked: boolean): ProjectReply {
      return change(projectId, () => {
        if (linked) addChat.run(projectId, id.toLowerCase())
        else unlinkChat.run(projectId, id.toLowerCase())
        return { status: 'ok' }
      })
    },
    saveNote(projectId: string, draft: NoteDraft, previous?: Version): ProjectReply {
      return change(projectId, () => {
        const { title, body, kind } = draft
        const next = versionAfter(previous?.updatedAt)
        return status(Boolean(previous
          ? editNote.run(title, body, kind, next, projectId, previous.id, previous.updatedAt).changes
          : addNote.run(randomUUID(), projectId, title, body, kind, next).changes))
      })
    },
    deleteNote(projectId: string, previous: Version): ProjectReply {
      return change(projectId, () => status(Boolean(deleteNote.run(projectId, previous.id, previous.updatedAt).changes)))
    },
    getResource,
    addResource(projectId: string, value: ProjectResource): ProjectReply {
      return change(projectId, () => status(Boolean(addResource.run(value.id, projectId, JSON.stringify(value)).changes)))
    },
    removeResource(projectId: string, id: string) {
      return transaction(() => {
        const value = active.get(projectId) ? getResource(projectId, id) : null
        return value && deleteResource.run(projectId, id).changes ? value : null
      })
    }
  }
}

export type ProjectStore = ReturnType<typeof openProjects>
