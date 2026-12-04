import { z } from 'zod'
import { googleAccount } from './google-calendar'

export const inboxId = z.string().min(1).max(2048)
const inboxMessage = z.strictObject({
  id: inboxId, subject: z.string().max(500), sender: z.string().max(500),
  receivedAt: z.iso.datetime(), preview: z.string().max(255), isRead: z.boolean(), canOpen: z.boolean()
})
export const googleInboxSnapshot = z.strictObject({
  state: z.enum(['unavailable', 'disconnected', 'connected', 'reconnect']),
  account: googleAccount.nullable(),
  recent: z.array(inboxMessage),
  unread: z.array(inboxMessage),
  updatedAt: z.iso.datetime().nullable(),
  error: z.string().nullable()
})
const googleInboxRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('refresh') }),
  z.strictObject({ action: z.literal('connect') }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('open'), accountId: inboxId, id: inboxId }),
  z.strictObject({ action: z.literal('set-read'), accountId: inboxId, id: inboxId, isRead: z.boolean() })
])
export const googleInboxArgs = z.tuple([googleInboxRequest])
export const googleInboxChannel = 'workbench:google-inbox'
export type GoogleInboxRequest = z.infer<typeof googleInboxRequest>
export type GoogleInboxSnapshot = z.infer<typeof googleInboxSnapshot>
export type GoogleMessage = z.infer<typeof inboxMessage>
