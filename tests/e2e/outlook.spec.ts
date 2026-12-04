import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { OutlookRequest, OutlookSnapshot } from '../../src/shared/outlook'

test('shows the next Outlook meeting, retains events on failure, and disconnects', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-outlook-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const now = new Date()
      const dayStart = new Date(now)
      dayStart.setHours(0, 0, 0, 0)
      const startsAt = new Date(now.getTime() + 5 * 60_000).toISOString()
      const endsAt = new Date(now.getTime() + 35 * 60_000).toISOString()
      const empty: OutlookSnapshot = { state: 'disconnected', responseAccount: null, updatedAt: null, dayStart: null, events: [], error: null }
      let snapshot = empty
      const opened: OutlookRequest[] = []
      Reflect.set(globalThis, 'outlookFixtureLinks', opened)
      ipcMain.removeHandler('workbench:outlook')
      ipcMain.handle('workbench:outlook', (_event, request: OutlookRequest) => {
        if (request.action === 'connect') {
          snapshot = { ...empty, state: 'connected', updatedAt: now.toISOString(), dayStart: dayStart.toISOString(),
            events: [{ id: 'planning', title: 'Planning meeting', startsAt, endsAt, allDay: false, awaitingResponse: true,
              canJoin: true, canOpen: true }] }
        }
        if (request.action === 'open') opened.push(request)
        if (request.action === 'refresh') snapshot = { ...snapshot, error: 'Outlook calendar refresh failed.' }
        if (request.action === 'disconnect') snapshot = empty
        return snapshot
      })
    })
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const calendar = page.getByRole('region', { name: 'Outlook calendar' })
    await calendar.getByLabel('Application (client) ID').fill('6bbfda05-d986-4e1b-ba58-92079cc11aef')
    await calendar.getByRole('button', { name: 'Connect Outlook' }).click()
    await expect(calendar.getByText('Next today')).toBeVisible()
    await expect(calendar.getByRole('list', { name: "Today's Outlook events" })).toContainText('Response requested')
    await calendar.getByRole('button', { name: 'Join meeting' }).click()
    expect(await app.evaluate(() => Reflect.get(globalThis, 'outlookFixtureLinks'))).toEqual([
      { action: 'open', id: 'planning', target: 'meeting' }
    ])
    await calendar.getByRole('button', { name: 'Refresh calendar' }).click()
    await expect(calendar.getByText('Outlook calendar refresh failed.')).toBeVisible()
    await expect(calendar.getByRole('list', { name: "Today's Outlook events" })).toContainText('Planning meeting')
    await expect(page.getByRole('region', { name: 'Connections' })).toBeVisible()
    await calendar.getByRole('button', { name: 'Disconnect Outlook' }).click()
    await expect(calendar.getByRole('button', { name: 'Connect Outlook' })).toBeVisible()
    await expect(calendar.getByRole('list', { name: "Today's Outlook events" })).toHaveCount(0)
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('reviews an upcoming invitation and shows when Outlook has received a response', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-invitations-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }) => {
      const now = new Date()
      const today = new Date(now)
      today.setHours(0, 0, 0, 0)
      const future = new Date(today)
      future.setDate(future.getDate() + 2)
      future.setHours(12)
      const account = { id: 'calendar-fixture', address: 'calendar@example.test' }
      const event: OutlookSnapshot['events'][number] = {
        id: 'sample-invite', title: 'Next planning session', startsAt: future.toISOString(),
        endsAt: new Date(future.getTime() + 30 * 60_000).toISOString(),
        allDay: false, awaitingResponse: true, canJoin: false, canOpen: true,
        invitation: { organizer: 'Planner', version: 'v1', decision: null, conflicts: ['Team meeting'], progress: null }
      }
      let snapshot: OutlookSnapshot = { state: 'connected', responseAccount: null, updatedAt: now.toISOString(),
        dayStart: today.toISOString(), events: [], error: null }
      ipcMain.removeHandler('workbench:outlook')
      ipcMain.handle('workbench:outlook', (_event, request: OutlookRequest) => {
        if (request.action === 'enable-responses') snapshot = { ...snapshot, responseAccount: account, events: [event] }
        if (request.action === 'respond') {
          Reflect.set(globalThis, 'outlookFixtureResponse', request)
          if (event.invitation) snapshot = { ...snapshot, events: [{ ...event, awaitingResponse: false, invitation: {
            ...event.invitation, progress: { state: 'submitted', decision: request.decision }
          } }] }
        }
        return snapshot
      })
    })
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const calendar = page.getByRole('region', { name: 'Outlook calendar' })
    await calendar.getByRole('button', { name: 'Enable invitation responses' }).click()
    const list = calendar.getByRole('list', { name: 'Upcoming Outlook invitations' })
    await expect(list).toContainText('Organiser Planner')
    await expect(list).toContainText('Overlaps with Team meeting')
    await list.getByRole('button', { name: 'Respond to invitation' }).click()
    const review = calendar.getByRole('form', { name: 'Respond to Next planning session' })
    await expect(review).toContainText('Responding as calendar@example.test')
    await review.getByLabel('Response', { exact: true }).selectOption('decline')
    await review.getByLabel('Notify the organiser').uncheck()
    await review.getByRole('button', { name: 'Submit response' }).click()
    await expect(list).toContainText('Decline request received by Outlook. Waiting for calendar confirmation.')
    await expect(list.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0)
    expect(await app.evaluate(() => Reflect.get(globalThis, 'outlookFixtureResponse'))).toEqual({
      action: 'respond', accountId: 'calendar-fixture', id: 'sample-invite', version: 'v1', decision: 'decline', sendResponse: false
    })
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
