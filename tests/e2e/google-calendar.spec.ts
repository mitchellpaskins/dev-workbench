import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { GoogleCalendarRequest, GoogleCalendarSnapshot } from '../../src/shared/google-calendar'

test('shows only today in the Google Calendar timeline, retains events on failure, and disconnects', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-google-calendar-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    const fixed = new Date()
    fixed.setHours(10, 0, 0, 0)
    await page.clock.setFixedTime(fixed)
    await app.evaluate(({ ipcMain }, timestamp) => {
      const now = new Date(timestamp)
      const dayStart = new Date(now)
      dayStart.setHours(0, 0, 0, 0)
      const tomorrow = new Date(dayStart)
      tomorrow.setDate(tomorrow.getDate() + 1)
      const startsAt = new Date(now.getTime() + 5 * 60_000).toISOString()
      const endsAt = new Date(now.getTime() + 35 * 60_000).toISOString()
      const empty: GoogleCalendarSnapshot = { state: 'disconnected', account: null, responseAccount: null, updatedAt: null, dayStart: null, events: [], error: null }
      let snapshot = empty
      const opened: GoogleCalendarRequest[] = []
      Reflect.set(globalThis, 'calendarFixtureLinks', opened)
      ipcMain.removeHandler('workbench:google-calendar')
      ipcMain.handle('workbench:google-calendar', (_event, request: GoogleCalendarRequest) => {
        if (request.action === 'connect') {
          snapshot = { ...empty, state: 'connected', updatedAt: now.toISOString(), dayStart: dayStart.toISOString(),
            events: [{ id: 'planning', title: 'Planning meeting', startsAt, endsAt, allDay: false, awaitingResponse: true,
              canJoin: true, canOpen: true }, { id: 'tomorrow', title: 'Tomorrow’s invitation', startsAt: tomorrow.toISOString(),
              endsAt: new Date(tomorrow.getTime() + 3_600_000).toISOString(), allDay: false, awaitingResponse: true,
              canJoin: false, canOpen: true }, { id: 'offsite', title: 'Offsite', startsAt: dayStart.toISOString(),
              endsAt: tomorrow.toISOString(), allDay: true, awaitingResponse: false, canJoin: false, canOpen: false }] }
        }
        if (request.action === 'open') opened.push(request)
        if (request.action === 'refresh') snapshot = { ...snapshot, error: 'Google Calendar refresh failed.' }
        if (request.action === 'disconnect') snapshot = empty
        return snapshot
      })
    }, fixed.getTime())
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const calendar = page.getByRole('region', { name: 'Calendar', exact: true })
    if (process.platform === 'darwin') {
      await page.getByRole('navigation').getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByLabel('Calendar data source').selectOption('google')
      await expect(calendar.getByLabel('Calendar data source')).toHaveCount(0)
    }
    await calendar.getByRole('button', { name: 'Connect Google Calendar' }).click()
    const timeline = calendar.getByRole('list', { name: "Today's Google Calendar events" })
    await expect(timeline.getByRole('listitem').first()).toContainText('Offsite')
    await expect(timeline.getByText('Now', { exact: true })).toBeVisible()
    await expect(timeline).toContainText('Response requested')
    await expect(calendar.getByText('Tomorrow’s invitation')).toHaveCount(0)
    await calendar.getByRole('button', { name: 'Join meeting' }).click()
    expect(await app.evaluate(() => Reflect.get(globalThis, 'calendarFixtureLinks'))).toEqual([
      { action: 'open', id: 'planning', target: 'meeting' }
    ])
    await calendar.getByRole('button', { name: 'Refresh calendar' }).click()
    await expect(calendar.getByText('Google Calendar refresh failed.')).toBeVisible()
    await expect(calendar.getByRole('list', { name: "Today's Google Calendar events" })).toContainText('Planning meeting')
    await expect(page.getByRole('region', { name: 'Connections' })).toBeVisible()
    await calendar.getByRole('button', { name: 'Disconnect Google Calendar' }).click()
    await expect(calendar.getByRole('button', { name: 'Connect Google Calendar' })).toBeVisible()
    await expect(calendar.getByRole('list', { name: "Today's Google Calendar events" })).toHaveCount(0)
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('reviews a same-day invitation and shows when Google Calendar has received a response', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-invitations-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    const fixed = new Date()
    fixed.setHours(10, 0, 0, 0)
    await page.clock.setFixedTime(fixed)
    await app.evaluate(({ ipcMain }, timestamp) => {
      const now = new Date(timestamp)
      const today = new Date(now)
      today.setHours(0, 0, 0, 0)
      const future = new Date(today)
      future.setHours(12)
      const account = { id: 'calendar-fixture', address: 'calendar@example.test' }
      const event: GoogleCalendarSnapshot['events'][number] = {
        id: 'sample-invite', title: 'Next planning session', startsAt: future.toISOString(),
        endsAt: new Date(future.getTime() + 30 * 60_000).toISOString(),
        allDay: false, awaitingResponse: true, canJoin: false, canOpen: true,
        invitation: { organizer: 'Planner', version: 'v1', decision: null, conflicts: ['Team meeting'], progress: null }
      }
      let snapshot: GoogleCalendarSnapshot = { state: 'connected', account: null, responseAccount: null, updatedAt: now.toISOString(),
        dayStart: today.toISOString(), events: [], error: null }
      ipcMain.removeHandler('workbench:google-calendar')
      ipcMain.handle('workbench:google-calendar', (_event, request: GoogleCalendarRequest) => {
        if (request.action === 'enable-responses') snapshot = { ...snapshot, account, responseAccount: account, events: [event] }
        if (request.action === 'respond') {
          Reflect.set(globalThis, 'calendarFixtureResponse', request)
          if (event.invitation) snapshot = { ...snapshot, events: [{ ...event, awaitingResponse: false, invitation: {
            ...event.invitation, progress: { state: 'submitted', decision: request.decision }
          } }] }
        }
        return snapshot
      })
    }, fixed.getTime())
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const calendar = page.getByRole('region', { name: 'Calendar', exact: true })
    if (process.platform === 'darwin') {
      await page.getByRole('navigation').getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByLabel('Calendar data source').selectOption('google')
    }
    await calendar.getByRole('button', { name: 'Enable invitation responses' }).click()
    const list = calendar.getByRole('list', { name: "Today's Google Calendar events" })
    await expect(list).toContainText('Organiser Planner')
    await expect(list).toContainText('Overlaps with Team meeting')
    await list.getByRole('button', { name: 'Respond to invitation' }).click()
    const review = calendar.getByRole('form', { name: 'Respond to Next planning session' })
    await expect(review).toContainText('Responding as calendar@example.test')
    await review.getByLabel('Response', { exact: true }).selectOption('decline')
    await review.getByLabel('Send Google Calendar notifications').uncheck()
    await review.getByRole('button', { name: 'Submit response' }).click()
    await expect(list).toContainText('Decline request received by Google Calendar. Waiting for calendar confirmation.')
    await expect(list.getByRole('button', { name: 'Respond to invitation' })).toHaveCount(0)
    expect(await app.evaluate(() => Reflect.get(globalThis, 'calendarFixtureResponse'))).toEqual({
      action: 'respond', accountId: 'calendar-fixture', id: 'sample-invite', version: 'v1', decision: 'decline', sendResponse: false
    })
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
