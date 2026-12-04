import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import type { z } from 'zod'
import { calendarDay, googleCalendarSnapshot } from '../src/shared/google-calendar'
import { readCalendar } from '../src/main/integrations/google/calendar'
import { googleCalendarCredential, googleCalendarService } from '../src/main/integrations/google/service'

const registration = { clientId: 'fixture.apps.googleusercontent.com', clientSecret: 'synthetic-registration' }
const account = { id: 'fixture-account', address: 'calendar@example.test' }
const identity = { sub: account.id, email: account.address, email_verified: true }
const token = { token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 }
const now = new Date(2026, 11, 4, 10)
const instant = (day: number, hour: number) => ({ dateTime: new Date(2026, 11, day, hour).toISOString() })
const meeting = {
  id: 'meeting', etag: '"v1"', summary: 'Planning', status: 'confirmed',
  start: instant(6, 11), end: instant(6, 12), organizer: { displayName: 'Planner' },
  attendees: [{ self: true, email: account.address, responseStatus: 'needsAction' }],
  htmlLink: 'https://www.google.com/calendar/event?eid=fixture', hangoutLink: 'https://meet.google.com/fixture'
}

it('reads paginated calendar events with cancelled events excluded and handles all-day dates and links', async () => {
  const calls: URL[] = []
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push(url)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture')
    expect(init?.redirect).toBe('error')
    return calls.length === 1
      ? Response.json({ items: [meeting, { id: 'cancelled', status: 'cancelled' }], nextPageToken: 'next page' })
      : Response.json({ items: [{ id: 'all-day', status: 'confirmed', start: { date: '2026-12-04' },
        end: { date: '2026-12-05' }, htmlLink: 'https://www.google.com/search?q=other', hangoutLink: 'https://meet.google.com.evil.test' }] })
  }
  const day = calendarDay(now)
  const events = await readCalendar(request, 'fixture', day)
  expect(calls[0].searchParams.get('timeMin')).toBe(day.start)
  expect(calls[0].searchParams.get('timeMax')).toBe(day.end)
  expect(calls[0].searchParams.get('singleEvents')).toBe('true')
  expect(calls[1].searchParams.get('pageToken')).toBe('next page')
  expect(events).toMatchObject([
    { id: 'all-day', allDay: true, startsAt: day.start, endsAt: day.end, eventUrl: null, meetingUrl: null },
    { id: 'meeting', awaitingResponse: true, eventUrl: meeting.htmlLink, meetingUrl: meeting.hangoutLink }
  ])
})

it('uses Google browser OAuth with PKCE, rejects a forged state and verifies the account before saving', async () => {
  let stored: z.infer<typeof googleCalendarCredential> | null = null
  let browserChallenge: string | null = null
  let redirectUri: string | null = null
  const service = googleCalendarService({
    now: () => now, pickRegistration: async () => registration,
    request: async (input, init) => {
      const url = new URL(String(input))
      expect(stored).toBeNull()
      if (url.hostname === 'oauth2.googleapis.com') {
        const form = new URLSearchParams(String(init?.body))
        expect(form.get('redirect_uri')).toBe(redirectUri)
        expect(form.get('client_secret')).toBe(registration.clientSecret)
        expect(createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')).toBe(browserChallenge)
        return Response.json(token)
      }
      if (url.hostname === 'openidconnect.googleapis.com') return Response.json(identity)
      return Response.json({ items: [] })
    },
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => {} },
    openExternal: async (value) => {
      const authorize = new URL(value)
      const scope = authorize.searchParams.get('scope')
      expect(scope).toContain('calendar.events.readonly')
      expect(authorize.searchParams.get('access_type')).toBe('offline')
      redirectUri = authorize.searchParams.get('redirect_uri')
      browserChallenge = authorize.searchParams.get('code_challenge')
      const callback = new URL(redirectUri ?? '')
      callback.searchParams.set('code', 'fixture-code')
      callback.searchParams.set('state', 'wrong')
      const forged = await fetch(callback)
      expect(forged.status).toBe(404)
      await forged.text()
      callback.searchParams.set('state', authorize.searchParams.get('state') ?? '')
      await (await fetch(callback)).text()
    }
  })
  const connected = googleCalendarSnapshot.parse(await service.command({ action: 'connect' }))
  expect(connected).toMatchObject({ state: 'connected', account, responseAccount: null, error: null })
  expect(stored).toMatchObject({ account, registration, refreshToken: 'fixture-refresh' })
})

function invitations(status: number) {
  let stored: z.infer<typeof googleCalendarCredential> = { registration, account, responseAccount: account, refreshToken: 'fixture-refresh' }
  const state = { etag: meeting.etag, decision: 'needsAction', writes: 0 }
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === 'oauth2.googleapis.com') return Response.json(token)
    const event = { ...meeting, etag: state.etag, attendees: [{ ...meeting.attendees[0], responseStatus: state.decision }] }
    if (url.pathname.endsWith('/events')) return Response.json({ items: [event] })
    if (init?.method === 'PATCH') {
      state.writes++
      expect(url.searchParams.get('sendUpdates')).toBe('none')
      expect(new Headers(init.headers).get('If-Match')).toBe(state.etag)
      expect(JSON.parse(String(init.body))).toEqual({
        attendeesOmitted: true, attendees: [{ email: account.address, responseStatus: 'tentative' }]
      })
      expect(stored.responseAttempts).toMatchObject([{ id: meeting.id, decision: 'tentative' }])
      if (status === 200) state.decision = 'tentative'
      return Response.json({}, { status })
    }
    expect(url.pathname).toBe('/calendar/v3/calendars/primary/events/meeting')
    return Response.json(event)
  }
  const open = () => googleCalendarService({
    now: () => now, request, openExternal: async () => {}, pickRegistration: async () => null,
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => {} }
  })
  return { open, state }
}
const respond = { action: 'respond', accountId: account.id, id: meeting.id,
  version: meeting.etag, decision: 'tentative', sendResponse: false } as const

it('checks account and event version, updates just the current attendee and confirms the response', async () => {
  const { open, state } = invitations(200)
  const service = open()
  expect(await service.command({ action: 'read' })).toMatchObject({ events: [{ id: meeting.id, awaitingResponse: true }] })
  expect((await service.command({ ...respond, accountId: 'other-account' })).error).toContain('connected Google Calendar')
  state.etag = '"v2"'
  expect((await service.command(respond)).error).toContain('changed')
  expect(state.writes).toBe(0)
  const [first, duplicate] = await Promise.all([
    service.command({ ...respond, version: state.etag }), service.command({ ...respond, version: state.etag })
  ])
  expect(first.events[0].invitation).toMatchObject({ decision: 'tentative', progress: null })
  expect(duplicate).toEqual(first)
  expect(state.writes).toBe(1)
})

it('blocks an ambiguous RSVP retry after restarting until Google confirms the response', async () => {
  const { open, state } = invitations(503)
  const service = open()
  await service.command({ action: 'read' })
  expect((await service.command(respond)).events[0].invitation?.progress?.state).toBe('unverified')
  const restarted = open()
  await restarted.command({ action: 'read' })
  await restarted.command(respond)
  expect(state.writes).toBe(1)
  state.decision = 'tentative'
  expect((await restarted.command({ action: 'refresh' })).events[0].invitation?.decision).toBe('tentative')
})
