import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openWorkItems } from '../src/main/database/work-items'
import type { OrganisationRef, OrganisationSection } from '../src/shared/organisation'
import { demoWorkItems } from '../src/main/integrations/demo'

it('persists independent scoped priorities, collapse state, and reversible archives', () => {
  const directory = mkdtempSync(join(tmpdir(), 'workbench-organisation-'))
  const file = join(directory, 'workbench.sqlite')
  const chat: OrganisationRef = { kind: 'codex', scope: 'local', id: 'record' }
  const task: OrganisationRef = { ...chat, kind: 'asana' }
  const group: OrganisationSection = { kind: 'codex', section: 'high' }
  const initial = openWorkItems(file)
  let reopened: ReturnType<typeof openWorkItems> | undefined
  try {
    initial.organise({ action: 'priority', ref: chat, priority: 'high' })
    initial.organise({ action: 'archive', ref: chat, title: 'Archived chat' })
    initial.organise({ action: 'archive', ref: chat, title: 'Duplicate request' })
    initial.organise({ action: 'priority', ref: task, priority: 'low' })
    initial.organise({ action: 'collapse', group, collapsed: true })
    reopened = openWorkItems(file)
    const { entries, collapsed } = reopened.organise({ action: 'read' })
    expect(entries).toContainEqual({ ...chat, priority: 'high', archive: { title: 'Archived chat', at: expect.any(String) } })
    expect(entries).toContainEqual({ ...task, priority: 'low', archive: null })
    expect(collapsed).toEqual([group])
    expect(reopened.organise({ action: 'restore', ref: chat }).entries).toContainEqual({ ...chat, priority: 'high', archive: null })
    expect(reopened.organise({ action: 'collapse', group, collapsed: false }).collapsed).toEqual([])
  } finally {
    initial.close()
    reopened?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('moves an independent checklist onto its Asana task and protects concurrent edits', () => {
  const directory = mkdtempSync(join(tmpdir(), 'workbench-checklist-'))
  const file = join(directory, 'workbench.sqlite')
  const first = openWorkItems(file)
  const second = openWorkItems(file)
  try {
    const { id, updatedAt, createdAt, ...draft } = demoWorkItems[0]
    const original = { id, updatedAt, createdAt, ...draft, asana: null }
    first.save(original)
    const local = { kind: 'work-item', scope: 'local', id } as const
    const ref = { scope: 'workspace', id: 'subtask' }
    const asana = { kind: 'asana', ...ref } as const
    const { items: [item] } = first.checklist({ action: 'add', owner: local, text: 'Check fixture' })
    const updated = first.update(original, { ...draft, asana: ref })!
    expect(first.checklist({ action: 'list', owner: local }).items).toEqual([])
    expect(second.checklist({ action: 'list', owner: asana }).items).toEqual([item])
    second.checklist({ action: 'rename', owner: asana, id: item.id, previous: item.text, text: 'Verify fixture' })
    expect(first.checklist({ action: 'remove', owner: asana, id: item.id, previous: item.text }).status).toBe('conflict')
    expect(first.checklist({ action: 'set', owner: asana, id: item.id, done: true }).items)
      .toEqual([{ id: item.id, text: 'Verify fixture', done: true }])
    first.organise({ action: 'archive', ref: local, title: updated.title })
    first.remove(updated)
    expect(first.organise({ action: 'read' }).entries).toEqual([])
    expect(second.checklist({ action: 'list', owner: asana }).items).toHaveLength(1)
  } finally {
    first.close()
    second.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
