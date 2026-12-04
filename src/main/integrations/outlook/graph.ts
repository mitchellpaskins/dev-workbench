import { z } from 'zod'
import type { InvitationDecision } from '../../../shared/outlook'
import { OutlookError, OutlookTokenRejected } from './auth'

const calendarUrl = 'https://graph.microsoft.com/v1.0/me/calendarView'
const calendarFields = 'id,subject,start,end,isAllDay,isCancelled,isOrganizer,responseStatus,responseRequested,changeKey,organizer,showAs,webLink,onlineMeeting'
const calendarPreference = 'outlook.timezone="UTC"'
const responseActions = { accept: 'accept', tentative: 'tentativelyAccept', decline: 'decline' } as const
const recordedDecisions = new Map<string, InvitationDecision>([
  ['accepted', 'accept'], ['tentativelyAccepted', 'tentative'], ['declined', 'decline']
])
const eventTime = z.object({ dateTime: z.string(), timeZone: z.literal('UTC') })
const graphEvent = z.object({
  id: z.string().min(1).max(2048), subject: z.string().nullish(), isAllDay: z.boolean(),
  isCancelled: z.boolean(), start: eventTime, end: eventTime, isOrganizer: z.boolean().nullish(),
  responseRequested: z.boolean().nullish(), changeKey: z.string().min(1).max(2048).nullish(),
  organizer: z.object({ emailAddress: z.object({ name: z.string().nullish(), address: z.string().nullish() }).nullish() }).nullish(),
  showAs: z.string().nullish(), responseStatus: z.object({ response: z.string() }).nullish(), webLink: z.string().nullish(),
  onlineMeeting: z.object({ joinUrl: z.string().nullish() }).nullish()
})
const page = z.object({ value: z.array(graphEvent), '@odata.nextLink': z.string().optional() })

const outlookHosts = new Set(['outlook.office.com', 'outlook.office365.com', 'outlook.live.com', 'outlook.cloud.microsoft'])
const meetingHosts = new Set(['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft', 'join.skype.com'])

function providerLink(value: string | null | undefined, hosts: Set<string>) {
  const url = value && URL.parse(value)
  return url && url.protocol === 'https:' && hosts.has(url.hostname) && !url.port && !url.username && !url.password
    ? url.href : null
}

export function outlookWebLink(value: string | null | undefined) {
  return providerLink(value, outlookHosts)
}

function timestamp(value: string) {
  const date = new Date(value + 'Z')
  if (!Number.isFinite(date.getTime())) throw new OutlookError('Microsoft returned an invalid calendar date.')
  return date.toISOString()
}

function normalize(event: z.infer<typeof graphEvent>) {
  const startsAt = timestamp(event.start.dateTime)
  const endsAt = timestamp(event.end.dateTime)
  if (endsAt < startsAt) throw new OutlookError('Microsoft returned an invalid calendar time range.')
  const organizer = event.organizer?.emailAddress
  const awaitingResponse = event.isOrganizer === false && event.responseRequested !== false
    && event.responseStatus?.response === 'notResponded'
  return {
    id: event.id,
    title: event.subject?.trim().slice(0, 500) || '(No subject)',
    startsAt, endsAt,
    allDay: event.isAllDay,
    awaitingResponse,
    version: event.changeKey ?? null,
    organizer: (organizer?.name?.trim() || organizer?.address?.trim())?.slice(0, 500) || null,
    decision: event.isOrganizer === false ? recordedDecisions.get(event.responseStatus?.response ?? '') ?? null : null,
    busy: ['busy', 'oof'].includes(event.showAs ?? ''),
    eventUrl: outlookWebLink(event.webLink),
    meetingUrl: providerLink(event.onlineMeeting?.joinUrl, meetingHosts)
  }
}
export type CalendarRecord = ReturnType<typeof normalize>

export async function readCalendar(request: typeof fetch, token: string, day: { start: string; end: string }, cancel?: AbortSignal) {
  const first = new URL(calendarUrl)
  first.search = new URLSearchParams({
    startDateTime: day.start, endDateTime: day.end, '$top': '100',
    '$select': calendarFields
  }).toString()
  const events = new Map<string, CalendarRecord>()
  let next: URL | null = first
  const seen = new Set<string>()
  const timeout = AbortSignal.timeout(15_000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  while (next) {
    if (next.origin + next.pathname !== calendarUrl || next.username || next.password
      || seen.has(next.href) || seen.size >= 20) throw new OutlookError('Microsoft returned incomplete calendar pages.')
    seen.add(next.href)
    const response = await request(next, {
      headers: { Authorization: 'Bearer ' + token, Prefer: calendarPreference }, redirect: 'error', signal
    })
    if (response.status === 401) throw new OutlookTokenRejected()
    if (response.status === 403) throw new OutlookError('Microsoft denied calendar access. Check the app registration and calendar consent.', true)
    if (!response.ok) throw new OutlookError('Outlook calendar refresh failed. Try again shortly.')
    const body = page.safeParse(await response.json())
    if (!body.success) throw new OutlookError('Microsoft returned an incomplete calendar response.')
    for (const event of body.data.value) {
      if (!event.isCancelled) events.set(event.id, normalize(event))
    }
    next = body.data['@odata.nextLink'] ? new URL(body.data['@odata.nextLink']) : null
  }
  return [...events.values()].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startsAt.localeCompare(b.startsAt))
}

function eventUrl(id: string) {
  if (id === '.' || id === '..') throw new OutlookError('This Outlook event cannot be updated.')
  return new URL('https://graph.microsoft.com/v1.0/me/calendar/events/' + encodeURIComponent(id))
}

export async function readCalendarEvent(request: typeof fetch, token: string, id: string) {
  const url = eventUrl(id)
  url.searchParams.set('$select', calendarFields)
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + token, Prefer: calendarPreference }, redirect: 'error',
    signal: AbortSignal.timeout(8_000)
  })
  if (response.status === 404) return null
  if (response.status === 401) throw new OutlookTokenRejected()
  if (!response.ok) throw new OutlookError('Workbench could not verify the invitation in Outlook. Refresh the calendar.')
  const event = graphEvent.parse(await response.json())
  if (event.id !== id) throw new OutlookError('Outlook returned a different invitation. Refresh the calendar.')
  return event.isCancelled ? null : normalize(event)
}

export async function submitInvitationResponse(request: typeof fetch, token: string, id: string,
  decision: InvitationDecision, sendResponse: boolean) {
  const url = eventUrl(id)
  url.pathname += '/' + responseActions[decision]
  const response = await request(url, {
    method: 'POST', body: JSON.stringify({ sendResponse }), redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000)
  })
  if (response.status === 202) return
  if (response.status === 401) throw new OutlookTokenRejected()
  if (response.status === 403) throw new OutlookError('Microsoft denied the invitation response. Check Calendars.ReadWrite consent.')
  if (response.status >= 400 && response.status < 500 && response.status !== 408) {
    throw new OutlookError('Outlook rejected the invitation response. Refresh the event before trying again.')
  }
  throw new Error('Microsoft did not confirm receipt of the invitation response.')
}
