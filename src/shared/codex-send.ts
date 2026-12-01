import { z } from 'zod'
import { workItem } from './domain.ts'

export const codexSendChannel = 'workbench:codex-send'
const message = z.strictObject({ id: z.uuid(), text: z.string().max(16000).refine((text) => Boolean(text.trim())) })
export const codexSendRequest = z.tuple([message])
export const codexSendReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('sent'), turnId: z.string().min(1).max(128) }),
  z.strictObject({ status: z.enum(['unavailable', 'not-loaded', 'busy', 'rejected', 'unconfirmed']) })
])
export type CodexSendInput = z.infer<typeof message>
export type CodexSendReply = z.infer<typeof codexSendReply>

export const codexIngestChannel = 'workbench:codex-ingest'
const ingest = z.strictObject({
  itemId: z.uuid(),
  updatedAt: z.iso.datetime(),
  text: message.shape.text,
  useRepository: z.boolean()
})
export const codexIngestRequest = z.tuple([ingest])
export type CodexIngestInput = z.infer<typeof ingest>

export const codexIngestReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('linked'), item: workItem,
    delivery: z.enum(['sent', 'rejected', 'unconfirmed']) }),
  z.strictObject({ status: z.enum(['unavailable', 'ineligible', 'invalid-path', 'conflict', 'busy', 'rejected', 'unconfirmed']) })
])
export type CodexIngestReply = z.infer<typeof codexIngestReply>
