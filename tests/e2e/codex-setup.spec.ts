import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { CodexServerAction, CodexServerStatus } from '../../src/shared/codex-server'
import type { CodexLiveAction } from '../../src/shared/codex-live'

test('offers New Codex chat before server setup and opens the live composer after sign-in', async () => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'wb-codex-setup-ui-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({ args: ['.', '--use-mock-keychain', '--user-data-dir=' + folder],
      env: { ...process.env, CODEX_HOME: folder, WORKBENCH_CODEX_APP_SERVER: '' } })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    const snapshot = await page.evaluate(() => window.workbench.overview())
    await app.evaluate(({ ipcMain }, initial) => {
      let status: CodexServerStatus = { state: 'stopped', account: 'unknown', signingIn: false, message: null }
      const id = '0196893b-d991-741e-96bf-a95291bb9d79'
      ipcMain.removeHandler('workbench:overview')
      ipcMain.handle('workbench:overview', () => status.account === 'signed-in'
        ? { ...initial, codex: { ...initial.codex, capabilities: { ...initial.codex.capabilities, events: 'available' } } }
        : initial)
      ipcMain.removeHandler('workbench:codex-server')
      ipcMain.handle('workbench:codex-server', (_event, action: CodexServerAction) => {
        if (action === 'start') status = { ...status, state: 'running', account: 'signed-out' }
        if (action === 'sign-in') status = { ...status, account: 'signed-in' }
        return status
      })
      ipcMain.removeHandler('workbench:codex-live')
      ipcMain.handle('workbench:codex-live', (_event, action: CodexLiveAction) => {
        if (action.action === 'create') return { status: 'created', id }
        if (action.action === 'statuses') return { status: 'statuses', chats: [] }
        if (action.action === 'models') return { status: 'models', models: [] }
        return { status: 'chat', chat: { id, revision: 1, ready: true, connected: true, name: null, cwd: null,
          running: false, activeTurnId: null, attention: false, approvals: [], items: [],
          hasOlder: false, historyUnavailable: false, notice: null } }
      })
    }, snapshot)
    await page.getByRole('navigation').getByRole('button', { name: 'Codex conversations' }).click()
    await page.getByRole('button', { name: 'New Codex chat', exact: true }).click()
    const setup = page.getByRole('region', { name: 'Codex App Server' })
    await setup.getByRole('button', { name: 'Sign in with ChatGPT' }).click()
    await expect(setup).toHaveCount(0)
    await page.getByRole('button', { name: 'New Codex chat', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Live Codex chat' }).getByLabel('Message Codex')).toBeEditable()
  } finally {
    await app?.close()
    await rm(folder, { recursive: true, force: true })
  }
})
