import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'

test('starts in local mode with a narrow renderer bridge and disconnected providers', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-electron-'))
  let application: ElectronApplication | undefined
  try {
    application = await electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
    expect(await application.evaluate(({ app }) => app.getPath('userData'))).toBe(profile)
    const page = await application.firstWindow()
    await expect(page.getByRole('heading', { name: 'No work items yet' })).toBeVisible()
    await expect(page.getByText('Demo data')).toHaveCount(0)
    expect(await page.evaluate(() => ({
      bridge: Object.keys(window.workbench).sort(),
      hasNode: 'require' in window
    }))).toEqual({ bridge: [
      'aiChat', 'asana', 'checklist', 'codexHandoff', 'codexHistory', 'codexIngest', 'codexLive', 'codexSend', 'codexServer', 'codexTracking', 'codexTransfer', 'copyCodexText', 'github', 'googleCalendar', 'googleInbox', 'listPrompts', 'macOffice', 'mission', 'movePrompt', 'organisation', 'overview', 'projects', 'removePrompt',
      'removeWorkItem', 'savePreferences', 'savePrompt', 'saveWorkItem', 'workspaceBackup'
    ], hasNode: false })
    await page.getByRole('button', { name: 'Integrations' }).click()
    await expect(page.getByRole('heading', { name: 'Codex' })).toBeVisible()
    await expect(page.getByText('Send prompts', { exact: true }).locator('..')).toContainText('unavailable')
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('reads stored work items through IPC and filters the inspector', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-electron-'))
  let application: ElectronApplication | undefined
  try {
    const db = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      for (const item of demoWorkItems) db.save(item)
    } finally {
      db.close()
    }
    application = await electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
    const page = await application.firstWindow()
    const detail = page.getByRole('complementary', { name: 'Work item details' })
    await expect(detail.getByRole('heading', { name: demoWorkItems[0].title })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search work items' }).fill('local development')
    await expect(detail.getByRole('heading', { name: demoWorkItems[1].title })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search work items' }).fill('no match here')
    await expect(page.getByRole('heading', { name: 'No matching work items' })).toBeVisible()
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('creates, edits, reopens and deletes a work item with scoped references', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-electron-'))
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
  let application: ElectronApplication | undefined
  try {
    application = await launch()
    let page = await application.firstWindow()
    await page.getByRole('button', { name: 'New work item' }).click()
    let editor = page.getByRole('dialog', { name: 'New work item' })
    await editor.getByLabel('Title').fill('Ship billing reports')
    await editor.getByLabel('Notes').fill('Verify totals before rollout.')
    await editor.getByLabel('Repository path').fill('/example/billing')
    await editor.getByLabel('Branches, one per line').fill('main\nfeature/billing-reports')
    await editor.getByLabel('Tags, one per line').fill('reporting\nfinance')
    await editor.getByLabel('Pull request URLs, one per line').fill('https://example.invalid/billing/pull/72')
    await editor.getByLabel('Colour').selectOption({ label: 'Blue' })

    await editor.getByRole('button', { name: 'Add Asana ticket' }).click()
    await editor.getByLabel('Workspace ID').fill('workspace-92')
    await editor.getByLabel('Ticket ID').fill('example-ticket-34')
    await editor.getByRole('button', { name: 'Add Codex conversation' }).click()
    await editor.getByLabel('Host ID').fill('local')
    await editor.getByLabel('Thread ID').fill('example-thread-18')
    await editor.getByLabel('Role').selectOption('testing')
    await editor.getByRole('button', { name: 'Save work item' }).click()

    let detail = page.getByRole('complementary', { name: 'Work item details' })
    await expect(detail.getByRole('heading', { name: 'Ship billing reports' })).toBeVisible()
    await expect(detail.getByText('workspace-92 / example-ticket-34')).toBeVisible()
    await expect(detail.getByText('local · testing')).toBeVisible()
    await expect(detail.getByText('feature/billing-reports')).toBeVisible()
    await expect(detail.getByText('https://example.invalid/billing/pull/72')).toBeVisible()
    await expect(page.getByRole('button', { name: /Ship billing reports/ })).toHaveCSS('border-left-color', 'rgb(65, 110, 154)')

    await page.getByRole('combobox', { name: 'Filter work items' }).selectOption('independent')
    await expect(page.getByRole('heading', { name: 'No matching work items' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Filter work items' }).selectOption('asana')
    await page.getByRole('searchbox', { name: 'Search work items' }).fill('finance')
    await detail.getByRole('button', { name: 'Edit' }).click()
    editor = page.getByRole('dialog', { name: 'Edit work item' })
    await editor.getByLabel('Title').fill('Publish billing reports')
    await editor.getByLabel('Role').selectOption('review')
    await editor.getByRole('button', { name: 'Save work item' }).click()
    await expect(detail.getByRole('heading', { name: 'Publish billing reports' })).toBeVisible()

    await application.close()
    application = await launch()
    page = await application.firstWindow()
    detail = page.getByRole('complementary', { name: 'Work item details' })
    await expect(detail.getByRole('heading', { name: 'Publish billing reports' })).toBeVisible()
    await expect(detail.getByText('Verify totals before rollout.')).toBeVisible()
    await expect(detail.getByText('local · review')).toBeVisible()

    await detail.getByRole('button', { name: 'Edit' }).click()
    editor = page.getByRole('dialog', { name: 'Edit work item' })
    await editor.getByRole('button', { name: 'Delete work item', exact: true }).click()
    await editor.getByRole('button', { name: 'Keep work item' }).click()
    await expect(editor.getByLabel('Title')).toHaveValue('Publish billing reports')
    await editor.getByRole('button', { name: 'Delete work item', exact: true }).click()
    await editor.getByRole('button', { name: 'Confirm deletion' }).click()
    await expect(page.getByRole('heading', { name: 'No work items yet' })).toBeVisible()
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('keeps theme, order and adjusted panel widths after restarting', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-electron-'))
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
  let application: ElectronApplication | undefined
  try {
    const db = openWorkItems(join(profile, 'workbench.sqlite'))
    try {
      db.save({ ...demoWorkItems[0], title: 'Zebra work item' })
      db.save({ ...demoWorkItems[1], title: 'Alpha work item' })
    } finally {
      db.close()
    }
    application = await launch()
    let page = await application.firstWindow()
    const sidebar = page.getByRole('separator', { name: 'Resize sidebar' })
    await sidebar.press('ArrowRight')
    await expect(page.getByRole('complementary', { name: 'Contextual navigation' })).toHaveCSS('width', '204px')

    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const separator = page.getByRole('separator', { name: 'Resize Mission Control' })
    await expect(separator).toHaveAttribute('aria-disabled', 'false')
    await separator.evaluate((splitter) => {
      const capture = splitter.setPointerCapture
      // Synthetic moves exercise the resize handlers without interference from the host pointer.
      splitter.setPointerCapture = () => {}
      try {
        const position = splitter.getBoundingClientRect()
        for (const [type, delta] of [['pointerdown', 0], ['pointermove', -35], ['pointerup', -35]] as const) {
          splitter.dispatchEvent(new PointerEvent(type, {
            bubbles: true, button: 0, pointerId: 1, clientX: position.x + delta
          }))
        }
      } finally {
        splitter.setPointerCapture = capture
      }
    })
    await expect(page.locator('#mission-control')).toHaveCSS('width', '275px')

    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByLabel('Theme').selectOption('dark')
    await page.getByLabel('Work item order').selectOption('title')
    await page.getByRole('button', { name: 'Save settings' }).click()
    await expect(page.getByRole('status', { name: 'Preference changes' })).toHaveText('Settings saved.')
    await expect(page.locator('.app')).toHaveCSS('color-scheme', 'dark')
    await page.getByRole('tab', { name: 'Work items', exact: true }).click()
    await page.getByRole('button', { name: 'Hide contextual sidebar' }).click()
    await expect(page.getByRole('region', { name: 'Work item list' })).toBeHidden()

    await application.close()
    application = await launch()
    page = await application.firstWindow()
    await expect(page.locator('.app')).toHaveCSS('color-scheme', 'dark')
    await expect(page.getByRole('button', { name: 'Show contextual sidebar' })).toBeEnabled()
    await page.getByRole('button', { name: 'Show contextual sidebar' }).click()
    await expect(page.getByRole('complementary', { name: 'Contextual navigation' })).toHaveCSS('width', '204px')
    await expect(page.locator('#mission-control')).toHaveCSS('width', '275px')
    const rows = page.getByRole('region', { name: 'Work item list' }).getByRole('listitem')
    await expect(rows.first()).toContainText('Alpha work item')
    await expect(rows.last()).toContainText('Zebra work item')

    await page.setViewportSize({ width: 640, height: 440 })
    await expect(page.getByRole('separator', { name: 'Resize Mission Control' })).toBeHidden()
    await page.getByRole('button', { name: 'Close Mission Control' }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(640)
    await expect(page.getByRole('heading', { name: 'Alpha work item' })).toBeVisible()
    await page.getByRole('button', { name: 'Hide contextual sidebar' }).click()
    await expect(page.getByRole('region', { name: 'Work item list' })).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Alpha work item' })).toBeVisible()
    await page.getByRole('button', { name: 'Show contextual sidebar' }).click()
    await expect(page.getByRole('region', { name: 'Work item list' })).toBeVisible()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Reset panel widths' }).click()
    await expect(page.getByRole('status', { name: 'Preference changes' })).toHaveText('Panel widths reset.')
    await expect(page.getByText('188 px')).toBeVisible()
    await expect(page.getByText('240 px')).toBeVisible()
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('collapses priority sections and restores work items across restarts', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-priority-'))
  const launch = () => electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
  let application: ElectronApplication | undefined
  try {
    const store = openWorkItems(join(profile, 'workbench.sqlite'))
    const item = demoWorkItems[0]
    store.save(item)
    store.close()

    application = await launch()
    let page = await application.firstWindow()
    let list = page.getByRole('region', { name: 'Work item list' })
    await page.getByLabel('Priority', { exact: true }).selectOption('high')
    await list.getByRole('button', { name: /High priority/ }).click()
    await expect(list.getByText(item.title)).toHaveCount(0)
    await application.close()

    application = await launch()
    page = await application.firstWindow()
    list = page.getByRole('region', { name: 'Work item list' })
    const high = list.getByRole('button', { name: /High priority/ })
    await expect(high).toHaveAttribute('aria-expanded', 'false')
    await high.click()
    await expect(list.getByText(item.title)).toBeVisible()
    await page.getByRole('button', { name: 'Archive in Workbench' }).click()
    await expect(list.getByText(item.title)).toHaveCount(0)
    await page.getByRole('navigation').getByRole('button', { name: /^Archive/ }).click()
    const archive = page.getByRole('region', { name: 'Archived items' })
    await expect(archive.getByText(item.title)).toBeVisible()
    await archive.getByRole('button', { name: 'Restore ' + item.title }).click()
    await expect(archive.getByText('No archived items yet.')).toBeVisible()
    await page.getByRole('navigation').getByRole('button', { name: /^Work items/ }).click()
    await expect(list.getByText(item.title)).toBeVisible()
    await expect(page.getByLabel('Priority', { exact: true })).toHaveValue('high')
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
