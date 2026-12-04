import { expect, it } from 'vitest'
import type { z } from 'zod'
import type { OutlookRequest } from '../src/shared/outlook'
import { outlookCredential, outlookService } from '../src/main/integrations/outlook/service'

const now = new Date(2026, 11, 4, 10)
const registration = { clientId: '6bbfda05-d986-4e1b-ba58-92079cc11aef', tenantId: null }
const account = { id: 'fixture-account', address: 'calendar@example.test' }
const invitation = {
  id: 'future+/', subject: 'Planning invitation', changeKey: 'v1', responseRequested: true,
  isAllDay: false, isCancelled: false, isOrganizer: false, responseStatus: { response: 'notResponded' },
  organizer: { emailAddress: { name: 'Fixture organiser', address: 'organiser@example.test' } },
  start: { dateTime: new Date(2026, 11, 6, 11).toISOString().slice(0, -1), timeZone: 'UTC' },
  end: { dateTime: new Date(2026, 11, 6, 12).toISOString().slice(0, -1), timeZone: 'UTC' }
}
const conflict = { ...invitation, id: 'other', subject: 'Existing booking', showAs: 'busy', isOrganizer: true }
const respond: Extract<OutlookRequest, { action: 'respond' }> = {
  action: 'respond', id: invitation.id, version: invitation.changeKey,
  accountId: account.id, decision: 'tentative', sendResponse: false
}

function fixture({ authorized = true, postStatus = 202, disappear = false }: {
  authorized?: boolean; postStatus?: number; disappear?: boolean
} = {}) {
  let stored: z.infer<typeof outlookCredential> = {
    registration, refreshToken: 'fixture-refresh', responseAccount: authorized ? account : undefined
  }
  const fixtureState = { version: invitation.changeKey, decision: 'notResponded', confirmOnSubmit: false, posts: 0 }
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const form = new URLSearchParams(String(init?.body))
    if (url.hostname === 'login.microsoftonline.com') {
      const writing = form.get('grant_type') === 'authorization_code' || Boolean(stored.responseAccount)
      expect(form.get('scope')).toContain(writing ? 'Calendars.ReadWrite' : 'Calendars.Read offline_access')
      return Response.json({ token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 })
    }
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-access')
    const event = {
      ...invitation, changeKey: fixtureState.version, responseStatus: { response: fixtureState.decision }
    }
    if (url.pathname === '/v1.0/me') return Response.json({ id: account.id, mail: account.address })
    if (url.pathname === '/v1.0/me/calendarView') {
      const end = new Date(url.searchParams.get('endDateTime') ?? '')
      const future = new Date(invitation.start.dateTime + 'Z')
      return Response.json({ value: end > future ? [event, conflict] : [] })
    }
    if (init?.method === 'POST') {
      expect(url.pathname).toBe('/v1.0/me/calendar/events/future%2B%2F/tentativelyAccept')
      expect(JSON.parse(String(init.body))).toEqual({ sendResponse: false })
      expect(init.redirect).toBe('error')
      expect(stored.responseAttempts).toMatchObject([{ id: invitation.id, decision: 'tentative' }])
      fixtureState.posts++
      if (fixtureState.confirmOnSubmit) fixtureState.decision = 'tentativelyAccepted'
      return new Response(null, { status: postStatus })
    }
    expect(url.pathname).toBe('/v1.0/me/calendar/events/future%2B%2F')
    if (disappear && fixtureState.posts) return new Response(null, { status: 404 })
    return Response.json(event)
  }
  const openExternal = async (value: string) => {
    const authorization = new URL(value)
    expect(authorization.searchParams.get('scope')).toContain('Calendars.ReadWrite https://graph.microsoft.com/User.Read')
    const callback = new URL(authorization.searchParams.get('redirect_uri') ?? '')
    callback.searchParams.set('state', authorization.searchParams.get('state') ?? '')
    callback.searchParams.set('code', 'fixture-code')
    await (await fetch(callback)).text()
  }
  const newService = () => outlookService({
    request, openExternal, now: () => now,
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => {} }
  })
  return { fixtureState, newService }
}

it('opts in to write access, identifies the account, and shows future invitations with calendar conflicts', async () => {
  const { newService } = fixture({ authorized: false })
  const service = newService()
  expect(await service.command({ action: 'read' })).toMatchObject({ state: 'connected', responseAccount: null, events: [] })
  expect((await service.command(respond)).error).toContain('connected Outlook calendar')
  expect(await service.command({ action: 'enable-responses' })).toMatchObject({
    state: 'connected', responseAccount: account, events: [{ id: invitation.id, invitation: {
      organizer: 'Fixture organiser', conflicts: ['Existing booking'], version: 'v1'
    } }]
  })
})

it('checks account and event version and waits for the provider-recorded result', async () => {
  const { newService, fixtureState } = fixture()
  const service = newService()
  await service.command({ action: 'read' })
  await service.command({ ...respond, accountId: 'another-account' })
  fixtureState.version = 'v2'
  const stale = await service.command(respond)
  expect(stale.error).toContain('has changed')
  expect(fixtureState.posts).toBe(0)
  fixtureState.confirmOnSubmit = true
  const updated = { ...respond, version: 'v2' }
  const [first, duplicate] = await Promise.all([service.command(updated), service.command(updated)])
  expect(duplicate).toEqual(first)
  expect(first.events[0]).toMatchObject({ awaitingResponse: false, invitation: { decision: 'tentative', progress: null } })
  expect(fixtureState.posts).toBe(1)
})

it('shows pending confirmation after 202 and blocks a repeat after restart while Graph is still processing', async () => {
  const { newService, fixtureState } = fixture()
  const service = newService()
  await service.command({ action: 'read' })
  const pending = await service.command(respond)
  expect(pending.events[0]).toMatchObject({ awaitingResponse: false, invitation: {
    decision: null, progress: { decision: 'tentative', state: 'submitted' }
  } })
  const restarted = newService()
  const restored = await restarted.command({ action: 'read' })
  expect(restored.events[0].invitation?.progress?.state).toBe('unverified')
  await restarted.command(respond)
  expect(fixtureState.posts).toBe(1)
  fixtureState.decision = 'tentativelyAccepted'
  expect((await restarted.command({ action: 'refresh' })).events[0].invitation).toMatchObject({ decision: 'tentative', progress: null })
})

it('preserves uncertainty when Graph fails after submission and the event disappears', async () => {
  const { newService, fixtureState } = fixture({ postStatus: 503, disappear: true })
  const service = newService()
  await service.command({ action: 'read' })
  const uncertain = await service.command(respond)
  expect(uncertain.events[0]).toMatchObject({
    id: invitation.id, awaitingResponse: false, invitation: { decision: null, progress: { state: 'unverified' } }
  })
  await service.command(respond)
  expect(fixtureState.posts).toBe(1)
})
