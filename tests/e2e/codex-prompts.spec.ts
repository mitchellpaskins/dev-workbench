import { appendFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import { createCodexFixture, savedResult, threadId, threadTitle } from '../fixtures/codex'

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
    await page.getByRole('button', { name: 'Codex conversations' }).click()
    await expect(page.getByText('Enable local discovery to browse saved Codex conversations.')).toBeVisible()
    expect(await page.evaluate((id) => window.workbench.codexHistory(id), threadId)).toBeNull()
    await page.getByRole('button', { name: 'Open settings' }).click()
    await page.getByRole('button', { name: 'Enable local discovery' }).click()
    await expect(page.getByText('Local Codex discovery enabled.')).toBeVisible()
    await page.getByRole('button', { name: 'Codex conversations' }).click()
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
    await page.getByRole('button', { name: 'Codex conversations' }).click()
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
    } finally {
      store.close()
    }
    application = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`], env: { ...process.env, CODEX_HOME: join(profile, 'empty-codex') }
    })
    const page = await application.firstWindow()
    const handler = await application.evaluate(({ app }) => app.getApplicationNameForProtocol('codex://threads/new'))
    const initialHandoff = await page.evaluate(async () => (await window.workbench.overview()).codex.capabilities.newDraft)
    expect(initialHandoff).toBe(handler ? 'available' : 'unavailable')

    await application.evaluate(({ app, shell, clipboard }) => {
      const fixture = app as typeof app & { workbenchLinks?: string[] }
      fixture.workbenchLinks = []
      app.getApplicationNameForProtocol = () => 'Synthetic Desktop handler'
      shell.openExternal = async (url) => { fixture.workbenchLinks?.push(url) }
      clipboard.writeText = (text) => { Reflect.set(globalThis, 'workbenchCopiedDraft', text) }
    })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Enable local discovery' }).click()
    await expect(page.getByText('Local Codex discovery enabled.')).toBeVisible()
    await page.getByRole('button', { name: 'Prompt library' }).click()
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

    await page.getByRole('button', { name: /Work items/ }).click()
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    await inspector.getByRole('button', { name: 'Audit checkout' }).click()
    const composer = page.getByRole('dialog', { name: 'Audit checkout' })
    await expect(composer.getByLabel('Destination').locator('option:checked')).toHaveText(threadId + ' · review')
    await expect(composer.getByRole('button', { name: 'Open new draft in Codex' })).toHaveCount(0)
    await expect(composer.getByLabel('Prompt draft')).toHaveCount(0)
    await composer.getByRole('button', { name: 'Show draft' }).click()
    await expect(composer.getByLabel('Prompt draft')).toHaveValue(
      'Inspect ' + demoWorkItems[1].title + ' on main. Read {{ticket.description}} first.'
    )
    await composer.getByRole('button', { name: 'Copy draft' }).click()
    await expect(composer.getByText('Draft copied.')).toBeVisible()
    expect(await application.evaluate(() => Reflect.get(globalThis, 'workbenchCopiedDraft')))
      .toBe('Inspect ' + demoWorkItems[1].title + ' on main. Read {{ticket.description}} first.')
    await composer.getByRole('button', { name: 'Open selected conversation' }).click()
    await expect(composer.getByText('Opened in Codex Desktop.')).toBeVisible()

    await composer.getByLabel('Destination').selectOption('new')
    await expect(composer.getByRole('button', { name: 'Open new draft in Codex' })).toBeDisabled()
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
    await inspector.getByRole('button', { name: 'Browse prompts' }).click()
    await inspector.getByRole('searchbox', { name: 'Search all prompts' }).fill('handover')
    await inspector.getByRole('button', { name: /Prepare a handover/ }).click()
    await expect(page.getByRole('dialog', { name: 'Prepare a handover' }).getByLabel('Prompt draft'))
      .toHaveValue(new RegExp(demoWorkItems[1].notes))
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
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      store.updatePreferences({ codexReadLocal: true })
      store.save({ ...demoWorkItems[1], conversations: [{ scope: 'local', id: threadId }] })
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
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    await inspector.getByRole('button', { name: 'View in Workbench' }).click()
    const detail = page.getByRole('region', { name: 'Conversation details' })
    await expect(detail.getByRole('button', { name: demoWorkItems[1].title })).toBeVisible()
    await detail.getByRole('button', { name: 'Watch results' }).click()
    await expect(detail.getByRole('button', { name: 'Stop watching' })).toBeVisible()

    await appendFile(rollout, JSON.stringify(savedResult('failed', new Date(Date.now() + 20).toISOString())) + '\n')
    await expect(detail.getByRole('button', { name: 'Mark as read' })).toBeVisible({ timeout: 12000 })
    await expect(detail.getByRole('region', { name: 'Saved turn result' }).getByText('Failed', { exact: true })).toBeVisible()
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
    await page.getByRole('navigation').getByRole('button', { name: /^Codex conversations/ }).click()
    await detail.getByRole('button', { name: 'Mark as read' }).click()
    await expect(detail.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)

    await application.close()
    application = await launch()
    page = await application.firstWindow()
    await page.getByRole('button', { name: 'Codex conversations' }).click()
    const reopened = page.getByRole('region', { name: 'Conversation details' })
    await expect(reopened.getByRole('button', { name: 'Stop watching' })).toBeVisible()
    await expect(reopened.getByRole('button', { name: 'Mark as read' })).toHaveCount(0)
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
