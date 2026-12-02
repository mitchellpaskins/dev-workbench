import { z } from 'zod'
import { workItem } from './domain.ts'
import { workspaceReference } from './transcript-links.ts'
import { reviewFeedback, reviewFile, reviewFileKey, reviewPatch } from './codex-review.ts'
import { chatWorktree, checkoutOptions, checkoutSource, worktreeChoice } from './codex-worktree.ts'

export const codexLiveChannel = 'workbench:codex-live'
const thread = { id: z.uuid() }
const version = workItem.pick({ id: true, updatedAt: true })
const text = z.string().trim().max(16000)
const modelName = z.string().min(1).max(256)
const effortName = z.string().min(1).max(64)
export const maxLiveImages = 8
const message = { text, imageIds: z.array(z.uuid()).max(maxLiveImages).optional() }
const turnMessage = { ...message, model: modelName.optional(), effort: effortName.optional() }
const queueId = { queueId: z.uuid() }
const turnId = z.string().min(1).max(128)
const rpcId = z.union([z.string().min(1).max(256), z.number()])
export const approvalDecision = z.enum(['accept', 'acceptForSession', 'decline', 'cancel'])
const answers = z.record(z.string(), z.string().min(1).max(4000).refine((value) => Boolean(value.trim())))
export const codexLiveAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), work: version.optional(), worktree: worktreeChoice.optional() }),
  z.strictObject({ action: z.literal('checkout-options'), source: checkoutSource }),
  z.strictObject({ action: z.literal('pick-checkout') }),
  z.strictObject({ action: z.literal('worktree-info'), ...thread }),
  z.strictObject({ action: z.literal('remove-worktree'), ...thread }),
  z.strictObject({ action: z.literal('open'), ...thread }),
  z.strictObject({ action: z.literal('read'), ...thread, revision: z.number().optional() }),
  z.strictObject({ action: z.literal('older'), ...thread }),
  z.strictObject({ action: z.literal('models'), ...thread }),
  z.strictObject({ action: z.literal('pick-images'), ...thread, existing: z.array(z.uuid()).max(maxLiveImages) }),
  z.strictObject({ action: z.literal('pick-files'), ...thread }),
  z.strictObject({ action: z.literal('preview-file'), ...thread, ref: workspaceReference }),
  z.strictObject({ action: z.literal('open-web-link'), ...thread, url: z.string().max(4096) }),
  z.strictObject({ action: z.literal('review-files'), ...thread }),
  z.strictObject({ action: z.literal('review-patch'), ...thread, file: reviewFileKey }),
  z.strictObject({ action: z.literal('review-feedback'), ...thread, feedback: reviewFeedback }),
  z.strictObject({ action: z.literal('discard-image'), ...thread, imageId: z.uuid() }),
  z.strictObject({ action: z.literal('send'), ...thread, ...turnMessage }),
  z.strictObject({ action: z.literal('steer'), ...thread, ...message, turnId }),
  z.strictObject({ action: z.literal('queue'), ...thread, ...turnMessage, turnId }),
  z.strictObject({ action: z.literal('edit-queue-start'), ...thread, ...queueId }),
  z.strictObject({ action: z.literal('edit-queued'), ...thread, ...queueId, text }),
  z.strictObject({ action: z.literal('edit-queue-cancel'), ...thread, ...queueId }),
  z.strictObject({ action: z.literal('cancel-queued'), ...thread, ...queueId }),
  z.strictObject({ action: z.literal('send-queued'), ...thread, ...queueId }),
  z.strictObject({ action: z.literal('stop'), ...thread, turnId }),
  z.strictObject({ action: z.literal('approve'), ...thread, requestId: rpcId, decision: approvalDecision }),
  z.strictObject({ action: z.literal('answer'), ...thread, requestId: rpcId, answers }),
  z.strictObject({ action: z.literal('statuses') })
]).refine((value) => {
  if (value.action === 'send' || value.action === 'steer' || value.action === 'queue') {
    return Boolean(value.text || value.imageIds?.length)
  }
  return true
})
export const codexLiveRequest = z.tuple([codexLiveAction])
export type CodexLiveAction = z.infer<typeof codexLiveAction>

export const liveItem = z.object({
  id: z.string(),
  kind: z.enum(['user', 'assistant', 'plan', 'activity']),
  title: z.string(),
  text: z.string(),
  status: z.string().optional(),
  images: z.array(z.string()).optional()
})
export const liveModel = z.object({
  model: modelName,
  displayName: z.string(),
  defaultEffort: effortName.nullable(),
  efforts: z.array(z.object({ value: effortName, description: z.string() })),
  supportsImages: z.boolean(),
  isDefault: z.boolean()
})
const liveImage = z.object({ id: z.uuid(), name: z.string() })
const workspacePreview = z.object({
  path: z.string(),
  line: z.int().positive(),
  startLine: z.int().positive(),
  totalLines: z.int().positive(),
  lines: z.array(z.string()).min(1)
})
const queuedMessage = z.object({
  id: z.uuid(),
  state: z.enum(['queued', 'sending', 'paused', 'unconfirmed']),
  editing: z.boolean(),
  text,
  images: z.array(z.string()),
  detail: z.string().nullable()
})
const question = z.object({
  id: z.string(), header: z.string(), question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string() })).nullable().optional(),
  isOther: z.boolean().optional(), isSecret: z.boolean().optional()
})
const approval = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('approval'), id: rpcId, title: z.string(), detail: z.string(), decisions: z.array(approvalDecision) }),
  z.object({ kind: z.literal('question'), id: rpcId, questions: z.array(question) })
])
const liveSignal = z.object({
  key: z.string().min(1).max(512), at: z.iso.datetime(),
  kind: z.enum(['approval', 'question', 'waiting', 'queue', 'failed', 'interrupted', 'reply'])
})
const runtime = z.object({
  id: z.uuid(), name: z.string().nullable().optional(), running: z.boolean(), attention: z.boolean(), unread: z.boolean(), failed: z.boolean(),
  signals: z.array(liveSignal).optional(), lastTurnId: z.string().max(512).nullish()
})
export type LiveSignal = z.infer<typeof liveSignal>
const chat = z.object({
  ...thread,
  revision: z.number(),
  connected: z.boolean(),
  ready: z.boolean(),
  name: z.string().nullable(),
  cwd: z.string().nullable(),
  model: modelName.nullable().optional(),
  effort: effortName.nullable().optional(),
  running: z.boolean(),
  activeTurnId: z.string().nullable(),
  attention: z.boolean(),
  items: z.array(liveItem),
  approvals: z.array(approval),
  hasOlder: z.boolean(),
  historyUnavailable: z.boolean(),
  notice: z.string().nullable(),
  queue: queuedMessage.nullable().optional()
})
export const codexLiveReply = z.discriminatedUnion('status', [
  z.object({ status: z.literal('chat'), chat }),
  z.object({ status: z.literal('statuses'), chats: z.array(runtime) }),
  z.object({ status: z.literal('created'), id: z.uuid(), item: workItem.optional(), linkConflict: z.boolean().optional() }),
  z.object({ status: z.literal('checkout-options'), options: checkoutOptions }),
  z.object({ status: z.literal('worktree-info'), worktree: chatWorktree.nullable() }),
  z.object({ status: z.literal('worktree-retained'), path: z.string() }),
  z.object({ status: z.literal('sent'), turnId: z.string() }),
  z.object({ status: z.literal('models'), models: z.array(liveModel) }),
  z.object({ status: z.literal('images'), images: z.array(liveImage) }),
  z.object({ status: z.literal('files'), files: z.array(z.string()) }),
  z.object({ status: z.literal('file-preview'), preview: workspacePreview }),
  z.object({ status: z.literal('review-files'), files: z.array(reviewFile), total: z.int().nonnegative() }),
  z.object({ status: z.literal('review-patch'), patch: reviewPatch }),
  z.object({ status: z.literal('review-draft'), text: z.string() }),
  z.object({ status: z.enum([
    'ok', 'unchanged', 'unavailable', 'not-found', 'busy', 'conflict', 'invalid-path', 'rejected', 'unconfirmed',
    'cancelled', 'invalid-attachment', 'invalid-options', 'invalid-message', 'queued',
    'outside-workspace', 'preview-unavailable', 'preview-too-large', 'review-not-git', 'review-stale',
    'review-unavailable', 'review-too-large', 'review-invalid-lines', 'worktree-unavailable', 'worktree-stale',
    'worktree-subdirectory-missing', 'worktree-dirty', 'worktree-detached', 'worktree-missing'
  ]) })
])
export type CodexLiveReply = z.infer<typeof codexLiveReply>
export type LiveChat = z.infer<typeof chat>
export type LiveItem = z.infer<typeof liveItem>
export type LivePrompt = z.infer<typeof approval>
export type LiveRuntime = z.infer<typeof runtime>
export type LiveModel = z.infer<typeof liveModel>
export type LiveImage = z.infer<typeof liveImage>
export type QueuedMessage = z.infer<typeof queuedMessage>
export type WorkspacePreview = z.infer<typeof workspacePreview>
