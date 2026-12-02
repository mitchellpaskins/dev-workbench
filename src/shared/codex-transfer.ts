import { z } from 'zod'
import { workItem } from './domain.ts'

export const codexTransferChannel = 'workbench:codex-transfer'
const id = z.uuid()
const source = { id, workId: id.optional() }
const nextAction = z.string().trim().max(1200)
export const codexTransferRequest = z.tuple([z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('inspect'), ...source }),
  z.strictObject({ action: z.literal('open-existing'), ...source }),
  z.strictObject({ action: z.literal('export-draft'), ...source, nextAction }),
  z.strictObject({ action: z.literal('link'), ...source, destination: id })
])])
export const codexTransferReply = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('context'), desktopAvailable: z.boolean(), sameChat: z.boolean(), busy: z.boolean(),
    title: z.string(), workspace: z.string().nullable(), branch: z.string().nullable(),
    workId: id.optional(), ticket: z.string().nullable(), checklist: z.array(z.object({ text: z.string(), done: z.boolean() }))
  }),
  z.object({ status: z.literal('exported'), path: z.string(), opened: z.boolean(), prompt: z.string(), partial: z.boolean() }),
  z.object({ status: z.literal('linked'), item: workItem }),
  z.object({ status: z.enum(['unavailable', 'not-found', 'conflict', 'cancelled', 'opened', 'busy', 'history-unavailable', 'save-failed']) })
])
export type CodexTransferRequest = z.infer<typeof codexTransferRequest>[0]
export type CodexTransferReply = z.infer<typeof codexTransferReply>
