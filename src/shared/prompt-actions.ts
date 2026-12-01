import type { AsanaTask, WorkItem } from './domain'

export const promptActions = {
  ingest: {
    label: 'Ingest',
    roles: ['investigation', 'planning'],
    instruction: 'Summarise the task, identify dependencies and unknowns, and propose a checklist of jobs. Focus on understanding and organising the work.'
  },
  review: {
    label: 'Review',
    roles: ['review', 'testing'],
    instruction: 'Review available work against the task and its acceptance criteria. Report actionable findings with evidence, verification gaps, and any work you could not verify.'
  },
  deliberate: {
    label: 'Deliberate and update',
    roles: ['planning', 'general'],
    instruction: (hasAsana: boolean) => 'Compare viable approaches and recommend the next step. ' +
      (hasAsana ? 'Draft a concise Asana progress update' : 'Draft a concise progress update for this work item') +
      ' covering decisions, blockers, next steps, and suggested checklist changes. Return the draft for my review.'
  }
} as const

export type PromptAction = keyof typeof promptActions

function excerpt(value: string | undefined | null, limit: number) {
  const text = value?.trim() ?? ''
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text
}

export function draftPromptAction(action: PromptAction, { item, ticket }: { item?: WorkItem; ticket?: AsanaTask }) {
  const { label, instruction } = promptActions[action]
  const description = excerpt(ticket?.description, item ? 6500 : 9500)
  const criteria = excerpt(ticket?.acceptanceCriteria, item ? 3000 : 4000)
  const ticketTitle = excerpt(ticket?.title, 500)
  const ticketId = ticket?.ref.id ?? item?.asana?.id
  const url = excerpt(ticket?.url, 1000)
  const notes = excerpt(item?.notes, 1800)
  const path = excerpt(item?.repository?.path, 700)
  const branches = excerpt(item?.repository?.branches.join(', '), 250)
  return [
    label,
    typeof instruction === 'function' ? instruction(Boolean(ticketId)) : instruction,
    ticketId && 'Asana task\n' + (ticketTitle || ticketId) + (url ? '\n' + url : ''),
    description && 'Description\n' + description,
    criteria && 'Acceptance criteria\n' + criteria,
    item && 'Work item\n' + excerpt(item.title, 450),
    notes && 'Work item notes\n' + notes,
    path && 'Repository\n' + path + (branches ? '\nBranches: ' + branches : '')
  ].filter(Boolean).join('\n\n')
}
