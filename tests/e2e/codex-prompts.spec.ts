import { appendFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import { createCodexFixture, savedResult, threadId, threadTitle, turnId } from '../fixtures/codex'

test('opts in to local Codex discovery, reads saved text, links a role and opts out', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-codex-ui-'))
  let application: ElectronApplication | undefined
  try {
    const codexHome = join(profile, 'codex-fixture')
    await createCodexFixture(codexHome)
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      store.save(demoWorkItems[1])
    } finally {
      store.close()
    }
    application = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`], env: { ...process.env, CODEX_HOME: codexHome }
    })
    const page = await application.firstWindow()
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    await expect(page.getByText('Enable local discovery to browse saved Codex conversations.')).toBeVisible()
    expect(await page.evaluate((id) => window.workbench.codexHistory(id), threadId)).toBeNull()
    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.getByRole('button', { name: 'Enable local discovery' }).click()
    await expect(page.getByText('Local Codex discovery enabled.')).toBeVisible()
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    const catalogue = page.getByRole('region', { name: 'Conversation catalogue' })
    await expect(catalogue.getByRole('button', { name: new RegExp(threadTitle) })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search conversations' }).fill('feature/retries')
    const detail = page.getByRole('region', { name: 'Conversation details' })
    await expect(detail.getByText('Live status unknown', { exact: false })).toBeVisible()
    await detail.getByRole('button', { name: 'Read history' }).click()
    await expect(detail.getByText('Investigate a duplicate retry.')).toBeVisible()
    await expect(detail.getByText('The duplicate came from a stale retry token.')).toBeVisible()
    await expect(detail.getByText('Exclude fixture command output')).toHaveCount(0)
    await detail.getByRole('combobox', { name: /^Work item/ }).selectOption({ label: demoWorkItems[1].title })
    await detail.getByLabel('Conversation role').selectOption('review')
    await detail.getByRole('button', { name: 'Link conversation' }).click()
    await expect(detail.getByRole('button', { name: 'Already linked' })).toBeDisabled()
    await detail.getByLabel('Priority', { exact: true }).selectOption('high')
    await expect(catalogue.getByRole('button', { name: /High priority/ })).toBeVisible()
    await detail.getByRole('button', { name: 'Archive in Workbench' }).click()
    await expect(catalogue.getByRole('button', { name: new RegExp(threadTitle) })).toHaveCount(0)
    expect((await page.evaluate(() => window.workbench.overview())).codex.conversations[0]?.ref.id).toBe(threadId)
    await page.getByRole('navigation').getByRole('button', { name: /^Archive/ }).click()
    await page.getByRole('button', { name: 'Restore ' + threadTitle }).click()
    await expect(page.getByText('No archived items yet.')).toBeVisible()

    await page.getByRole('button', { name: /Work items/ }).click()
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    await expect(inspector.getByText(threadTitle)).toBeVisible()
    await expect(inspector.getByText('review · unknown')).toBeVisible()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Disable local discovery' }).click()
    await expect(page.getByText('Local Codex discovery disabled.')).toBeVisible()
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    await expect(catalogue.getByRole('button', { name: new RegExp(threadTitle) })).toHaveCount(0)
    await page.getByRole('button', { name: /Work items/ }).click()
    await expect(inspector.getByText(threadId)).toBeVisible()
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('manages templates and hands off only the explicitly selected Codex destination', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-prompts-ui-'))
  let application: ElectronApplication | undefined
  try {
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      store.save({
        ...demoWorkItems[1], repository: { path: profile, branches: ['main'] },
        conversations: [{ scope: 'local', id: threadId, role: 'review' }]
      })
      store.save({ ...demoWorkItems[0], asana: null, conversations: [],
        updatedAt: '2025-01-01T00:00:00.000Z', repository: null })
    } finally {
      store.close()
    }
    application = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`], env: {
        ...process.env, CODEX_HOME: join(profile, 'empty-codex'), WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:4500'
      }
    })
    const page = await application.firstWindow()
    const handler = await application.evaluate(({ app }) => app.getApplicationNameForProtocol('codex://threads/new'))
    const initialHandoff = await page.evaluate(async () => (await window.workbench.overview()).codex.capabilities.newDraft)
    expect(initialHandoff).toBe(handler ? 'available' : 'unavailable')

    await application.evaluate(({ app, shell, clipboard, ipcMain }) => {
      const fixture = app as typeof app & { workbenchLinks?: string[] }
      fixture.workbenchLinks = []
      app.getApplicationNameForProtocol = () => 'Synthetic Desktop handler'
      shell.openExternal = async (url) => { fixture.workbenchLinks?.push(url) }
      clipboard.writeText = (text) => { Reflect.set(globalThis, 'workbenchCopiedDraft', text) }
      const prompts: { id: string; text: string }[] = []
      Reflect.set(globalThis, 'workbenchSentPrompts', prompts)
      ipcMain.removeHandler('workbench:codex-send')
      ipcMain.handle('workbench:codex-send', (_event, input: { id: string; text: string }) => {
        prompts.push(input)
        return prompts.length === 1 ? { status: 'busy' } : { status: 'sent', turnId: 'fixture-turn' }
      })
    })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Enable local discovery' }).click()
    await expect(page.getByText('Local Codex discovery enabled.')).toBeVisible()
    await page.getByRole('button', { name: 'Prompt library', exact: true }).click()
    const list = page.getByRole('region', { name: 'Templates' })
    const editor = page.getByRole('form', { name: 'Template editor' })
    await expect(list.getByRole('listitem')).toHaveCount(12)
    await list.getByRole('button', { name: 'New template' }).click()
    await editor.getByLabel('Name').fill('Audit checkout')
    await editor.getByLabel('Category').fill('Investigation')
    await editor.getByLabel('Prompt body').fill('Inspect {{workItem.title}} on {{repository.branch}}. Read {{ticket.description}} first.')
    await editor.getByLabel('Show in favourites').check()
    await editor.getByLabel('Show preview by default').uncheck()
    await editor.getByLabel('Submission preference').selectOption('immediate')
    await editor.getByRole('button', { name: 'Save template' }).click()
    await expect(list.getByRole('button', { name: /Audit checkout/ })).toBeVisible()
    await editor.getByRole('button', { name: 'Duplicate' }).click()
    await expect(editor.getByLabel('Name')).toHaveValue('Audit checkout (copy)')
    await editor.getByRole('button', { name: 'Move up' }).click()
    await expect(list.getByRole('listitem').last().locator('span').first()).toHaveText('Audit checkout')
    await expect(editor.getByText('Order saved.')).toBeVisible()
    await editor.getByRole('button', { name: 'Delete template' }).click()
    await editor.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(list.getByRole('button', { name: /Audit checkout \(copy\)/ })).toHaveCount(0)
    await list.getByRole('searchbox').fill('Investigation')
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await list.getByRole('button', { name: /Audit checkout/ }).click()
    await editor.getByRole('button', { name: 'Use template' }).click()
    const libraryComposer = page.getByRole('dialog', { name: 'Audit checkout' })
    await libraryComposer.getByRole('button', { name: 'Show draft' }).click()
    await expect(libraryComposer.getByLabel('Prompt draft')).toHaveValue(/{{workItem.title}}/)
    await libraryComposer.getByLabel('Work item context').selectOption(demoWorkItems[1].id)
    await expect(libraryComposer.getByLabel('Prompt draft')).toHaveValue(
      'Inspect ' + demoWorkItems[1].title + ' on main. Read {{ticket.description}} first.'
    )
    await expect(libraryComposer.getByLabel('Destination').locator('option:checked')).toHaveText(threadId + ' · review')
    await expect(libraryComposer.getByRole('button', { name: 'Send to Codex' })).toBeDisabled()
    await libraryComposer.getByLabel('Prompt template').selectOption({ label: 'Continue from where you left off' })
    const selectedPrompt = page.getByRole('dialog', { name: 'Continue from where you left off' })
    const send = selectedPrompt.getByRole('button', { name: 'Send to Codex' })
    const text = 'Continue from where you left off. Review the last verified state and complete the next agreed step.'
    await expect(selectedPrompt.getByLabel('Prompt draft')).toHaveValue(text)
    await expect(send).toBeEnabled()
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchSentPrompts'))).toEqual([])
    await send.click()
    await expect(selectedPrompt.getByRole('alert')).toHaveText(/working on a turn/)
    await send.click()
    await expect(selectedPrompt.getByRole('status')).toHaveText(/Sent to Codex/)
    await expect(send).toBeDisabled()
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchSentPrompts'))).toEqual([
      { id: threadId, text }, { id: threadId, text }
    ])
    await selectedPrompt.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: /Work items/ }).click()
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    const chat = inspector.getByRole('group', { name: 'Prompts for ' + threadId })
    await expect(inspector.getByRole('button', { name: 'Ingest', exact: true })).toHaveCount(0)
    await expect(inspector.getByRole('button', { name: 'Audit checkout' })).toHaveCount(0)
    await chat.getByRole('button', { name: 'Choose a prompt' }).click()
    const picker = page.getByRole('dialog', { name: 'Prepare a Codex prompt' })
    await picker.getByLabel('Prompt template').selectOption({ label: 'Prepare a handover' })
    const handover = page.getByRole('dialog', { name: 'Prepare a handover' })
    await expect(handover.getByLabel('Prompt draft')).toHaveValue(new RegExp(demoWorkItems[1].notes))
    await expect(handover.getByText('Chat · ' + threadId)).toBeVisible()
    await expect(handover.getByLabel('Destination')).toHaveCount(0)
    await handover.getByRole('button', { name: 'Send to Codex' }).click()
    await expect(handover.getByRole('status')).toHaveText(/Sent to Codex/)
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchSentPrompts').at(-1)?.id)).toBe(threadId)

    await handover.getByLabel('Prompt template').selectOption({ label: 'Audit checkout' })
    const composer = page.getByRole('dialog', { name: 'Audit checkout' })
    await expect(composer.getByLabel('Prompt draft')).toHaveValue(
      'Inspect ' + demoWorkItems[1].title + ' on main. Read {{ticket.description}} first.'
    )
    await composer.getByRole('button', { name: 'Copy draft' }).click()
    await expect(composer.getByText('Draft copied.')).toBeVisible()
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchCopiedDraft')))
      .toBe('Inspect ' + demoWorkItems[1].title + ' on main. Read {{ticket.description}} first.')
    await composer.getByRole('button', { name: 'Open selected conversation' }).click()
    await expect(composer.getByText('Opened in Codex Desktop.')).toBeVisible()
    await composer.getByRole('button', { name: 'Close' }).click()

    await chat.getByRole('button', { name: 'Deliberate and update' }).click()
    const update = page.getByRole('dialog', { name: 'Deliberate and update' })
    await expect(update.getByLabel('Prompt draft')).toHaveValue(/progress update for this work item/)
    await expect(update.getByLabel('Prompt template')).toHaveCount(0)
    await expect(update.getByText('Chat · ' + threadId)).toBeVisible()
    await update.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: 'Prompt library', exact: true }).click()
    await list.getByRole('button', { name: /Audit checkout/ }).click()
    await editor.getByRole('button', { name: 'Use template' }).click()
    await composer.getByLabel('Work item context').selectOption(demoWorkItems[1].id)
    await composer.getByLabel('Destination').selectOption('new')
    await expect(composer.getByRole('button', { name: 'Open new draft in Codex' })).toBeDisabled()
    await composer.getByRole('button', { name: 'Show draft' }).click()
    await composer.getByLabel('Prompt draft').fill('Inspect retries & tests.\nThen report findings.')
    await composer.getByRole('button', { name: 'Open new draft in Codex' }).click()
    await expect(composer.getByText('Draft handed to Codex Desktop for your review.')).toBeVisible()
    const calls = await application.evaluate(({ app }) => (app as typeof app & { workbenchLinks?: string[] }).workbenchLinks)
    expect(calls).toHaveLength(2)
    expect(calls?.[0]).toBe('codex://threads/' + threadId)
    const draft = new URL(calls![1])
    expect(draft.pathname).toBe('/new')
    expect(draft.searchParams.get('prompt')).toBe('Inspect retries & tests.\nThen report findings.')
    expect(draft.searchParams.get('path')).toBe(profile)
    await composer.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: /Work items/ }).click()
    await page.getByRole('region', { name: 'Work item list' }).getByRole('button', { name: /Harden checkout retry/ }).click()
    await expect(inspector.getByRole('button', { name: 'Ingest', exact: true })).toHaveCount(0)
    await expect(inspector.getByRole('button', { name: 'Choose a prompt' })).toHaveCount(0)
    await expect(inspector.getByRole('button', { name: 'Link Asana task' })).toBeDisabled()

    const newId = '0196893b-d991-741e-96bf-a95291bb9d79'
    const ticketLink = 'https://app.asana.com/1/100/task/600'
    await application.evaluate(({ ipcMain }, { filename, link, chatId }) => {
      ipcMain.removeHandler('workbench:asana')
      ipcMain.handle('workbench:asana', (_event, request: { action: string; url?: string }) =>
        request.action === 'resolveTaskLink' && request.url === link ? { kind: 'taskRef', value: { id: '600', scope: '100' } }
          : { kind: 'error', value: 'Fixture only resolves the task link.' })
      ipcMain.removeHandler('workbench:codex-ingest')
      ipcMain.handle('workbench:codex-ingest', (_event, request: { itemId: string; updatedAt: string; text: string }) => {
        Reflect.set(globalThis, 'workbenchIngestedText', request.text)
        const sqlite = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
        const store = new sqlite.DatabaseSync(filename)
        try {
          const row = store.prepare('SELECT document FROM work_items WHERE id = ? AND updated_at = ?').get(request.itemId, request.updatedAt)
          const item = JSON.parse(String(row?.document))
          item.conversations = [{ scope: 'local', id: chatId, role: 'investigation' }]
          item.updatedAt = new Date().toISOString()
          store.prepare('UPDATE work_items SET document = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(item), item.updatedAt, request.itemId)
          return { status: 'linked', item, delivery: 'sent' }
        } finally {
          store.close()
        }
      })
    }, { filename: join(profile, 'workbench.sqlite'), link: ticketLink, chatId: newId })
    await inspector.getByLabel('Asana task link').fill(ticketLink)
    await inspector.getByRole('button', { name: 'Link Asana task' }).click()
    await expect(inspector.getByText('100 / 600')).toBeVisible()
    await inspector.getByRole('button', { name: 'Ingest', exact: true }).click()
    const ingest = page.getByRole('dialog', { name: 'Ingest', exact: true })
    await expect(ingest.getByLabel('Prompt draft')).toHaveValue(/propose a checklist of jobs/)
    await ingest.getByRole('button', { name: 'Create and link chat' }).click()
    await expect(ingest.getByRole('status')).toHaveText('Chat linked. Codex started the intake turn.')
    await ingest.getByRole('button', { name: 'Close' }).click()
    await expect(inspector.getByRole('group', { name: 'Prompts for ' + newId })).toBeVisible()
    await expect(inspector.getByRole('button', { name: 'Ingest', exact: true })).toHaveCount(0)
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('watches saved results, alerts once and keeps the watch after restart', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-codex-watch-ui-'))
  const codexHome = join(profile, 'codex-fixture')
  const launch = () => electron.launch({
    args: ['.', `--user-data-dir=${profile}`], env: { ...process.env, CODEX_HOME: codexHome }
  })
  let application: ElectronApplication | undefined
  try {
    const { rollout } = await createCodexFixture(codexHome)
    await appendFile(rollout, JSON.stringify({
      type: 'event_msg', timestamp: new Date().toISOString(),
      payload: { type: 'task_started', turn_id: turnId, root_turn_id: turnId }
    }) + '\n')
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      store.updatePreferences({ codexReadLocal: true })
      store.save({ ...demoWorkItems[1], conversations: [{ scope: 'local', id: threadId }] })
      store.save({ ...demoWorkItems[0], updatedAt: '2025-01-01T00:00:00.000Z',
        conversations: [{ scope: 'local', id: threadId }] })
    } finally {
      store.close()
    }
    application = await launch()
    let page = await application.firstWindow()
    await application.evaluate(({ Notification }) => {
      const alerts: { title: string; body: string }[] = []
      Reflect.set(globalThis, 'workbenchFixtureAlerts', alerts)
      Notification.isSupported = () => true
      Notification.prototype.show = function (this: Electron.Notification) {
        alerts.push({ title: this.title, body: this.body })
      }
    })
    const nav = page.getByRole('navigation').getByRole('button', { name: /^Work items/ })
    await expect(nav.getByTitle('Pending')).toHaveCount(1)
    await expect(page.getByRole('region', { name: 'Work item list' }).locator('[data-work-activity="pending"]')).toHaveCount(2)
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    await inspector.getByRole('button', { name: 'View in Workbench' }).click()
    const detail = page.getByRole('region', { name: 'Conversation details' })
    await expect(detail.getByRole('button', { name: demoWorkItems[1].title })).toBeVisible()
    await detail.getByRole('button', { name: 'Watch results' }).click()
    await expect(detail.getByRole('button', { name: 'Stop watching' })).toBeVisible()

    await appendFile(rollout, JSON.stringify(savedResult('failed', new Date(Date.now() + 20).toISOString())) + '\n')
    await expect(detail.getByRole('button', { name: 'Mark as read' })).toBeVisible({ timeout: 12000 })
    await expect(detail.getByRole('region', { name: 'Saved turn result' }).getByText('Failed', { exact: true })).toBeVisible()
    await expect(nav.getByTitle('Needs attention')).toHaveCount(1)
    await expect(nav.getByTitle('Pending')).toHaveCount(0)
    await expect(nav.getByTitle('Unread response')).toHaveCount(0)
    await nav.click()
    const workList = page.getByRole('region', { name: 'Work item list' })
    await expect(workList.locator('[data-work-activity="attention"]')).toHaveCount(2)
    await page.getByRole('navigation').getByRole('button', { name: 'Needs Attention', exact: true }).click()
    const attention = page.getByRole('main').getByRole('region', { name: 'Needs Attention', exact: true })
    await expect(attention.getByText('Turn failed', { exact: true })).toHaveCount(1)
    await attention.getByRole('button', { name: 'Open saved chat', exact: true }).click()
    await expect(detail.getByRole('heading', { name: threadTitle, exact: true })).toBeVisible()
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchFixtureAlerts'))).toEqual([
      { title: 'Codex saved activity', body: 'A watched turn failed.' }
    ])
    if (process.platform === 'darwin') {
      expect(await application.evaluate(({ app }) => app.dock?.getBadge())).toBe('1')
    }

    const catalogue = page.getByRole('region', { name: 'Conversation catalogue' })
    await catalogue.getByRole('combobox', { name: /^Show/ }).selectOption('unread')
    await expect(catalogue.getByRole('button', { name: /Trace checkout retries.*New/ })).toBeVisible()
    await detail.getByRole('button', { name: 'Mark as read' }).click()
    await expect(catalogue.getByText('No matching conversations.')).toBeVisible()
    await expect(nav.getByTitle('Needs attention')).toHaveCount(0)
    if (process.platform === 'darwin') {
      expect(await application.evaluate(({ app }) => app.dock?.getBadge())).toBe('')
    }

    await catalogue.getByRole('combobox', { name: /^Show/ }).selectOption('all')
    await detail.getByRole('button', { name: 'Archive in Workbench' }).click()
    const archivedTurn = '0196893b-d991-741e-96bf-a95291bb9d71'
    await appendFile(rollout, JSON.stringify(savedResult('finished', new Date(Date.now() + 20).toISOString(), archivedTurn)) + '\n')
    await expect.poll(async () => {
      const result = await page.evaluate(() => window.workbench.codexTracking({ action: 'watches' }))
      return result.kind === 'watches' && result.value[0]?.result?.turnId
    }, { timeout: 12_000 }).toBe(archivedTurn)
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchFixtureAlerts'))).toHaveLength(1)
    if (process.platform === 'darwin') {
      expect(await application.evaluate(({ app }) => app.dock?.getBadge())).toBe('')
    }
    await page.getByRole('navigation').getByRole('button', { name: /^Archive/ }).click()
    await page.getByRole('button', { name: 'Restore ' + threadTitle }).click()
    await expect(nav.getByTitle('Unread response')).toHaveCount(1)
    await page.getByRole('navigation').getByRole('button', { name: /^Codex conversations/ }).click()
    await detail.getByRole('button', { name: 'Mark as read' }).click()
    await expect(detail.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)

    await application.close()
    application = await launch()
    page = await application.firstWindow()
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    const reopened = page.getByRole('region', { name: 'Conversation details' })
    await expect(reopened.getByRole('button', { name: 'Stop watching' })).toBeVisible()
    await expect(reopened.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
