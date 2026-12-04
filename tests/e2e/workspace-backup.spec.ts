import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'

test('exports from Settings and restores into a clean profile with a switch back', async () => {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'wb-backup-ui-'))
  const source = join(home, 'source')
  const target = join(home, 'target')
  const file = join(home, 'portable.workbench-backup')
  let app: ElectronApplication | undefined

  async function launch(profile: string) {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    return page
  }

  async function installDialogs() {
    await app!.evaluate(({ app, dialog }, path) => {
      Reflect.set(dialog, 'showSaveDialog', async () => ({ canceled: false, filePath: path }))
      Reflect.set(dialog, 'showOpenDialog', async () => ({ canceled: false, filePaths: [path] }))
      Reflect.set(dialog, 'showMessageBox', async () => ({ response: 1 }))
      // Keep the normal quit and reopen the same disposable profile under Playwright.
      Reflect.set(app, 'relaunch', () => {})
    }, file)
  }

  try {
    const first = await launch(source)
    // A second connection writes into the live source database, including its WAL.
    const sourceDb = openWorkItems(join(source, 'workbench.sqlite'))
    const item = demoWorkItems[0]
    try {
      sourceDb.save(item)
      sourceDb.updatePreferences({ theme: 'dark' })
    } finally {
      sourceDb.close()
    }
    await installDialogs()
    await first.getByRole('navigation').getByRole('button', { name: 'Settings' }).click()
    const exportControls = first.getByRole('region', { name: 'Workspace backup' })
    await exportControls.getByRole('button', { name: 'Export workspace backup' }).click()
    await expect(exportControls.getByRole('status')).toHaveText('Workspace backup saved.')
    await app!.close()
    app = undefined

    const clean = await launch(target)
    await expect(clean.getByRole('heading', { name: 'No work items yet' })).toBeVisible()
    await installDialogs()
    await clean.getByRole('navigation').getByRole('button', { name: 'Settings' }).click()
    const closed = app!.waitForEvent('close')
    await clean.getByRole('button', { name: 'Restore workspace backup' }).click()
    await closed
    app = undefined

    const restored = await launch(target)
    await expect(restored.getByRole('heading', { name: item.title })).toBeVisible()
    await expect(restored.locator('.workspace-shell')).toHaveAttribute('data-theme', 'dark')
    await installDialogs()
    await restored.getByRole('navigation').getByRole('button', { name: 'Settings' }).click()
    const previous = app!.waitForEvent('close')
    await restored.getByRole('button', { name: 'Switch to previous workspace' }).click()
    await previous
    app = undefined

    const original = await launch(target)
    await expect(original.getByRole('heading', { name: 'No work items yet' })).toBeVisible()
  } finally {
    await app?.close()
    await rm(home, { recursive: true, force: true })
  }
})
