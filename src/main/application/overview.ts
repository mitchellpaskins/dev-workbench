import type { z } from 'zod'
import { asanaTask, codexConversation, defaultPreferences, todoistTask } from '../../shared/domain'
import type { WorkbenchSnapshot } from '../../shared/ipc'
import type { WorkItems } from '../database/work-items'
import type { Integrations, Listing } from '../integrations/ports'

async function overviewList<T>(adapter: Listing<T>, schema: z.ZodType<T[]>) {
  const { status } = adapter
  if (status.state === 'disconnected') return { ...status, items: [] }
  try {
    return { ...status, items: schema.parse((await adapter.list()).items) }
  } catch {
    return { state: 'degraded' as const, detail: 'Could not load the service overview.', items: [] }
  }
}

export async function readOverview(
  mode: WorkbenchSnapshot['mode'],
  workItems: WorkItems,
  integrations: Integrations,
  preferences = defaultPreferences,
  product: WorkbenchSnapshot['product'] = 'workbench'
): Promise<WorkbenchSnapshot> {
  const { asana, codex, todoist } = integrations
  const [asanaResult, codexResult, todoistResult] = await Promise.all([
    overviewList(asana, asanaTask.array()),
    overviewList(codex, codexConversation.array()),
    overviewList(todoist, todoistTask.array())
  ])
  return {
    mode, product,
    preferences,
    workItems: workItems.list(),
    asana: { state: asanaResult.state, detail: asanaResult.detail, tasks: asanaResult.items },
    codex: {
      state: codexResult.state, detail: codexResult.detail,
      capabilities: codex.capabilities, conversations: codexResult.items
    },
    todoist: { state: todoistResult.state, detail: todoistResult.detail, tasks: todoistResult.items }
  }
}
