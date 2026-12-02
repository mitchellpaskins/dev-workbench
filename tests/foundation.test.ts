import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { readOverview } from '../src/main/application/overview'
import { openWorkItems } from '../src/main/database/work-items'
import { demoIntegrations, demoWorkItems } from '../src/main/integrations/demo'
import { disconnectedIntegrations } from '../src/main/integrations/disconnected'
import { defaultPreferences, workItemDraft } from '../src/shared/domain'
import { savePreferencesRequest, saveWorkItemRequest, snapshotRequest, snapshotSchema } from '../src/shared/ipc'

function fixtureDraft() {
  const item = demoWorkItems[0]
  return {
    title: item.title, notes: item.notes, asana: item.asana, conversations: item.conversations,
    todoist: item.todoist, repository: item.repository, pullRequests: item.pullRequests,
    tags: item.tags, display: item.display
  }
}

describe('local Workbench data', () => {
  it('migrates, saves, updates and reopens work items and scoped associations', () => {
    const directory = mkdtempSync(join(tmpdir(), 'workbench-db-'))
    try {
      const file = join(directory, 'workbench.sqlite')
      const item = demoWorkItems[0]
      const db = openWorkItems(file)
      try {
        expect(db.list()).toEqual([])
        db.save(item)
        db.save({ ...item, notes: 'Updated locally' })
      } finally {
        db.close()
      }
      const reopened = openWorkItems(file)
      try {
        expect(reopened.list()).toEqual([{ ...item, notes: 'Updated locally' }])
      } finally {
        reopened.close()
      }
    } finally {
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('preserves version-one work items while adding preferences', () => {
    const directory = mkdtempSync(join(tmpdir(), 'workbench-db-'))
    const file = join(directory, 'workbench.sqlite')
    const item = demoWorkItems[0]
    try {
      const first = openWorkItems(file)
      first.save(item)
      first.close()
      const legacy = new DatabaseSync(file)
      legacy.exec('DROP TABLE project_resources; DROP TABLE project_notes; DROP TABLE project_chats; DROP TABLE project_work_items; DROP TABLE projects; DROP TRIGGER seed_asana_priority_on_link; DROP TRIGGER retain_work_item_priority_on_unlink; DROP TRIGGER move_work_item_checklist_to_asana; DROP TRIGGER remove_work_item_checklist; DROP TABLE checklist_items; DROP TRIGGER remove_work_item_organisation; DROP TABLE organisation_entries; DROP TABLE organisation_sections; DROP TABLE codex_watches; DROP TABLE prompt_templates; DROP TABLE preferences; PRAGMA user_version = 1')
      legacy.close()

      const migrated = openWorkItems(file)
      try {
        expect(migrated.list()).toEqual([item])
        expect(migrated.readPreferences()).toEqual(defaultPreferences)
        expect(migrated.updatePreferences({ theme: 'dark', sidebarWidth: 210 })).toMatchObject({
          theme: 'dark', sidebarWidth: 210
        })
        expect(migrated.updatePreferences({ detailWidth: 390 })).toMatchObject({
          theme: 'dark', sidebarWidth: 210, detailWidth: 390
        })
      } finally {
        migrated.close()
      }
    } finally {
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('rejects stale edits and deletes across database connections', () => {
    const directory = mkdtempSync(join(tmpdir(), 'workbench-db-'))
    const file = join(directory, 'workbench.sqlite')
    const draft = fixtureDraft()
    const first = openWorkItems(file)
    const second = openWorkItems(file)
    try {
      const original = first.create(draft)
      const updated = first.update(original, { ...draft, title: 'Saved elsewhere' })
      expect(updated).toMatchObject({ id: original.id, createdAt: original.createdAt, title: 'Saved elsewhere' })
      expect(updated?.updatedAt).not.toBe(original.updatedAt)
      expect(second.update(original, { ...draft, title: 'Stale write' })).toBeNull()
      expect(second.remove(original)).toBe(false)
      expect(second.list()).toEqual([updated])
      expect(second.remove(updated!)).toBe(true)
      expect(first.list()).toEqual([])
    } finally {
      first.close()
      second.close()
      rmSync(directory, { force: true, recursive: true })
    }
  })

  it('rejects newer database versions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'workbench-db-'))
    try {
      const file = join(directory, 'workbench.sqlite')
      const db = new DatabaseSync(file)
      db.exec('PRAGMA user_version = 99')
      db.close()
      expect(() => openWorkItems(file)).toThrow('Unsupported Workbench database version')
    } finally {
      rmSync(directory, { force: true, recursive: true })
    }
  })
})

describe('overview boundary', () => {
  it('keeps disconnected services empty and fixture-free', async () => {
    const list = vi.fn(disconnectedIntegrations.codex.list)
    const snapshot = await readOverview('local', { list: () => [] }, {
      ...disconnectedIntegrations, codex: { ...disconnectedIntegrations.codex, list }
    })
    expect(snapshotSchema.parse(snapshot)).toMatchObject({
      mode: 'local', workItems: [],
      asana: { state: 'disconnected', tasks: [] },
      codex: { state: 'disconnected', conversations: [], capabilities: { submit: 'unavailable' } },
      todoist: { state: 'disconnected', tasks: [] }
    })
    expect(list).not.toHaveBeenCalled()
  })

  it('contains provider failures and avoids returning raw error details', async () => {
    const snapshot = await readOverview('demo', { list: () => demoWorkItems }, {
      ...demoIntegrations,
      codex: { ...demoIntegrations.codex, list: () => Promise.reject(new Error('private detail')) }
    })
    expect(snapshotSchema.parse(snapshot)).toMatchObject({
      mode: 'demo',
      asana: { tasks: [{ title: 'Harden checkout retry behaviour' }] },
      codex: { state: 'degraded', detail: 'Could not load the service overview.' },
      todoist: { tasks: [{ title: 'Write up retry scenarios' }] }
    })
  })

  it('contains malformed provider results before the IPC payload is assembled', async () => {
    const snapshot = await readOverview('demo', { list: () => demoWorkItems }, {
      ...demoIntegrations,
      asana: {
        ...demoIntegrations.asana,
        async list() {
          const page = await demoIntegrations.asana.list()
          return { ...page, items: page.items.map((item) => ({ ...item, unexpected: 'provider data' })) }
        }
      }
    })
    expect(snapshotSchema.parse(snapshot).asana).toMatchObject({ state: 'degraded', tasks: [] })
    expect(snapshot.todoist.tasks).toHaveLength(1)
  })

  it('defines an argument-free overview request and rejects extra response fields', async () => {
    expect(snapshotRequest.safeParse([]).success).toBe(true)
    expect(snapshotRequest.safeParse([{}]).success).toBe(false)
    const snapshot = await readOverview('demo', { list: () => demoWorkItems }, demoIntegrations)
    expect(snapshotSchema.safeParse(snapshot).success).toBe(true)
    expect(snapshotSchema.safeParse({ ...snapshot, token: 'must not cross IPC' }).success).toBe(false)
  })
})


describe('workspace write contracts', () => {
  it('rejects duplicate references and accepts the same ID in separate scopes', () => {
    const draft = fixtureDraft()
    const local = { scope: 'local', id: 'same-thread' }
    expect(workItemDraft.safeParse({ ...draft, conversations: [local, local] }).success).toBe(false)
    expect(saveWorkItemRequest.safeParse([{ draft: {
      ...draft, conversations: [local, { ...local, scope: 'other-host' }]
    } }]).success).toBe(true)
    expect(saveWorkItemRequest.safeParse([{ draft, providerToken: 'never accepted' }]).success).toBe(false)
  })

  it('accepts bounded preference patches and rejects capabilities or unrelated keys', () => {
    expect(savePreferencesRequest.safeParse([{ theme: 'dark', detailWidth: 400 }]).success).toBe(true)
    expect(savePreferencesRequest.safeParse([{ sidebarWidth: -20 }]).success).toBe(false)
    expect(savePreferencesRequest.safeParse([{ submit: 'available' }]).success).toBe(false)
  })
})
