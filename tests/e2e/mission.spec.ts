import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import type { CodexLiveAction } from '../../src/shared/codex-live'
import { threadId, turnId } from '../fixtures/codex'

test('configures widgets, opens the exact approval, and keeps acknowledgement local', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-mission-'))
  let app: ElectronApplication | undefined
  const work = demoWorkItems[1]
  const approvalName = 'Review checkout'
  const runningName = 'Background review'
  const nav = (page: Awaited<ReturnType<ElectronApplication['firstWindow']>>, name: string) =>
    page.getByRole('navigation').getByRole('button', { name, exact: true })
  async function launch() {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }, { threadId, turnId, approvalName, runningName }) => {
      const fixture = { pending: true, failed: false, providerActions: 0 }
      Reflect.set(globalThis, 'missionFixture', fixture)
      ipcMain.removeHandler('workbench:codex-live')
      ipcMain.handle('workbench:codex-live', (_event, request: CodexLiveAction) => {
        if (request.action === 'statuses') {
          if (fixture.failed) throw new Error('Fixture status feed temporarily unavailable')
          return { status: 'statuses', chats: [
            { id: threadId, name: approvalName, running: true, unread: false, failed: false, attention: fixture.pending,
              signals: fixture.pending ? [{ key: 'approval-802', kind: 'approval', at: '2026-12-02T10:00:00.000Z' }] : [] },
            { id: turnId, name: runningName, running: true, unread: false, failed: false, attention: false, signals: [] }
          ] }
        }
        if (request.action === 'approve' || request.action === 'answer') fixture.providerActions++
        if (request.action === 'open' || request.action === 'read') return { status: 'chat', chat: {
          id: request.id, revision: fixture.pending ? 1 : 2, connected: true, ready: true, name: approvalName, cwd: null,
          running: true, activeTurnId: 'turn-alpha', attention: fixture.pending, items: [],
          approvals: fixture.pending && request.id === threadId ? [{
            kind: 'approval', id: 802, title: 'Command approval', detail: 'echo disposable fixture', decisions: ['accept', 'decline']
          }] : [],
          hasOlder: false, historyUnavailable: false, notice: null
        } }
        return { status: 'unavailable' }
      })
    }, { threadId, turnId, approvalName, runningName })
    return page
  }

  try {
    const db = openWorkItems(join(profile, 'workbench.sqlite'))
    try { db.save(work) } finally { db.close() }
    const page = await launch()
    await page.getByRole('button', { name: 'Mission Control', exact: true }).click()
    const panel = page.getByRole('complementary', { name: 'Mission Control' })
    const running = panel.getByRole('region', { name: 'Running chats', exact: true })
    await expect(running.getByText(runningName)).toBeVisible()
    const approvals = panel.getByRole('region', { name: 'Needs Attention', exact: true })
    await expect(approvals.getByText('Approval requested')).toBeVisible()
    await expect(approvals.getByText(runningName)).toHaveCount(0)
    await nav(page, 'Settings').click()
    const widgetSettings = page.getByRole('region', { name: 'Customize widgets' })
    await widgetSettings.getByRole('button', { name: 'Move Connections up' }).click()
    await widgetSettings.getByRole('button', { name: 'Move Connections up' }).click()
    const deadlines = widgetSettings.getByRole('checkbox', { name: 'Asana deadlines', exact: true })
    await deadlines.click()
    await expect(panel.getByRole('region', { name: 'Asana deadlines' })).toHaveCount(0)
    const widgetOrder = await panel.locator('.mission-section').evaluateAll((widgets) => widgets.map((widget) => widget.getAttribute('aria-label')))
    expect(widgetOrder).toEqual(['Needs Attention', 'Connections', 'Running chats', 'Calendar', 'Inbox', 'GitHub activity'])
    await running.getByRole('button', { name: 'Running chats', exact: true }).click()
    await expect(running.getByText(runningName)).toHaveCount(0)

    await approvals.getByRole('button', { name: 'View Needs Attention' }).click()
    const attention = page.getByRole('main').getByRole('region', { name: 'Needs Attention', exact: true })
    await expect(attention.getByText(approvalName)).toBeVisible()
    await attention.getByRole('button', { name: 'Acknowledge', exact: true }).click()
    await expect(attention.getByText(approvalName)).toHaveCount(0)
    await attention.getByRole('button', { name: 'Acknowledged', exact: true }).click()
    await attention.getByRole('button', { name: 'Open chat', exact: true }).click()
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('id', 'tab-codex:' + threadId)
    const chat = page.getByRole('region', { name: 'Live Codex chat' })
    await expect(chat.getByText('echo disposable fixture')).toBeVisible()
    await expect(chat.getByRole('button', { name: 'Approve once' })).toBeEnabled()
    expect(await app!.evaluate(() => Reflect.get(globalThis, 'missionFixture').providerActions)).toBe(0)

    await page.getByRole('button', { name: 'Search workspace', exact: true }).click()
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    const search = palette.getByRole('combobox', { name: 'Search workspace' })
    await search.fill(work.title)
    await search.press('Enter')
    await expect(page.getByRole('complementary', { name: 'Work item details' }).getByRole('heading', { name: work.title })).toBeVisible()

    await app!.close()
    const reopened = await launch()
    const reopenedPanel = reopened.getByRole('complementary', { name: 'Mission Control' })
    await expect(reopenedPanel.getByRole('region', { name: 'Asana deadlines' })).toHaveCount(0)
    const reopenedOrder = await reopenedPanel.locator('.mission-section').evaluateAll((widgets) => widgets.map((widget) => widget.getAttribute('aria-label')))
    expect(reopenedOrder).toEqual(widgetOrder)
    const reopenedRunning = reopenedPanel.getByRole('region', { name: 'Running chats', exact: true })
    await expect(reopenedRunning.getByRole('button', { name: 'Running chats', exact: true })).toHaveAttribute('aria-expanded', 'false')
    await nav(reopened, 'Needs Attention').click()
    const reopenedAttention = reopened.getByRole('main').getByRole('region', { name: 'Needs Attention', exact: true })
    await reopenedAttention.getByRole('button', { name: 'Acknowledged', exact: true }).click()
    await expect(reopenedAttention.getByText(approvalName)).toBeVisible()
    await app!.evaluate(() => { Reflect.get(globalThis, 'missionFixture').pending = false })
    await expect(reopenedAttention.getByText(approvalName)).toHaveCount(0)
    await app!.evaluate(() => { Reflect.get(globalThis, 'missionFixture').failed = true })
    await reopenedRunning.getByRole('button', { name: 'Running chats', exact: true }).click()
    await expect(reopenedRunning.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await expect(reopenedPanel.getByRole('region', { name: 'Connections' }).getByLabel('Integration status')).toContainText('Codex')
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
