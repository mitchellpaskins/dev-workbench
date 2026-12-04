import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { MacOfficeAction, MacOfficeReply } from '../../src/shared/mac-office'

test('connects a selected Apple inbox and calendar without a Google credential file', async () => {
  test.skip(process.platform !== 'darwin', 'Apple Mail and Calendar are macOS integrations')
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'wb-apple-office-ui-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({ args: ['.', '--use-mock-keychain', '--user-data-dir=' + folder], env: { ...process.env, CODEX_HOME: folder } })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const now = new Date()
      const start = new Date(now)
      start.setHours(0, 0, 0, 0)
      const mail = { id: 'work-mail', title: 'Work Mail', detail: 'fixture@example.test' }
      const calendar = { id: 'work-calendar', title: 'Work agenda', detail: 'Google' }
      const message = { id: '1', version: 'fixture@example.test', title: 'Planning email', sender: 'Fixture',
        receivedAt: now.toISOString(), preview: 'Plain preview', isRead: false }
      const base = { source: null, available: true, choices: [], updatedAt: null, error: null }
      const state: Record<string, MacOfficeReply> = {
        mail: { ...base, service: 'mail', recent: [], unread: [] },
        calendar: { ...base, service: 'calendar', dayStart: start.toISOString(), events: [] }
      }
      ipcMain.removeHandler('workbench:mac-office')
      ipcMain.handle('workbench:mac-office', (_event, req: MacOfficeAction) => {
        const current = state[req.service]
        if (req.action === 'discover') current.choices = [req.service === 'mail' ? mail : calendar]
        if (req.action === 'select') {
          current.source = req.service === 'mail' ? mail : calendar
          current.choices = []
          current.updatedAt = now.toISOString()
          if (current.service === 'mail') {
            current.recent = [message]
            current.unread = [message]
          } else {
            current.events = [{ id: 'event', title: 'Planning meeting', startsAt: now.toISOString(),
              endsAt: new Date(now.getTime() + 3_600_000).toISOString(), allDay: false, awaitingResponse: true, canJoin: false }]
          }
        }
        if (req.action === 'set-read' && current.service === 'mail') {
          Reflect.set(globalThis, 'appleMailFixtureWrite', req)
          current.recent = [{ ...message, isRead: true }]
          current.unread = []
        }
        return current
      })
    })
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const inbox = page.getByRole('region', { name: 'Inbox', exact: true })
    await page.getByRole('navigation').getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Inbox data source' })).toHaveValue('apple')
    await inbox.getByRole('button', { name: 'Find Apple Mail accounts' }).click()
    await inbox.getByRole('button', { name: 'Use this inbox' }).click()
    await expect(inbox.getByRole('button', { name: 'Unread', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await inbox.getByText('Planning email', { exact: true }).click()
    await expect(inbox.getByText('Plain preview')).toBeVisible()
    await inbox.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect(inbox.getByText('No unread messages.')).toBeVisible()
    await inbox.getByRole('button', { name: 'Recent', exact: true }).click()
    await inbox.getByText('Planning email', { exact: true }).click()
    await expect(inbox.getByRole('button', { name: 'Mark unread', exact: true })).toBeVisible()
    expect(await app.evaluate(() => Reflect.get(globalThis, 'appleMailFixtureWrite'))).toMatchObject({ sourceId: 'work-mail', id: '1' })

    const calendar = page.getByRole('region', { name: 'Calendar', exact: true })
    await calendar.getByRole('button', { name: 'Find Apple calendars' }).click()
    await calendar.getByRole('button', { name: 'Use this calendar' }).click()
    await expect(calendar.getByRole('list', { name: 'Apple Calendar agenda' })).toContainText('Planning meeting')
    await expect(calendar.getByText('Respond in Apple Calendar', { exact: false })).toBeVisible()
  } finally {
    await app?.close()
    await rm(folder, { recursive: true, force: true })
  }
})
