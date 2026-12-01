import type { LinkedCodexActivity } from '../../../shared/codex-tracking'

export const workActivityLabels = {
  attention: 'Needs attention',
  unread: 'Unread response',
  pending: 'Pending'
}
export type WorkActivityStatus = keyof typeof workActivityLabels
export const workActivityStatuses = ['attention', 'unread', 'pending'] as const

export function workActivity(entries: (LinkedCodexActivity | undefined)[]) {
  const found = new Set<WorkActivityStatus>()
  for (const activity of entries) {
    if (activity?.pending) found.add('pending')
    if (activity?.unread && activity.result) found.add(activity.result.outcome === 'finished' ? 'unread' : 'attention')
  }
  return workActivityStatuses.filter((status) => found.has(status))
}

export function WorkActivityDots({ value, showLabels = false }: {
  value: WorkActivityStatus[]
  showLabels?: boolean
}) {
  return value.length > 0 && <span className="activity-indicators">
    {value.map((status) => <span key={status} className="activity-indicator" title={workActivityLabels[status]}>
      <span className="activity-dot" data-activity={status} aria-hidden="true" />
      <span className={showLabels ? undefined : 'sr-only'}>{workActivityLabels[status]}</span>
    </span>)}
  </span>
}
