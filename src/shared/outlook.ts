import { z } from 'zod'

export const outlookRegistration = z.strictObject({ clientId: z.uuid(), tenantId: z.uuid().nullable() })
export type OutlookRegistration = z.infer<typeof outlookRegistration>

const timestamp = z.iso.datetime()
const eventId = z.string().min(1).max(2048)
const eventVersion = z.string().min(1).max(2048)
export const outlookAccount = z.strictObject({ id: eventId, address: z.string().min(1).max(500) })
export const invitationDecision = z.enum(['accept', 'tentative', 'decline'])
export type InvitationDecision = z.infer<typeof invitationDecision>
const invitation = z.strictObject({
  organizer: z.string().max(500).nullable(), version: eventVersion.nullable(),
  decision: invitationDecision.nullable(), conflicts: z.array(z.string().max(500)).max(3),
  progress: z.strictObject({ decision: invitationDecision, state: z.enum(['submitted', 'unverified']) }).nullable()
})
export type InvitationProgress = NonNullable<z.infer<typeof invitation>['progress']>
const calendarEvent = z.strictObject({
  id: eventId, title: z.string().min(1).max(500), startsAt: timestamp, endsAt: timestamp,
  allDay: z.boolean(), awaitingResponse: z.boolean(), canOpen: z.boolean(), canJoin: z.boolean(),
  invitation: invitation.optional()
})
export const outlookSnapshot = z.strictObject({
  state: z.enum(['unavailable', 'disconnected', 'connected', 'reconnect']),
  responseAccount: outlookAccount.nullable(),
  updatedAt: timestamp.nullable(),
  dayStart: timestamp.nullable(),
  events: z.array(calendarEvent),
  error: z.string().nullable()
})
const outlookRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('refresh') }),
  z.strictObject({ action: z.literal('connect'), registration: outlookRegistration }),
  z.strictObject({ action: z.literal('enable-responses') }),
  z.strictObject({
    action: z.literal('respond'), accountId: eventId, id: eventId, version: eventVersion,
    decision: invitationDecision, sendResponse: z.boolean()
  }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('open'), id: eventId, target: z.enum(['event', 'meeting']) })
])
export const outlookArgs = z.tuple([outlookRequest])
export const outlookChannel = 'workbench:outlook'
export type OutlookSnapshot = z.infer<typeof outlookSnapshot>
export type OutlookRequest = z.infer<typeof outlookRequest>

export function calendarDay(now: Date) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { start: start.toISOString(), end: end.toISOString() }
}
