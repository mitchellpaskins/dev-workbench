import { appendFile, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { openWorkItems } from '../src/main/database/work-items'
import { codexDesktop } from '../src/main/integrations/codex/desktop'
import { localCodexFiles } from '../src/main/integrations/codex/local'
import { demoWorkItems } from '../src/main/integrations/demo'
import { codexHandoffRequest } from '../src/shared/ipc'
import { findVariables, promptContext, resolvePrompt } from '../src/shared/prompt-context'
import { createCodexFixture, savedText, threadId, threadTitle, timestamp } from './fixtures/codex'

describe('prompt library', () => {
  it('migrates and seeds exactly once, then preserves ordering, user edits and deletions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'workbench-prompts-'))
    const file = join(directory, 'workbench.sqlite')
    try {
      const first = openWorkItems(file)
      first.save(demoWorkItems[0])
      first.updatePreferences({ theme: 'dark' })
      first.close()
      const previousVersion = new DatabaseSync(file)
      previousVersion.exec('DROP TRIGGER move_work_item_checklist_to_asana; DROP TRIGGER remove_work_item_checklist; DROP TABLE checklist_items; DROP TRIGGER remove_work_item_organisation; DROP TABLE organisation_entries; DROP TABLE organisation_sections; DROP TABLE codex_watches; DROP TABLE prompt_templates; ALTER TABLE preferences DROP COLUMN codexReadLocal; PRAGMA user_version = 2')
      previousVersion.close()

      const store = openWorkItems(file)
      try {
        const starters = store.prompts.list()
        expect(starters).toHaveLength(12)
        expect(store.list()).toEqual([demoWorkItems[0]])
        expect(store.readPreferences()).toMatchObject({ theme: 'dark', codexReadLocal: false })
        expect(starters.filter((template) => template.favorite)).toHaveLength(4)
        const draft = {
          name: 'Custom', category: 'Test', description: 'Description', body: '{{workItem.title}} / {{ workItem.title }}',
          favorite: false, preview: true, submission: 'draft' as const, roles: []
        }
        const template = store.prompts.save(draft)!
        expect(template.variables).toEqual(['workItem.title'])
        expect(store.prompts.move(template.id, 'up')).toBe(true)
        const updated = store.prompts.save({ ...draft, body: '{{repository.path}}' }, template)!
        expect(updated).toMatchObject({ id: template.id, createdAt: template.createdAt, order: 11, variables: ['repository.path'] })
        expect(store.prompts.save(draft, template)).toBeNull()
        expect(store.prompts.remove(starters[0])).toBe(true)
      } finally {
        store.close()
      }
      const reopened = openWorkItems(file)
      try {
        const templates = reopened.prompts.list()
        expect(templates).toHaveLength(12)
        expect(templates.at(-2)).toMatchObject({ name: 'Custom', body: '{{repository.path}}' })
        expect(templates.some(({ name }) => name === 'Investigate this ticket')).toBe(false)
      } finally {
        reopened.close()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('resolves known data once and preserves missing and unavailable context', () => {
    const item = { ...demoWorkItems[0], notes: 'Check {{ticket.url}} literally.' }
    const result = resolvePrompt('{{ workItem.notes }}\n{{ticket.status}}\n{{todoist.openTasks}}\n{{__proto__}}',
      promptContext(item)
    )
    expect(result).toEqual({
      text: 'Check {{ticket.url}} literally.\n{{ticket.status}}\n{{todoist.openTasks}}\n{{__proto__}}',
      missing: ['ticket.status', 'todoist.openTasks', '__proto__']
    })
    expect(findVariables('{{ a }} {{a}} {b}')).toEqual(['a'])
  })
})

describe('Codex desktop integration', () => {
  it('opens only canonical existing or new-draft destinations and validates workspace paths', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'workbench-handoff-'))
    try {
      const open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
      const desktop = codexDesktop(temp, () => true, open)
      expect(codexHandoffRequest.safeParse([{ kind: 'existing', id: 'new?prompt=leak' }]).success).toBe(false)
      expect(codexHandoffRequest.safeParse([{ kind: 'existing', id: threadId, prompt: 'unwanted text' }]).success).toBe(false)
      expect(await desktop.handoff({ kind: 'existing', id: threadId })).toBe('opened')
      expect(open).toHaveBeenLastCalledWith('codex://threads/' + threadId)
      const prompt = 'one + two & three\n#four'
      expect(await desktop.handoff({ kind: 'new-draft', prompt, path: temp })).toBe('opened')
      const url = new URL(open.mock.lastCall![0])
      expect([url.protocol, url.hostname, url.pathname]).toEqual(['codex:', 'threads', '/new'])
      expect(url.searchParams.get('prompt')).toBe(prompt)
      expect(url.searchParams.get('path')).toBe(temp)
      expect(await desktop.handoff({ kind: 'new-draft', prompt, path: 'relative' })).toBe('invalid-path')
      expect(open).toHaveBeenCalledTimes(2)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })

  it('reads compatible local metadata and recent user/assistant text without changed files or tool output', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'workbench-codex-files-'))
    try {
      const { rollout, day, content } = await createCodexFixture(temp)
      const otherId = '0196893b-d991-741e-96bf-a95291bb9d69'
      const misleading = join(temp, 'separate.jsonl')
      await writeFile(misleading, content.replaceAll(threadId, otherId))
      await symlink(misleading, join(day, 'rollout-symlink-' + otherId + '.jsonl'))
      const observer = localCodexFiles(temp)
      const desktop = codexDesktop(temp, () => false, async () => { throw new Error('Must remain local') })
      expect((await desktop.adapter(false).list()).items).toEqual([])
      expect(desktop.adapter(false).history).toBeUndefined()
      expect(await observer.list()).toEqual([expect.objectContaining({
        ref: { scope: 'local', id: threadId }, title: threadTitle, cwd: '/fixture/checkout',
        git: { branch: 'feature/retries', sha: 'fixture-commit', originUrl: 'https://example.invalid/checkout' },
        execution: { status: 'unknown', evidence: 'unavailable' }
      })])
      const history = await observer.history(threadId)
      expect(history?.messages.map(({ role, text }) => [role, text])).toEqual([
        ['user', 'Investigate a duplicate retry.'], ['assistant', 'The duplicate came from a stale retry token.']
      ])
      expect(await readFile(rollout, 'utf8')).toBe(content)
      const next = JSON.stringify(savedText('UserMessage', 'partial-append', 'The next saved message.'))
      await appendFile(rollout, next)
      expect(await observer.history(threadId)).toEqual({ messages: history?.messages, partial: true })
      await appendFile(rollout, '\n')
      expect((await observer.history(threadId))?.messages.at(-1)?.text).toBe('The next saved message.')
      await appendFile(rollout, JSON.stringify({ timestamp, type: 'event_msg', payload: { type: 'thread_rolled_back' } }) + '\n')
      expect(await observer.history(threadId)).toBeNull()
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
})
