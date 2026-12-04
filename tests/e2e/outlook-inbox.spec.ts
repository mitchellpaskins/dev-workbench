import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { OutlookInboxRequest, OutlookInboxSnapshot } from '../../src/shared/outlook-inbox'

test('previews Outlook messages as text and moves a confirmed update between inbox views', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-outlook-inbox-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const account = { id: 'inbox-fixture', address: 'test@example.test' }
      const now = new Date().toISOString()
      const message = {
        id: 'message-1', subject: 'Planning note', sender: 'Fixture sender', receivedAt: now,
        preview: '<img src="https://example.test/tracker"> Planning details', isRead: false, canOpen: true
      }
      const empty: OutlookInboxSnapshot = { state: 'disconnected', account: null, updatedAt: null, recent: [], unread: [], error: null }
      let snapshot = empty
      ipcMain.removeHandler('workbench:outlook-inbox')
      ipcMain.handle('workbench:outlook-inbox', (_event, request: OutlookInboxRequest) => {
        if (request.action === 'connect') {
          snapshot = { state: 'connected', account, updatedAt: now, recent: [message], unread: [message], error: null }
        }
        if (request.action === 'set-read' && request.accountId === account.id && request.id === message.id) {
          const updated = { ...message, isRead: request.isRead }
          snapshot = { ...snapshot, recent: [updated], unread: request.isRead ? [] : [updated] }
        }
        if (request.action === 'disconnect') snapshot = empty
        return snapshot
      })
    })
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const inbox = page.getByRole('region', { name: 'Outlook inbox' })
    await inbox.getByLabel('Application (client) ID').fill('6bbfda05-d986-4e1b-ba58-92079cc11aef')
    await inbox.getByRole('button', { name: 'Connect inbox' }).click()
    await expect(inbox.getByText('test@example.test')).toBeVisible()
    const unread = inbox.getByRole('button', { name: 'Unread', exact: true })
    await unread.click()
    await inbox.getByText('Planning note', { exact: true }).click()
    await expect(inbox.getByText('<img src="https://example.test/tracker"> Planning details')).toBeVisible()
    await expect(inbox.locator('img')).toHaveCount(0)
    await inbox.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect(inbox.getByText('No unread messages.')).toBeVisible()
    await inbox.getByRole('button', { name: 'Recent', exact: true }).click()
    await inbox.getByText('Planning note', { exact: true }).click()
    await inbox.getByRole('button', { name: 'Mark unread', exact: true }).click()
    await unread.click()
    await expect(inbox.getByRole('list', { name: 'Unread messages' })).toContainText('Planning note')
    await inbox.getByRole('button', { name: 'Disconnect inbox' }).click()
    await expect(inbox.getByRole('button', { name: 'Connect inbox' })).toBeVisible()
    await expect(inbox.getByText('Planning note', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Outlook calendar' })).toBeVisible()
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
