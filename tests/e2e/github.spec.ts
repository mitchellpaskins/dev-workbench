import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { GitHubRequest, GitHubSnapshot } from '../../src/shared/github'

test('filters GitHub activity and opens a deduplicated review from Needs Attention', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-github-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const date = new Date().toISOString()
      let snapshot: GitHubSnapshot = { settings: { enabled: false, repos: [] }, account: null, rows: [],
        syncedAt: null, error: null, partial: false }
      ipcMain.removeHandler('workbench:github')
      ipcMain.handle('workbench:github', (_event, request: GitHubRequest) => {
        if (request.action === 'configure') {
          Reflect.set(globalThis, 'githubFixtureSettings', request.settings)
          snapshot = { ...snapshot, settings: request.settings, account: { id: '12', login: 'fixture' }, syncedAt: date, rows: [
            { ref: { repo: 'example/workbench', number: 1 }, title: 'Review the sync', updatedAt: date, draft: false,
              reviewId: 'fixture-review', categories: ['open', 'review'] },
            { ref: { repo: 'example/workbench', number: 2 }, title: 'Fix a failing check', updatedAt: date, draft: false,
              reviewId: null, categories: ['open', 'failed'] }
          ] }
        }
        if (request.action === 'open') Reflect.set(globalThis, 'githubFixtureOpened', request.ref)
        return snapshot
      })
    })
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const github = page.getByRole('region', { name: 'GitHub activity' })
    await expect(github.getByLabel('Repositories (owner/name)')).toHaveCount(0)
    await page.getByRole('navigation').getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('region', { name: 'Workspace preferences' }).getByRole('region', { name: 'GitHub activity' })
    await settings.getByLabel('Repositories (owner/name)').fill('example/workbench')
    await settings.getByRole('button', { name: 'Enable GitHub activity' }).click()
    await github.getByRole('combobox', { name: 'GitHub activity filter' }).selectOption('failed')
    await expect(github.getByRole('option', { name: 'Recently merged' })).toHaveCount(0)
    await expect(github.getByText('Fix a failing check')).toBeVisible()
    await expect(github.getByText('Review the sync')).toHaveCount(0)
    expect(await app.evaluate(() => Reflect.get(globalThis, 'githubFixtureSettings'))).toEqual({
      enabled: true, repos: ['example/workbench']
    })
    await page.getByRole('button', { name: 'View Needs Attention' }).click()
    const attention = page.getByRole('main').getByRole('region', { name: 'Needs Attention' })
    const entry = attention.getByRole('listitem').filter({ hasText: 'Review the sync' })
    await expect(entry).toHaveCount(1)
    await entry.getByRole('button', { name: 'Open on GitHub' }).click()
    expect(await app.evaluate(() => Reflect.get(globalThis, 'githubFixtureOpened'))).toEqual({ repo: 'example/workbench', number: 1 })
    await entry.getByRole('button', { name: 'Acknowledge' }).click()
    await expect(entry).toHaveCount(0)
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
