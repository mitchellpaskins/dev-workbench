import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { openAsanaStore } from '../src/main/database/asana'
import type { TokenVault } from '../src/main/integrations/asana/credentials'
import { asanaHttp } from '../src/main/integrations/asana/http'
import { asanaService } from '../src/main/integrations/asana/service'
import { asanaRequest, asanaTaskIdFromUrl, type AsanaReply } from '../src/shared/asana'
import {
  active, child, createAsanaApi, disabledOption, fixtureToken, nextSection, otherUser, project,
  secondWorkspace, statusField, statusNext, user, workspace
} from './fixtures/asana'

function memoryVault(): TokenVault {
  let saved: Awaited<ReturnType<TokenVault['read']>> = null
  return {
    available: () => true, read: async () => saved,
    save: async (next) => { saved = next }, remove: async () => { saved = null }
  }
}

function get<K extends AsanaReply['kind']>(reply: AsanaReply, kind: K) {
  expect(reply.kind).toBe(kind)
  return reply as Extract<AsanaReply, { kind: K }>
}

describe('Asana integration', () => {
  it('verifies the token, lists all selected assigned tasks, and retains the last cache when rate limited', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'workbench-asana-'))
    const path = join(dir, 'asana.sqlite')
    const store = openAsanaStore(path)
    const vault = memoryVault()
    const api = createAsanaApi()
    let supplied = 'synthetic-invalid-token'
    const service = asanaService({ store, vault, fetchRequest: api.fetch, promptToken: async () => supplied, openExternal: vi.fn() })
    try {
      expect(asanaRequest.safeParse({ action: 'connect', token: fixtureToken }).success).toBe(false)
      expect(get(await service.command({ action: 'connect' }), 'error').value).toMatch(/valid token/)
      expect(await vault.read()).toBeNull()
      supplied = fixtureToken
      const connected = get(await service.command({ action: 'connect' }), 'connection')
      expect(connected.value.account).toMatchObject({ user, workspaces: [workspace, secondWorkspace], selected: [] })
      expect(JSON.stringify(connected)).not.toContain(fixtureToken)
      expect(await vault.read()).toEqual({ accountId: user.gid, token: fixtureToken })
      expect(get(await service.command({ action: 'select', scopes: ['unauthorised'] }), 'error').value).toMatch(/available/)
      await service.command({ action: 'select', scopes: [workspace.gid, secondWorkspace.gid] })
      get(await service.command({ action: 'refresh' }), 'connection')
      expect(store.tasks().map(({ title }) => title)).toEqual(['Validate retrieval windows', 'Review recovery checks'])
      expect(store.tasks().map(({ completed }) => completed)).toEqual([false, false])
      expect(store.tasks()[0]).toMatchObject({ ref: active, statusNames: ['Backlog', 'Delivery phase · Queued'] })
      expect(store.tasks()[0].description).toBeUndefined()
      expect(store.tasks()[1]).toMatchObject({ ref: child, parent: { ref: active, title: 'Validate retrieval windows' } })
      expect(api.calls.filter(({ url }) => url.pathname.endsWith('/tasks'))
        .every(({ url }) => url.searchParams.get('completed_since') === 'now')).toBe(true)
      const lastSync = store.get().account?.lastSync
      const original = store.tasks()
      api.task.name = 'Do not publish partial refresh'
      api.limit()
      expect(get(await service.command({ action: 'refresh' }), 'error').value).toMatch(/rate limited/)
      expect(store.get().account).toMatchObject({ lastSync, syncError: expect.stringMatching(/rate limited/) })
      expect(store.tasks()).toEqual(original)
      expect(service.adapter().status.state).toBe('degraded')
      expect(api.calls.every(({ url }) => url.origin === 'https://app.asana.com')).toBe(true)
      const callCount = api.calls.length
      await service.command({ action: 'refresh' })
      expect(api.calls).toHaveLength(callCount)
    } finally {
      service.close()
    }
    const reopened = openAsanaStore(path)
    try {
      expect(reopened.count()).toBe(2)
      expect(reopened.get().account?.selected).toEqual([workspace.gid, secondWorkspace.gid])
    } finally {
      reopened.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('manages details, comments and project-specific writes without creating local ticket copies', async () => {
    const store = openAsanaStore(':memory:')
    const vault = memoryVault()
    const api = createAsanaApi()
    const open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const service = asanaService({ store, vault, fetchRequest: api.fetch, promptToken: async () => fixtureToken, openExternal: open })
    try {
      await service.command({ action: 'connect' })
      await service.command({ action: 'select', scopes: [workspace.gid, secondWorkspace.gid] })
      await service.command({ action: 'refresh' })
      const resolve = (url: string) => service.command({ action: 'resolveTaskLink', url })
      expect(get(await resolve('https://app.asana.com/0/300/600/f'), 'taskRef').value).toEqual(active)
      expect(get(await resolve('https://app.asana.com/1/100/project/300/task/600?focus=true'), 'taskRef').value).toEqual(active)
      expect(await resolve('https://app.asana.com.example.invalid/1/100/task/600')).toMatchObject({ kind: 'error' })
      expect(asanaTaskIdFromUrl('https://app.asana.com/1/100/project/300/list')).toBeNull()
      const details = get(await service.command({ action: 'task', ref: active }), 'task').value
      expect(details.acceptanceCriteria).toBe('- Verify both paths.')
      expect(details.description).toContain('Coordinate the deployment.')
      expect(get(await service.command({ action: 'subtasks', ref: active }), 'subtasks').value).toEqual([
        { gid: child.id, name: 'Review recovery checks' }
      ])
      expect((await service.command({ action: 'task', ref: { ...active, scope: secondWorkspace.gid } })).kind).toBe('error')
      expect((await service.command({ action: 'openTask', ref: active })).kind).toBe('done')
      expect(open).toHaveBeenLastCalledWith('https://app.asana.com/0/300/600')

      const flow = get(await service.command({ action: 'workflow', ref: active, project: project.gid }), 'workflow').value
      expect(flow.sections).toContainEqual(nextSection)
      expect(flow.fields).toEqual([expect.objectContaining({ name: 'Delivery phase', options: expect.arrayContaining([statusNext]) })])
      expect(JSON.stringify(flow)).not.toContain(disabledOption.name)
      const command = (update: Extract<Parameters<typeof service.command>[0], { action: 'update' }>['update']) =>
        service.command({ action: 'update', ref: active, update })
      expect((await command({ kind: 'field', project: project.gid, field: statusField.gid, values: [disabledOption.gid] })).kind).toBe('error')
      const changed = get(await command({ kind: 'field', project: project.gid, field: statusField.gid, values: [statusNext.gid] }), 'task').value
      expect(changed.fields[0].values).toEqual([statusNext])
      expect(api.calls.findLast(({ method }) => method === 'PUT')?.data).toEqual({ custom_fields: { [statusField.gid]: statusNext.gid } })

      get(await command({ kind: 'section', project: project.gid, value: nextSection.gid }), 'task')
      expect(api.calls.findLast(({ method }) => method === 'POST')?.data).toEqual({ task: active.id })
      expect(get(await command({ kind: 'due', value: '2026-12-07' }), 'task').value.dueOn).toBe('2026-12-07')
      expect(get(await command({ kind: 'completed', value: true }), 'task').value.completed).toBe(true)
      expect(store.tasks().some(({ ref }) => ref.id === active.id)).toBe(false)
      expect(get(await command({ kind: 'completed', value: false }), 'task').value.completed).toBe(false)
      expect(get(await service.command({ action: 'assignees', ref: active }), 'assignees').value).toEqual([user, otherUser])
      get(await service.command({ action: 'comment', ref: active, text: 'Explicit fixture update.' }), 'done')
      expect(get(await service.command({ action: 'comments', ref: active }), 'comments').value.map(({ text }) => text))
        .toEqual(['Synthetic review comment.', 'Explicit fixture update.'])
      expect(store.tasks().find(({ ref }) => ref.id === active.id)).toMatchObject({ dueOn: '2026-12-07', completed: false })
      expect(get(await command({ kind: 'assignee', value: otherUser.gid }), 'task').value.assignee).toEqual(otherUser)
      expect(store.tasks().some(({ ref }) => ref.id === active.id)).toBe(false)

      get(await service.command({ action: 'clear' }), 'connection')
      expect(store.tasks()).toEqual([])
      expect((await vault.read())?.accountId).toBe(user.gid)
      get(await service.command({ action: 'disconnect' }), 'connection')
      expect(await vault.read()).toBeNull()
      expect(store.get().account).toBeNull()
    } finally {
      service.close()
    }
  })

  it('removes completed rows when upgrading the existing Asana cache', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'workbench-asana-migration-'))
    const path = join(dir, 'asana.sqlite')
    try {
      const newStore = openAsanaStore(path)
      const account = { user, workspaces: [workspace], selected: [workspace.gid], lastSync: null, syncError: null }
      newStore.configure(newStore.get().revision, account)
      newStore.close()
      const legacy = new DatabaseSync(path)
      try {
        legacy.exec('PRAGMA user_version = 1')
        const insert = legacy.prepare('INSERT INTO assigned_tasks VALUES (?,?,?)')
        for (const [id, completed] of [['789', false], ['790', true]] as const) {
          const ref = { scope: workspace.gid, id }
          insert.run(ref.scope, ref.id, JSON.stringify({ ref, title: 'Fixture task', project: null, status: null, dueOn: null, completed }))
        }
      } finally {
        legacy.close()
      }
      const upgraded = openAsanaStore(path)
      try {
        expect(upgraded.get().account).toEqual(account)
        expect(upgraded.tasks().map(({ ref }) => ref.id)).toEqual(['789'])
      } finally {
        upgraded.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not retry writes if Asana did not confirm them', async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('synthetic network failure'))
    const client = asanaHttp(request).using(fixtureToken)
    await expect(client.write('tasks/600/stories', 'POST', { text: 'fixture' })).rejects.toThrow('Check the task')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('cannot publish an old refresh after a task change or disconnect', () => {
    const store = openAsanaStore(':memory:')
    const account = { user, workspaces: [workspace], selected: [workspace.gid], lastSync: null, syncError: null }
    const cached = { ref: active, title: 'Test revision', project: null, status: null, dueOn: null, completed: false }
    try {
      expect(store.configure(store.get().revision, account)).toBe(true)
      const original = store.get().revision
      store.reconcile(original, { ...cached, completed: true }, true)
      expect(store.refresh(original, account, [cached])).toBe(false)
      expect(store.tasks()).toEqual([])
      const revision = store.get().revision
      expect(store.configure(revision, null)).toBe(true)
      expect(store.refresh(revision, account, [cached])).toBe(false)
      expect(store.tasks()).toEqual([])
    } finally {
      store.close()
    }
  })
})
