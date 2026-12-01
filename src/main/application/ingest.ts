import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { CodexIngestInput, CodexIngestReply } from '../../shared/codex-send'
import type { WorkspaceStore } from '../database/work-items'
import type { codexDirectSend } from '../integrations/codex/send'

export function ingestWorkItem(store: WorkspaceStore, codex: Pick<ReturnType<typeof codexDirectSend>, 'configured' | 'startLinked'>) {
  const inProgress = new Set<string>()
  return async ({ itemId, updatedAt, text, useRepository }: CodexIngestInput): Promise<CodexIngestReply> => {
    if (!codex.configured) return { status: 'unavailable' }
    const item = store.find(itemId)
    const ref = { kind: 'work-item', scope: 'local', id: itemId } as const
    const ticket = item?.asana
    if (!item || !ticket || store.isArchived(ref) || store.ticketHasChat(ticket)) return { status: 'ineligible' }
    const ticketKey = JSON.stringify([ticket.scope, ticket.id])
    if (inProgress.has(ticketKey)) return { status: 'busy' }
    if (item.updatedAt !== updatedAt) return { status: 'conflict' }
    inProgress.add(ticketKey)
    try {
      const cwd = useRepository ? item.repository?.path : undefined
      if (cwd && (!isAbsolute(cwd) || !(await stat(cwd).catch(() => null))?.isDirectory())) {
        return { status: 'invalid-path' }
      }
      return await codex.startLinked(text, cwd, (id) => store.linkInitialChat(item, id))
    } finally {
      inProgress.delete(ticketKey)
    }
  }
}
