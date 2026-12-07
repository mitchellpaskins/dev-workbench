import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import type { CodexLiveAction, LiveChat } from '../../src/shared/codex-live'
import { threadId } from '../fixtures/codex'

test('switches between two linked live chats and responds to the right approval', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-live-ui-'))
  const secondId = '0196893b-d991-741e-96bf-a95291bb9d79'
  const item = {
    ...demoWorkItems[1],
    asana: { scope: '1000', id: '1002' },
    repository: null,
    conversations: [{ scope: 'local', id: threadId, role: 'review' as const }]
  }
  let application: ElectronApplication | undefined
  try {
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    try { store.save(item) } finally { store.close() }
    application = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`],
      env: { ...process.env, CODEX_HOME: join(profile, 'codex'), WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:4500' }
    })
    const page = await application.firstWindow()
    page.setDefaultTimeout(6000)
    await application.evaluate(({ ipcMain }, { item, firstId, secondId, database }) => {
      const queuedId = '0196893b-d991-741e-96bf-a95291bb9d80'
      const calls: CodexLiveAction[] = []
      Reflect.set(globalThis, 'liveCalls', calls)
      const subscribed = new Map<string, LiveChat>()
      const unread = new Set<string>()
      Reflect.set(globalThis, 'publishBackgroundReply', (id: string) => {
        const chat = subscribed.get(id)
        if (!chat) throw new Error('Unknown fixture chat')
        chat.items.push({ id: 'background-reply', kind: 'assistant', title: 'Codex', text: 'Arrived while another tab was open.' })
        chat.revision++
        unread.add(id)
      })
      for (const id of [firstId, secondId]) {
        subscribed.set(id, {
          id, revision: 1, ready: true, connected: true, name: null, cwd: null,
          running: false, activeTurnId: null, attention: false, approvals: [], items: [],
          hasOlder: false, historyUnavailable: false, notice: null
        })
      }
      ipcMain.removeHandler('workbench:codex-live')
      ipcMain.handle('workbench:codex-live', (_event, request: CodexLiveAction) => {
        calls.push(request)
        if (request.action === 'statuses') {
          return { status: 'statuses', chats: [...subscribed.values()].map(({ id, running, attention }) =>
            ({ id, running, attention, unread: unread.has(id), failed: false })) }
        }
        if (request.action === 'create') {
          const { DatabaseSync } = process.getBuiltinModule('node:sqlite')!
          const store = new DatabaseSync(database)
          const updated = {
            ...item, updatedAt: new Date().toISOString(),
            conversations: [...item.conversations, { scope: 'local', id: secondId, role: 'implementation' }]
          }
          try {
            store.prepare('UPDATE work_items SET document = ?, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(updated), updated.updatedAt, item.id)
          } finally { store.close() }
          return { status: 'created', id: secondId, item: updated }
        }
        if (!('id' in request)) return { status: 'unavailable' }
        const chat = subscribed.get(request.id)
        if (!chat) return { status: 'not-found' }
        if (request.action === 'models') return { status: 'models', models: [{
          model: 'codex-fixture', displayName: 'Codex Fixture', defaultEffort: 'medium',
          isDefault: true, supportsImages: false, efforts: [{ value: 'high', description: 'More reasoning' }]
        }] }
        if (request.action === 'read' || request.action === 'open') {
          unread.delete(request.id)
          return { status: 'chat', chat }
        }
        if (request.action === 'queue' && request.turnId === chat.activeTurnId) {
          chat.queue = { id: queuedId, state: 'queued', editing: false, text: request.text, detail: null, images: [] }
          chat.revision++
          return { status: 'queued' }
        }
        if (chat.queue && 'queueId' in request && request.queueId === chat.queue.id) {
          if (request.action === 'edit-queue-start') chat.queue.editing = true
          else if (request.action === 'edit-queued') {
            chat.queue.text = request.text
            chat.queue.editing = false
          } else if (request.action === 'cancel-queued') chat.queue = null
          chat.revision++
          return { status: 'ok' }
        }
        if (request.action === 'send') {
          chat.items.push({ id: 'user', kind: 'user', title: 'You', text: request.text })
          chat.revision++
          chat.running = true
          chat.activeTurnId = 'active-turn'
          setTimeout(() => {
            chat.items.push({ id: 'reply', kind: 'assistant', title: 'Codex', text: 'Streamed reply from ' + request.id })
            if (request.id === secondId) {
              chat.attention = true
              chat.approvals = [{
                kind: 'approval', id: 80, title: 'Command approval', detail: 'echo fixture',
                decisions: ['accept', 'decline']
              }]
            }
            chat.revision++
          }, 450)
          return { status: 'sent', turnId: 'active-turn' }
        }
        if (request.action === 'approve' && request.id === secondId && request.requestId === 80) {
          chat.approvals = []
          chat.attention = false
          chat.running = false
          chat.activeTurnId = null
          chat.revision++
          return { status: 'ok' }
        }
        return { status: 'conflict' }
      })
    }, { item, firstId: threadId, secondId, database: join(profile, 'workbench.sqlite') })
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    await inspector.getByRole('button', { name: 'New Codex chat' }).click()
    const chat = page.getByRole('region', { name: 'Live Codex chat' })
    await chat.getByRole('combobox', { name: 'Model', exact: true }).selectOption('codex-fixture')
    await chat.getByRole('combobox', { name: 'Reasoning effort', exact: true }).selectOption('high')
    const composer = chat.getByLabel('Message Codex')
    await expect(composer).toHaveValue('Asana task ID: 1002\n\n')
    await composer.fill((await composer.inputValue()) + 'Start the implementation.')
    await composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await composer.press('Shift+Enter')
    await page.keyboard.insertText('Use the existing flow.')
    await expect(composer).toHaveValue('Asana task ID: 1002\n\nStart the implementation.\nUse the existing flow.')
    await composer.press('Enter')
    await expect(chat.getByText('Streamed reply from ' + secondId)).toBeVisible()
    await expect(chat.getByText('echo fixture')).toBeVisible()
    await chat.getByRole('combobox', { name: 'Chat', exact: true }).selectOption(threadId)
    await expect(composer).toHaveValue('')
    await chat.getByLabel('Message Codex').fill('Review the ticket.')
    await chat.getByRole('button', { name: 'Send message' }).click()
    await expect(chat.getByText('Streamed reply from ' + threadId)).toBeVisible()
    await expect(chat.getByText('echo fixture')).toHaveCount(0)
    await chat.getByLabel('Message Codex').fill('Afterward, write a summary.')
    await chat.getByRole('button', { name: 'Queue for next turn' }).click()
    const queue = chat.getByRole('region', { name: 'Queued follow-up' })
    await expect(queue).toContainText('Waiting for the current turn')
    await expect(queue).toContainText('Afterward, write a summary.')
    await expect(chat.getByLabel('Message Codex')).toHaveValue('')
    await queue.getByRole('button', { name: 'Edit queued message' }).click()
    await expect(queue).toContainText('On hold while editing')
    await queue.getByRole('textbox', { name: 'Queued message' }).fill('Afterward, write a short summary.')
    await queue.getByRole('button', { name: 'Save queued message' }).click()
    await expect(queue).toContainText('Afterward, write a short summary.')
    await chat.getByLabel('Message Codex').fill('Draft held while I navigate.')
    const selectedTab = page.getByRole('tab', { selected: true })
    await page.getByRole('navigation').getByRole('button', { name: 'Codex conversations' }).click()
    await expect(chat).toHaveCount(0)
    const catalogue = page.getByRole('region', { name: 'Conversation catalogue' })
    const listed = catalogue.getByRole('region', { name: 'Live chats' }).getByTitle(threadId)
    await expect(listed).toBeVisible()
    await application.evaluate((_electron, id) => Reflect.get(globalThis, 'publishBackgroundReply')(id), threadId)
    await expect(listed).toContainText('Unread response')
    await page.getByRole('button', { name: 'Go back' }).click()
    await expect(chat.getByText('Arrived while another tab was open.')).toBeVisible()
    await expect(chat.getByLabel('Message Codex')).toHaveValue('Draft held while I navigate.')
    await expect(queue).toContainText('Afterward, write a short summary.')
    await page.getByRole('button', { name: 'Go forward' }).click()
    await catalogue.getByRole('region', { name: 'Live chats' }).getByTitle(threadId).click()
    await expect(selectedTab).toHaveAttribute('id', `tab-codex:${threadId}`)
    await expect(page.locator(`[id="tab-codex:${threadId}"]`)).toHaveCount(1)
    await expect(chat.getByLabel('Message Codex')).toHaveValue('Draft held while I navigate.')
    await chat.getByRole('combobox', { name: 'Chat', exact: true }).selectOption(secondId)
    await expect(queue).toHaveCount(0)
    await chat.getByRole('button', { name: 'Decline', exact: true }).click()
    await expect(chat.getByText('echo fixture')).toHaveCount(0)
    await expect(chat.getByRole('status')).toHaveText('Ready')
    await chat.getByRole('combobox', { name: 'Chat', exact: true }).selectOption(threadId)
    await expect(queue).toContainText('Afterward, write a short summary.')
    await queue.getByRole('button', { name: 'Remove from queue' }).click()
    await expect(queue).toHaveCount(0)
    await chat.getByRole('button', { name: 'Close chat' }).click()
    await expect(inspector.getByRole('button', { name: 'Open live chat' })).toHaveCount(2)
    const mutations = await application.evaluate(() => (Reflect.get(globalThis, 'liveCalls') as CodexLiveAction[])
      .filter(({ action }) => ['create', 'send', 'approve', 'queue', 'edit-queue-start', 'edit-queued', 'cancel-queued'].includes(action)))
    expect(mutations).toEqual([
      { action: 'create', work: { id: item.id, updatedAt: item.updatedAt } },
      { action: 'send', id: secondId, text: 'Asana task ID: 1002\n\nStart the implementation.\nUse the existing flow.', model: 'codex-fixture', effort: 'high' },
      { action: 'send', id: threadId, text: 'Review the ticket.' },
      { action: 'queue', id: threadId, turnId: 'active-turn', text: 'Afterward, write a summary.' },
      { action: 'edit-queue-start', id: threadId, queueId: '0196893b-d991-741e-96bf-a95291bb9d80' },
      { action: 'edit-queued', id: threadId, queueId: '0196893b-d991-741e-96bf-a95291bb9d80', text: 'Afterward, write a short summary.' },
      { action: 'approve', id: secondId, requestId: 80, decision: 'decline' },
      { action: 'cancel-queued', id: threadId, queueId: '0196893b-d991-741e-96bf-a95291bb9d80' }
    ])
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
