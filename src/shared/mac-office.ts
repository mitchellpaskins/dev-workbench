import { z } from 'zod'

const service = z.enum(['mail', 'calendar'])
const id = z.string().min(1).max(2048)
export const macSource = z.strictObject({ id, title: z.string().max(500), detail: z.string().max(500) })
export const macEvent = z.strictObject({
  id, title: z.string().max(500), startsAt: z.iso.datetime(), endsAt: z.iso.datetime(),
  allDay: z.boolean(), awaitingResponse: z.boolean(), canJoin: z.boolean()
})
export const macMessage = z.strictObject({
  id, version: id, title: z.string().max(500), sender: z.string().max(500),
  receivedAt: z.iso.datetime(), preview: z.string().max(255), isRead: z.boolean()
})
const base = {
  available: z.boolean(), source: macSource.nullable(), choices: z.array(macSource).max(200),
  updatedAt: z.iso.datetime().nullable(), error: z.string().nullable()
}
export const macOfficeReply = z.discriminatedUnion('service', [
  z.strictObject({ service: z.literal('calendar'), ...base, dayStart: z.iso.datetime().nullable(), events: z.array(macEvent).max(300) }),
  z.strictObject({ service: z.literal('mail'), ...base, recent: z.array(macMessage).max(15), unread: z.array(macMessage).max(15) })
])
const request = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read'), service }),
  z.strictObject({ action: z.literal('refresh'), service }),
  z.strictObject({ action: z.literal('discover'), service }),
  z.strictObject({ action: z.literal('disconnect'), service }),
  z.strictObject({ action: z.literal('select'), service, id }),
  z.strictObject({ action: z.literal('open-app'), service }),
  z.strictObject({ action: z.literal('join'), service: z.literal('calendar'), sourceId: id, id }),
  z.strictObject({ action: z.literal('open-message'), service: z.literal('mail'), sourceId: id, id, version: id }),
  z.strictObject({ action: z.literal('set-read'), service: z.literal('mail'), sourceId: id, id, version: id, isRead: z.boolean() })
])
export const macOfficeArgs = z.tuple([request])
export const macOfficeChannel = 'workbench:mac-office'
export type MacOfficeAction = z.infer<typeof request>
export type MacOfficeReply = z.infer<typeof macOfficeReply>
export type MacSource = z.infer<typeof macSource>
export type MacMessage = z.infer<typeof macMessage>
export type MacEvent = z.infer<typeof macEvent>
