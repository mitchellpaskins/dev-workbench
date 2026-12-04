import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { calendarDay, outlookSnapshot } from '../src/shared/outlook'
import { readCalendar } from '../src/main/integrations/outlook/graph'
import { outlookCredential, outlookService } from '../src/main/integrations/outlook/service'
import type { z } from 'zod'

const registration = { clientId: '6bbfda05-d986-4e1b-ba58-92079cc11aef', tenantId: 'bf39f503-7744-4f56-9475-c4bfee95293e' }
const graph = 'https://graph.microsoft.com/v1.0/me/calendarView'
const today = new Date(2026, 11, 4, 10)
const day = calendarDay(today)

const meeting = {
  id: 'meeting', subject: 'Planning', isAllDay: false, isCancelled: false,
  start: { dateTime: '2026-12-04T11:00:00.0000000', timeZone: 'UTC' },
  end: { dateTime: '2026-12-04T12:00:00.0000000', timeZone: 'UTC' },
  isOrganizer: false, responseStatus: { response: 'notResponded' },
  webLink: 'https://outlook.office.com/calendar/item/sample',
  onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/sample' }
}

it('reads the complete calendar view in UTC, filters cancelled events and uses provider metadata', async () => {
  const calls: URL[] = []
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push(url)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture')
    expect(new Headers(init?.headers).get('Prefer')).toBe('outlook.timezone="UTC"')
    expect(init?.redirect).toBe('error')
    return calls.length === 1
      ? Response.json({ value: [meeting, { ...meeting, id: 'cancelled', isCancelled: true }], '@odata.nextLink': graph + '?$skip=100' })
      : Response.json({ value: [{ ...meeting, id: 'all-day', isAllDay: true, subject: 'All day', isOrganizer: true,
        webLink: 'https://outlook.office.com.example.test', onlineMeeting: { joinUrl: 'https://user@teams.microsoft.com/test' } }] })
  }
  const events = await readCalendar(request, 'fixture', day)
  expect(calls[0].searchParams.get('startDateTime')).toBe(day.start)
  expect(calls[0].searchParams.get('endDateTime')).toBe(day.end)
  expect(new Date(day.start).getHours()).toBe(0)
  expect(new Date(day.end).getDate()).toBe(5)
  expect(events).toMatchObject([
    { id: 'all-day', allDay: true, awaitingResponse: false, eventUrl: null, meetingUrl: null },
    { id: 'meeting', startsAt: '2026-12-04T11:00:00.000Z', awaitingResponse: true,
      eventUrl: meeting.webLink, meetingUrl: meeting.onlineMeeting.joinUrl }
  ])
})

it('rejects cross-origin pagination before sending an access token', async () => {
  let requests = 0
  const request: typeof fetch = async () => {
    requests++
    return Response.json({ value: [], '@odata.nextLink': 'https://example.test/copy' })
  }
  await expect(readCalendar(request, 'fixture', day)).rejects.toThrow('incomplete calendar pages')
  expect(requests).toBe(1)
})

it('coalesces refreshes, keeps the last valid day on failure, and clears credentials on disconnect', async () => {
  let stored: z.infer<typeof outlookCredential> | null = { registration, refreshToken: 'fixture-old' }
  let failing = false
  let requests = 0
  let tokenRequests = 0
  let clock = today
  const opened: string[] = []
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === 'login.microsoftonline.com') {
      tokenRequests++
      expect(String(init?.body)).toContain('refresh_token=fixture-old')
      return Response.json({ token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-rotated', expires_in: 3600 })
    }
    requests++
    if (failing) return Response.json({}, { status: 503 })
    return Response.json({ value: [meeting] })
  }
  const service = outlookService({
    request, now: () => clock, openExternal: async (url) => { opened.push(url) },
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => { stored = null } }
  })
  const [snapshot, simultaneous] = await Promise.all([service.command({ action: 'read' }), service.command({ action: 'refresh' })])
  expect(simultaneous).toEqual(snapshot)
  expect(outlookSnapshot.parse(snapshot).events).toMatchObject([{ id: 'meeting', canJoin: true, canOpen: true }])
  expect(snapshot.events[0]).not.toHaveProperty('eventUrl')
  expect(stored?.refreshToken).toBe('fixture-rotated')
  expect(requests).toBe(1)
  expect(tokenRequests).toBe(1)
  await service.command({ action: 'open', id: 'meeting', target: 'meeting' })
  expect(opened).toEqual([meeting.onlineMeeting.joinUrl])

  failing = true
  const stale = await service.command({ action: 'refresh' })
  expect(stale).toMatchObject({ dayStart: day.start, events: snapshot.events, updatedAt: snapshot.updatedAt, error: expect.any(String) })
  clock = new Date(2026, 11, 5, 10)
  expect((await service.command({ action: 'open', id: 'meeting', target: 'meeting' })).error).toContain('could not open')
  expect(opened).toHaveLength(1)
  expect(await service.command({ action: 'disconnect' })).toMatchObject({ state: 'disconnected', events: [], updatedAt: null })
  expect(stored).toBeNull()
})

it('checks loopback state and PKCE and saves a connection only after Graph accepts it', async () => {
  let stored: z.infer<typeof outlookCredential> | null = null
  let redirect: string | null = null
  let challenge: string | null = null
  const checked = { wrongState: 0 }
  let callbackStatus: Promise<number> | undefined
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === 'login.microsoftonline.com') {
      expect(url.pathname).toBe('/' + registration.tenantId + '/oauth2/v2.0/token')
      const form = new URLSearchParams(String(init?.body))
      expect(form.get('code')).toBe('fixture-code')
      expect(form.get('redirect_uri')).toBe(redirect)
      expect(createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')).toBe(challenge)
      return Response.json({ token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 })
    }
    expect(stored).toBeNull()
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-access')
    return Response.json({ value: [meeting] })
  }
  const service = outlookService({
    request, now: () => today,
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => { stored = null } },
    openExternal: async (value) => {
      callbackStatus = (async () => {
        const authorization = new URL(value)
        redirect = authorization.searchParams.get('redirect_uri')
        challenge = authorization.searchParams.get('code_challenge')
        const callback = new URL(redirect ?? '')
        callback.searchParams.set('state', 'wrong')
        callback.searchParams.set('code', 'fixture-code')
        const wrong = await fetch(callback)
        checked.wrongState = wrong.status
        await wrong.text()
        callback.searchParams.set('state', authorization.searchParams.get('state') ?? '')
        const right = await fetch(callback)
        await right.text()
        return right.status
      })()
      await callbackStatus
    }
  })
  const snapshot = await service.command({ action: 'connect', registration })
  expect(snapshot).toMatchObject({ state: 'connected', error: null })
  expect(stored).toEqual({ registration, refreshToken: 'fixture-refresh' })
  expect(checked.wrongState).toBe(404)
  expect(await callbackStatus).toBe(200)
})

it('leaves an unapproved Microsoft connection disconnected', async () => {
  let saved = false
  const service = outlookService({
    request: async () => { throw new Error('unexpected token request') },
    vault: { available: () => true, read: async () => null, save: async () => { saved = true }, remove: async () => {} },
    openExternal: async (value) => {
      const authorization = new URL(value)
      const callback = new URL(authorization.searchParams.get('redirect_uri') ?? '')
      callback.searchParams.set('state', authorization.searchParams.get('state') ?? '')
      callback.searchParams.set('error', 'access_denied')
      await (await fetch(callback)).text()
    }
  })
  expect(await service.command({ action: 'connect', registration })).toMatchObject({
    state: 'disconnected', error: expect.stringContaining('authorise')
  })
  expect(saved).toBe(false)
})
