import { z } from 'zod'
import { basename } from 'node:path'
import { approvalDecision, type LiveItem, type LivePrompt } from '../../../shared/codex-live.ts'

const itemSchema = z.object({
  id: z.string(), type: z.string(), text: z.string().optional(), status: z.string().optional(),
  command: z.string().optional(), cwd: z.string().optional(), aggregatedOutput: z.string().nullable().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional(), path: z.string().optional() })).optional(),
  changes: z.array(z.object({ path: z.string(), diff: z.string().optional() })).optional(),
  tool: z.string().optional(), server: z.string().optional(), query: z.string().optional()
})
const activityTitles: Record<string, string> = {
  commandExecution: 'Command', fileChange: 'File changes', mcpToolCall: 'MCP tool',
  dynamicToolCall: 'Tool call', collabAgentToolCall: 'Agent activity',
  webSearch: 'Web search', imageView: 'Image viewed', imageGeneration: 'Image generated',
  enteredReviewMode: 'Review started', exitedReviewMode: 'Review finished', contextCompaction: 'Context compacted'
}
export const textLimit = 24000
const truncated = '\n[Output truncated]'

export function displayItem(raw: unknown, limit = textLimit): LiveItem | undefined {
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) return
  const { id, type, text, status, command, cwd, aggregatedOutput, content, changes, tool, server, query } = parsed.data
  if (type === 'userMessage') return {
    id, kind: 'user', title: 'You',
    text: (content ?? []).flatMap(({ text }) => text ?? []).join('\n').slice(0, limit),
    images: (content ?? []).flatMap(({ type, path }) =>
      type === 'localImage' ? [path ? basename(path) : 'Image'] : type === 'image' ? ['Image'] : [])
  }
  if (type === 'agentMessage' || type === 'plan') return {
    id, kind: type === 'plan' ? 'plan' : 'assistant', title: type === 'plan' ? 'Plan' : 'Codex', text: (text ?? '').slice(0, limit)
  }
  if (!Object.hasOwn(activityTitles, type)) return
  const files = changes?.map(({ path, diff }) => [path, diff].filter(Boolean).join('\n')).join('\n\n')
  const detail = [command, cwd, aggregatedOutput, files, [server, tool].filter(Boolean).join(' / '), query]
    .filter(Boolean).join('\n')
  const streamingCommand = type === 'commandExecution' && !aggregatedOutput && status === 'inProgress' && detail
  const display = streamingCommand ? detail + '\n' : detail
  return {
    id, kind: 'activity', title: activityTitles[type], status,
    text: display.length <= limit ? display : display.slice(0, limit - truncated.length) + truncated
  }
}

const requestDetails = z.object({
  itemId: z.string().optional(), reason: z.string().nullable().optional(),
  command: z.string().nullable().optional(), cwd: z.string().nullable().optional(),
  grantRoot: z.string().nullable().optional(),
  networkApprovalContext: z.object({ host: z.string(), protocol: z.string() }).nullable().optional(),
  availableDecisions: z.array(z.unknown()).nullable().optional()
})
const questions = z.object({
  questions: z.array(z.object({
    id: z.string(), header: z.string(), question: z.string(),
    options: z.array(z.object({ label: z.string(), description: z.string() })).nullable().optional(),
    isOther: z.boolean().optional(), isSecret: z.boolean().optional()
  })).min(1).max(25)
})

export function displayPrompt(method: string, id: string | number, raw: unknown, items: LiveItem[]): LivePrompt | undefined {
  if (method === 'item/tool/requestUserInput') {
    const result = questions.safeParse(raw)
    if (result.success) return { kind: 'question', id, questions: result.data.questions }
    return
  }
  if (method !== 'item/commandExecution/requestApproval' && method !== 'item/fileChange/requestApproval') return
  const result = requestDetails.safeParse(raw)
  if (!result.success) return
  const { itemId, reason, command, cwd, grantRoot, networkApprovalContext, availableDecisions } = result.data
  const title = networkApprovalContext ? 'Network access approval' :
    method === 'item/fileChange/requestApproval' ? 'File change approval' : 'Command approval'
  const context = networkApprovalContext ? networkApprovalContext.protocol + ' · ' + networkApprovalContext.host :
    command ? [command, cwd].filter(Boolean).join('\n') : items.find((item) => item.id === itemId)?.text
  const decisions = approvalDecision.options.filter((decision) => !availableDecisions || availableDecisions.includes(decision))
  // Require a meaningful target before offering a grant. Decline and cancel can still resolve the request.
  const allowed = context && context.length <= textLimit && !context.endsWith(truncated)
    ? decisions : decisions.filter((decision) => decision === 'decline' || decision === 'cancel')
  if (!allowed.length) return
  return {
    kind: 'approval', id, title, decisions: allowed,
    detail: [context, grantRoot, reason].filter(Boolean).join('\n\n').slice(0, textLimit * 2)
  }
}
