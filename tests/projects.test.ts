import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { openWorkItems } from '../src/main/database/work-items'
import { demoWorkItems } from '../src/main/integrations/demo'
import { defaultProjectLayout, projectRequest } from '../src/shared/projects'
import { threadId } from './fixtures/codex'

it('upgrades existing data and keeps project membership, archive and deletion consistent', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-projects-db-'))
  const file = join(directory, 'workbench.sqlite')
  const item = demoWorkItems[1]
  const workOwner = { kind: 'work-item', scope: 'local', id: item.id } as const
  try {
    const existing = openWorkItems(file)
    existing.save(item)
    const checklist = existing.checklist({ action: 'add', owner: workOwner, text: 'Original job' }).items
    existing.close()
    const version11 = new DatabaseSync(file)
    try {
      version11.exec(`
        DROP TABLE project_resources; DROP TABLE project_notes; DROP TABLE project_chats;
        DROP TABLE project_work_items; DROP TABLE projects; PRAGMA user_version = 11;
      `)
    } finally { version11.close() }

    const db = openWorkItems(file)
    try {
      const draft = { name: 'Checkout retry', description: 'Trace the retry path', tags: [], pinned: false, layout: defaultProjectLayout }
      const created = db.projects.save(draft)
      const other = db.projects.save({ ...draft, name: 'Other project' })
      if (created.status !== 'saved' || other.status !== 'saved') throw new Error('Could not create fixture projects')
      const project = created.project
      const previous = { id: project.id, updatedAt: project.updatedAt }
      expect(db.projects.workItem(project.id, item.id, true)).toEqual({ status: 'ok' })
      expect(db.projects.workItem(other.project.id, item.id, true)).toEqual({ status: 'assigned' })
      expect(db.projects.chat(project.id, threadId.toUpperCase(), true)).toEqual({ status: 'ok' })
      expect(db.projects.chat(project.id, threadId, true)).toEqual({ status: 'ok' })
      expect(db.linkedCodexIds()).toEqual([threadId])
      const linked = db.projects.list().find(({ id }) => id === project.id)
      expect(linked).toMatchObject({ workItemIds: [item.id], chatIds: [threadId] })
      const owner = { kind: 'project', scope: 'local', id: project.id } as const
      db.checklist({ action: 'add', owner, text: 'Project job' })
      db.projects.saveNote(project.id, { kind: 'journal', title: 'Observation', body: 'Initial result' })
      const details = db.projects.details(project.id)
      if (details.status !== 'details') throw new Error('Missing project details')
      const note = details.contents.notes[0]
      const noteVersion = { id: note.id, updatedAt: note.updatedAt }
      expect(db.projects.saveNote(project.id, { kind: 'journal', title: 'Observation', body: 'Revised result' }, noteVersion)).toEqual({ status: 'ok' })
      expect(db.projects.deleteNote(project.id, noteVersion)).toEqual({ status: 'conflict' })
      expect(db.projects.delete(previous)).toBe(false)
      expect(db.projects.archive(previous, true)).toEqual({ status: 'ok' })
      expect(db.projects.save(draft, previous)).toEqual({ status: 'conflict' })
      expect(db.linkedCodexIds()).toEqual([])
      expect(db.checklist({ action: 'list', owner }).items).toMatchObject([{ text: 'Project job' }])
      expect(db.checklist({ action: 'add', owner, text: 'Second project job' }).status).toBe('conflict')
      const archived = db.projects.list().find(({ id }) => id === project.id)!
      expect(db.projects.delete({ id: archived.id, updatedAt: archived.updatedAt })).toBe(true)
      expect(db.find(item.id)).toEqual(item)
      expect(db.checklist({ action: 'list', owner: workOwner }).items).toEqual(checklist)
      expect(db.checklist({ action: 'list', owner })).toEqual({ status: 'conflict', items: [] })
      expect(db.projects.workItem(other.project.id, item.id, true)).toEqual({ status: 'ok' })
      expect(db.remove({ id: item.id, updatedAt: item.updatedAt })).toBe(true)
      expect(db.projects.list()).toMatchObject([{ id: other.project.id, workItemIds: [] }])
      expect(projectRequest.safeParse({ action: 'add-link', projectId: other.project.id, label: 'unsafe', url: 'file:///private/data' }).success).toBe(false)
    } finally { db.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})
