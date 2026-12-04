import { z } from 'zod'
import type { InvitationDecision } from '../../../shared/google-calendar'
import { GoogleError, GoogleTokenRejected } from './auth'

const endpoint = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
const eventFields = 'id,etag,status,summary,start,end,transparency,htmlLink,hangoutLink,organizer(self,displayName,email),attendees(self,email,responseStatus)'
const instant = z.object({ date: z.iso.date().optional(), dateTime: z.iso.datetime({ offset: true }).optional() })
const event = z.object({
  id: z.string().min(1).max(2048), etag: z.string().min(1).max(2048).optional(),
  status: z.string().optional(), summary: z.string().optional(),
  start: instant.optional(), end: instant.optional(), transparency: z.string().optional(),
  htmlLink: z.string().optional(), hangoutLink: z.string().optional(),
  organizer: z.object({ self: z.boolean().optional(), displayName: z.string().optional(), email: z.string().optional() }).optional(),
  attendees: z.array(z.object({ self: z.boolean().optional(), email: z.string().optional(), responseStatus: z.string().optional() })).optional()
})
const page = z.object({ items: z.array(event).default([]), nextPageToken: z.string().optional() })
const responses = { accept: 'accepted', tentative: 'tentative', decline: 'declined' } as const

function safeLink(value: string | undefined, host: string) {
  const url = value && URL.parse(value)
  return url && url.origin === 'https://' + host && !url.username && !url.password ? url.href : null
}

function normalize(row: z.infer<typeof event>) {
  const startsAt = timestamp(row.start)
  const endsAt = timestamp(row.end)
  if (endsAt < startsAt) throw new GoogleError('Google Calendar returned an invalid event time.')
  const modern = safeLink(row.htmlLink, 'calendar.google.com')
  const legacy = safeLink(row.htmlLink, 'www.google.com')
  const eventUrl = modern ?? (legacy && new URL(legacy).pathname.startsWith('/calendar/') ? legacy : null)
  const own = row.organizer?.self === true
  const self = row.attendees?.find((attendee) => attendee.self)
  const decision = own ? null : (Object.keys(responses) as InvitationDecision[]).find((choice) =>
    responses[choice] === self?.responseStatus) ?? null

  return {
    id: row.id, title: row.summary?.trim().slice(0, 500) || '(No title)', startsAt, endsAt,
    allDay: Boolean(row.start?.date), version: row.etag ?? null,
    awaitingResponse: !own && self?.responseStatus === 'needsAction',
    organizer: (row.organizer?.displayName?.trim() || row.organizer?.email)?.slice(0, 500) || null,
    attendeeEmail: self?.email ?? null,
    decision, busy: row.status === 'confirmed' && row.transparency !== 'transparent',
    eventUrl, meetingUrl: safeLink(row.hangoutLink, 'meet.google.com')
  }
}
export type CalendarRecord = ReturnType<typeof normalize>

function timestamp(value?: z.infer<typeof instant>) {
  const date = new Date(value?.date ? value.date + 'T00:00:00' : value?.dateTime ?? '')
  if (!Number.isFinite(date.getTime())) throw new GoogleError('Google Calendar returned an invalid event time.')
  return date.toISOString()
}

function eventUrl(id: string) {
  if (id === '.' || id === '..') throw new GoogleError('This calendar event cannot be updated.')
  return new URL(endpoint + '/' + encodeURIComponent(id))
}

export async function readCalendar(request: typeof fetch, token: string, day: { start: string; end: string }, cancel?: AbortSignal) {
  const base = new URL(endpoint)
  base.search = new URLSearchParams({
    timeMin: day.start, timeMax: day.end, singleEvents: 'true', orderBy: 'startTime',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, maxResults: '100',
    fields: 'nextPageToken,items(' + eventFields + ')'
  }).toString()
  const timeout = AbortSignal.timeout(15_000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  const seen = new Set<string>()
  const events = new Map<string, CalendarRecord>()
  let cursor: string | undefined
  do {
    const url = new URL(base)
    if (cursor) {
      if (seen.has(cursor) || seen.size >= 20) throw new GoogleError('Google returned incomplete calendar pages.')
      seen.add(cursor)
      url.searchParams.set('pageToken', cursor)
    }
    const response = await request(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal })
    if (response.status === 401) throw new GoogleTokenRejected()
    if (response.status === 403) throw new GoogleError('Google Calendar denied access. Check API activation and account consent.', true)
    if (!response.ok) throw new GoogleError('Google Calendar refresh failed. Try again shortly.')
    const result = page.parse(await response.json())
    for (const row of result.items) {
      if (row.status !== 'cancelled') events.set(row.id, normalize(row))
    }
    cursor = result.nextPageToken
  } while (cursor)
  return [...events.values()].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.startsAt.localeCompare(b.startsAt))
}

export async function readCalendarEvent(request: typeof fetch, token: string, id: string) {
  const url = eventUrl(id)
  url.searchParams.set('fields', eventFields)
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(8000)
  })
  if (response.status === 404 || response.status === 410) return null
  if (response.status === 401) throw new GoogleTokenRejected()
  if (!response.ok) throw new GoogleError('Workbench could not verify the invitation in Google Calendar. Refresh the calendar.')
  const row = event.parse(await response.json())
  if (row.id !== id) throw new GoogleError('Google returned a different invitation. Refresh the calendar.')
  return row.status === 'cancelled' ? null : normalize(row)
}

export async function submitInvitationResponse(request: typeof fetch, token: string,
  latest: CalendarRecord, decision: InvitationDecision, sendResponse: boolean) {
  if (!latest.attendeeEmail || !latest.version) throw new GoogleError('Google did not identify the invited account and event version.')
  const url = eventUrl(latest.id)
  url.searchParams.set('sendUpdates', sendResponse ? 'all' : 'none')
  const response = await request(url, {
    method: 'PATCH', body: JSON.stringify({
      attendeesOmitted: true, attendees: [{ email: latest.attendeeEmail, responseStatus: responses[decision] }]
    }),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'If-Match': latest.version },
    redirect: 'error', signal: AbortSignal.timeout(10_000)
  })
  await response.body?.cancel().catch(() => {})
  if (response.ok) return
  if (response.status === 401) throw new GoogleTokenRejected()
  if (response.status === 412) throw new GoogleError('This invitation changed on Google Calendar. Refresh it before responding.')
  if (response.status === 403) throw new GoogleError('Google denied the invitation response. Check calendar write consent.')
  if (response.status >= 400 && response.status < 500 && response.status !== 408) {
    throw new GoogleError('Google rejected the invitation response. Refresh the event before trying again.')
  }
  throw new Error('Google did not confirm receipt of the invitation response.')
}
