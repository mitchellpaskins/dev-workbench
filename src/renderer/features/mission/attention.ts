import { localCodexThreadId, type CodexWatch } from '../../../shared/codex-tracking'
import type { LiveRuntime, LiveSignal } from '../../../shared/codex-live'
import type { AsanaTask, ExternalRef } from '../../../shared/domain'

import { githubRefKey, type GitHubRef, type GitHubSnapshot } from '../../../shared/github'

type ChatDestination = { kind: 'chat'; id: string; live: boolean }
export type AttentionTarget = ChatDestination | { kind: 'asana'; ref: ExternalRef } | { kind: 'github'; ref: GitHubRef }
export type Deadline = {
  key: string; title: string; dueOn: string; timing: 'overdue' | 'today' | 'upcoming'; ref: ExternalRef
}
export type AttentionEntry = {
  key: string; title: string; reason: string; at: string | null
  severity: 'action' | 'unread'; source: 'live' | 'saved' | 'asana' | 'github'; target: AttentionTarget
}

const reasons: Record<LiveSignal['kind'], string> = {
  approval: 'Approval requested', question: 'Question from Codex', waiting: 'Waiting for input',
  queue: 'Queued follow-up needs review', failed: 'Turn failed', interrupted: 'Turn interrupted', reply: 'Unread response'
}

export function localDate(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

export function asanaDeadlines(tasks: AsanaTask[], today: string, through: string): Deadline[] {
  return tasks.flatMap(({ ref, dueOn, title, completed }) => {
    if (!dueOn || completed || dueOn > through) return []
    return [{
      key: JSON.stringify(['asana', ref.scope, ref.id, 'deadline', dueOn]), title, dueOn, ref,
      timing: dueOn < today ? 'overdue' as const : dueOn === today ? 'today' as const : 'upcoming' as const
    }]
  }).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title))
}

export function attentionEntries({ live, saved, deadlines, titleFor, archived, github }: {
  live: LiveRuntime[]; saved: Pick<CodexWatch, 'id' | 'unread' | 'result'>[]; deadlines: Deadline[]
  titleFor: (id: string) => string
  archived: (id: string) => boolean
  github?: GitHubSnapshot
}): AttentionEntry[] {
  const entries = new Map<string, AttentionEntry>()
  const runtime = new Map(live.map((chat) => [chat.id.toLowerCase(), chat]))
  const turnKey = (id: string, turn: string) => JSON.stringify(['codex', id, 'turn', turn])
  function addChat(id: string, key: string, kind: LiveSignal['kind'], at: string | null, source: 'live' | 'saved') {
    if (archived(id)) return
    entries.set(key, { key, title: titleFor(id), at, reason: reasons[kind], severity: kind === 'reply' ? 'unread' : 'action',
      source, target: { kind: 'chat', id, live: source === 'live' } })
  }
  for (const watch of saved) {
    const id = localCodexThreadId(watch.id)
    const result = watch.result
    if (!id || !watch.unread || !result || runtime.get(id)?.lastTurnId === result.turnId) continue
    addChat(id, turnKey(id, result.turnId), result.outcome === 'finished' ? 'reply' : result.outcome, result.recordedAt, 'saved')
  }
  for (const chat of live) {
    const id = chat.id.toLowerCase()
    for (const signal of chat.signals ?? []) {
      const terminal = ['reply', 'failed', 'interrupted'].includes(signal.kind)
      const key = terminal ? turnKey(id, signal.key) : JSON.stringify(['codex', id, signal.kind, signal.key])
      addChat(id, key, signal.kind, signal.at, 'live')
    }
  }
  for (const { key, title, dueOn, timing, ref } of deadlines) {
    if (timing === 'upcoming') continue
    entries.set(key, { key, title, at: dueOn, reason: timing === 'today' ? 'Due today' : 'Overdue', severity: 'action',
      source: 'asana', target: { kind: 'asana', ref } })
  }
  if (github?.settings.enabled && github.account) {
    for (const row of github.rows.filter(({ categories }) => categories.includes('review'))) {
      const key = JSON.stringify(['github', github.account.id, githubRefKey(row.ref), row.reviewId])
      entries.set(key, { key, title: row.title, reason: 'GitHub review requested', at: row.updatedAt,
        severity: 'action', source: 'github', target: { kind: 'github', ref: row.ref } })
    }
  }
  return [...entries.values()].sort((a, b) => Number(a.severity === 'unread') - Number(b.severity === 'unread') ||
    (b.at ?? '').localeCompare(a.at ?? '') || a.key.localeCompare(b.key))
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const activityFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const deadlineDate = (value: string) => dateFormat.format(new Date(Number(value.slice(0, 4)),
  Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))))
export const attentionDate = (value: string) => value.length === 10 ? deadlineDate(value) : activityFormat.format(new Date(value))
