import type { z } from 'zod'
import type { AsanaTask, CodexConversation, CodexHistory, TodoistTask, codexCapabilities, serviceStatus } from '../../shared/domain'

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface Listing<T> {
  status: z.infer<typeof serviceStatus>
  list(cursor?: string): Promise<Page<T>>
}

export interface AsanaAdapter extends Listing<AsanaTask> {
  readonly provider: 'asana'
}

export interface CodexAdapter extends Listing<CodexConversation> {
  readonly provider: 'codex'
  readonly capabilities: z.infer<typeof codexCapabilities>
  history?(id: string): Promise<CodexHistory | null>
}

export interface TodoistAdapter extends Listing<TodoistTask> {
  readonly provider: 'todoist'
}

export interface Integrations {
  asana: AsanaAdapter
  codex: CodexAdapter
  todoist: TodoistAdapter
}

export const unavailableCodexCapabilities = {
  discovery: 'unavailable', history: 'unavailable', openInDesktop: 'unavailable', newDraft: 'unavailable',
  create: 'unavailable', submit: 'unavailable', queue: 'unavailable', steer: 'unavailable',
  interrupt: 'unavailable', events: 'unavailable'
} as const satisfies CodexAdapter['capabilities']
