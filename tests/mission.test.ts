import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { AsanaTask } from '../src/shared/domain'
import type { LiveRuntime } from '../src/shared/codex-live'
import { defaultWidgets, missionRequest } from '../src/shared/mission'
import { openWorkItems } from '../src/main/database/work-items'
import { asanaDeadlines, attentionEntries } from '../src/renderer/features/mission/attention'
import { threadId, turnId } from './fixtures/codex'

const now = '2026-12-02T10:30:00.000Z'

it('deduplicates terminal turns and lets live reads supersede the same saved result', () => {
  const watch = { id: threadId, unread: true, result: { outcome: 'failed' as const, turnId, recordedAt: now } }
  const base = { id: threadId, running: false, attention: false, unread: true, failed: true, lastTurnId: turnId }
  const terminal: LiveRuntime = { ...base, signals: [{ key: turnId, kind: 'failed', at: now }] }
  const input = { saved: [watch, watch], deadlines: [], titleFor: () => 'Checkout retry', archived: () => false }
  const [onlySaved] = attentionEntries({ ...input, live: [] })
  const unified = attentionEntries({ ...input, live: [terminal] })
  expect(unified).toMatchObject([{ key: onlySaved.key, source: 'live', severity: 'action', reason: 'Turn failed' }])
  expect(attentionEntries({ ...input, live: [{ ...base, unread: false, signals: [] }] })).toEqual([])
  expect(attentionEntries({ ...input, archived: () => true, live: [terminal] })).toEqual([])
})

it('includes multiple unresolved requests without treating work in progress as an alert', () => {
  const live: LiveRuntime[] = [{ id: threadId, running: true, attention: true, unread: false, failed: false,
    signals: [{ key: '1', kind: 'approval', at: now }, { key: '2', kind: 'question', at: now }] },
    { id: turnId, running: true, attention: false, unread: false, failed: false, signals: [] }]
  const task = (id: string, dueOn: string | null, completed = false): AsanaTask => ({
    ref: { scope: '100', id }, title: id, dueOn, completed, project: null, status: null
  })
  const deadlines = asanaDeadlines([task('overdue', '2026-12-01'), task('today', '2026-12-02'),
    task('upcoming', '2026-12-07'), task('later', '2026-12-10'), task('completed', '2026-12-01', true)], '2026-12-02', '2026-12-09')
  expect(deadlines.map(({ timing }) => timing)).toEqual(['overdue', 'today', 'upcoming'])
  const alerts = attentionEntries({ live, deadlines, saved: [], titleFor: () => 'Checkout retry', archived: () => false })
  expect(alerts.map(({ reason }) => reason)).toEqual(expect.arrayContaining(['Approval requested', 'Question from Codex', 'Due today', 'Overdue']))
  expect(new Set(alerts.map(({ key }) => key)).size).toBe(4)
})

it('persists widget order and acknowledgement in one app profile and supports undo', async () => {
  const home = await mkdtemp(join(tmpdir(), 'workbench-mission-'))
  const profile = join(home, 'workbench.sqlite')
  try {
    const store = openWorkItems(profile)
    const reordered = [...defaultWidgets].reverse().map((widget) =>
      widget.id === 'running' ? { ...widget, collapsed: true, enabled: false } : widget)
    expect(missionRequest.safeParse({ action: 'configure', widgets: [...reordered.slice(1), reordered[1]] }).success).toBe(false)
    store.mission({ action: 'configure', widgets: reordered })
    store.mission({ action: 'acknowledge', key: 'approval:1', acknowledged: true })
    store.mission({ action: 'acknowledge', key: 'approval:1', acknowledged: true })
    store.close()
    const reopened = openWorkItems(profile)
    try {
      expect(reopened.mission({ action: 'read' })).toEqual({ widgets: reordered, acknowledged: ['approval:1'] })
      expect(reopened.mission({ action: 'acknowledge', key: 'approval:1', acknowledged: false }).acknowledged).toEqual([])
    } finally { reopened.close() }
    const raw = new DatabaseSync(profile)
    try { raw.prepare('UPDATE mission_settings SET widgets = ?').run(JSON.stringify(reordered.slice(0, 1))) } finally { raw.close() }
    const upgraded = openWorkItems(profile)
    try {
      const expected = [reordered[0], ...defaultWidgets.filter(({ id }) => id !== reordered[0].id)]
      expect(upgraded.mission({ action: 'read' }).widgets).toEqual(expected)
    } finally { upgraded.close() }
    const study = openWorkItems(join(home, 'study.sqlite'))
    try { expect(study.mission({ action: 'read' })).toEqual({ widgets: defaultWidgets, acknowledged: [] }) } finally { study.close() }
  } finally { await rm(home, { force: true, recursive: true }) }
})
