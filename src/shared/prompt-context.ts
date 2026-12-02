import type { AsanaTask, CodexConversation, TodoistTask, WorkItem } from './domain'

const variablePattern = /\{\{([^{}]+)\}\}/g
export const contextVariables = [
  'ticket.title', 'ticket.description', 'ticket.url', 'ticket.status', 'ticket.acceptanceCriteria',
  'workItem.title', 'workItem.notes', 'repository.path', 'repository.branch',
  'conversation.title', 'todoist.openTasks'
] as const

export function findVariables(body: string) {
  return [...new Set(Array.from(body.matchAll(variablePattern), (match) => match[1].trim()).filter(Boolean))]
}

export function resolvePrompt(body: string, context: Readonly<Record<string, string | undefined>>) {
  const missing = new Set<string>()
  const text = body.replace(variablePattern, (placeholder, raw: string) => {
    const key = raw.trim()
    const value = Object.hasOwn(context, key) ? context[key] : undefined
    if (value !== undefined) return value
    missing.add(key)
    return placeholder
  })
  return { text, missing: [...missing] }
}

export function promptContext(
  item?: WorkItem, ticket?: AsanaTask, conversation?: CodexConversation, tasks: TodoistTask[] = [],
  checkout?: { path: string; branch: string }
) {
  const branches = item?.repository?.branches ?? []
  const branch = checkout?.branch ?? conversation?.git?.branch ?? (branches.length === 1 ? branches[0] : undefined)
  return {
    'ticket.title': ticket?.title,
    'ticket.description': ticket?.description,
    'ticket.url': ticket?.url,
    'ticket.status': ticket?.status ?? undefined,
    'ticket.acceptanceCriteria': ticket?.acceptanceCriteria,
    'workItem.title': item?.title ?? ticket?.title,
    'workItem.notes': item?.notes || (item || ticket ? 'None' : undefined),
    'repository.path': checkout?.path ?? item?.repository?.path,
    'repository.branch': branch,
    'conversation.title': conversation?.title ?? undefined,
    'todoist.openTasks': item?.todoist.length === tasks.length
      ? tasks.filter(({ completed }) => !completed).map(({ title }) => '- ' + title).join('\n') || 'None'
      : undefined
  } satisfies Partial<Record<typeof contextVariables[number], string | undefined>>
}
