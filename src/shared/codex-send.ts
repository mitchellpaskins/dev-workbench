import { z } from 'zod'

export const codexSendChannel = 'workbench:codex-send'
const message = z.strictObject({ id: z.uuid(), text: z.string().max(16000).refine((text) => Boolean(text.trim())) })
export const codexSendRequest = z.tuple([message])
export const codexSendReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('sent'), turnId: z.string().min(1).max(128) }),
  z.strictObject({ status: z.enum(['unavailable', 'not-loaded', 'busy', 'rejected', 'unconfirmed']) })
])
export type CodexSendInput = z.infer<typeof message>
export type CodexSendReply = z.infer<typeof codexSendReply>
