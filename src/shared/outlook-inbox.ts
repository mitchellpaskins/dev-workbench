import { z } from 'zod'
import { outlookAccount, outlookRegistration } from './outlook'

export const inboxId = z.string().min(1).max(2048)
const inboxMessage = z.strictObject({
  id: inboxId, subject: z.string().max(500), sender: z.string().max(500),
  receivedAt: z.iso.datetime(), preview: z.string().max(255), isRead: z.boolean(), canOpen: z.boolean()
})
export const outlookInboxSnapshot = z.strictObject({
  state: z.enum(['unavailable', 'disconnected', 'connected', 'reconnect']),
  account: outlookAccount.nullable(),
  recent: z.array(inboxMessage),
  unread: z.array(inboxMessage),
  updatedAt: z.iso.datetime().nullable(),
  error: z.string().nullable()
})
const outlookInboxRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('refresh') }),
  z.strictObject({ action: z.literal('connect'), registration: outlookRegistration }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('open'), accountId: inboxId, id: inboxId }),
  z.strictObject({ action: z.literal('set-read'), accountId: inboxId, id: inboxId, isRead: z.boolean() })
])
export const outlookInboxArgs = z.tuple([outlookInboxRequest])
export const outlookInboxChannel = 'workbench:outlook-inbox'
export type OutlookInboxRequest = z.infer<typeof outlookInboxRequest>
export type OutlookInboxSnapshot = z.infer<typeof outlookInboxSnapshot>
export type OutlookMessage = z.infer<typeof inboxMessage>
