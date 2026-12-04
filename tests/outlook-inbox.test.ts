import { expect, it } from 'vitest'
import { outlookInboxSnapshot } from '../src/shared/outlook-inbox'
import { outlookInboxService } from '../src/main/integrations/outlook/inbox'
import type { OutlookRegistration } from '../src/shared/outlook'

const registration: OutlookRegistration = { clientId: '6bbfda05-d986-4e1b-ba58-92079cc11aef', tenantId: null }
const account = { id: 'fixture-account', address: 'fixture@example.test' }
const now = new Date('2026-12-04T12:00:00.000Z')
const records = {
  recent: {
    id: 'recent+/', subject: 'Recent message', isRead: true, receivedDateTime: '2026-12-04T11:00:00Z',
    bodyPreview: 'A plain text preview.', from: { emailAddress: { name: 'Fixture sender' } },
    webLink: 'https://outlook.office.com/owa/?ItemID=fixture',
    body: { content: 'Do not expose this.' }
  },
  unread: {
    id: 'older-unread', subject: 'Older unread message', isRead: false, receivedDateTime: '2026-11-30T11:00:00Z',
    bodyPreview: '<img src="https://example.test/tracker">', webLink: 'https://outlook.office.com.example.test/owa'
  }
}

it('loads recent and unread independently, restricts the account and updates read state only after confirmation', async () => {
  let stored = { registration, account, refreshToken: 'fixture-refresh' }
  let rejectWrite = true
  let failRefresh = false
  let patches = 0
  const opened: string[] = []
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname === 'login.microsoftonline.com') {
      const form = new URLSearchParams(String(init?.body))
      expect(form.get('scope')).toBe('https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/User.Read offline_access')
      return Response.json({ token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-rotated', expires_in: 3600 })
    }
    expect(url.origin).toBe('https://graph.microsoft.com')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-access')
    expect(new Headers(init?.headers).get('Prefer')).toBe('IdType="ImmutableId"')
    expect(init?.redirect).toBe('error')
    if (init?.method === 'PATCH') {
      patches++
      expect(url.pathname).toBe('/v1.0/me/mailFolders/inbox/messages/recent%2B%2F')
      expect(JSON.parse(String(init.body))).toEqual({ isRead: false })
      return Response.json({ id: records.recent.id, isRead: rejectWrite })
    }
    expect(url.pathname).toBe('/v1.0/me/mailFolders/inbox/messages')
    expect(url.searchParams.get('$select')?.split(',')).not.toContain('body')
    expect(url.searchParams.get('$top')).toBe('15')
    if (failRefresh) return Response.json({}, { status: 503 })
    if (url.searchParams.has('$filter')) {
      expect(url.searchParams.get('$filter')).toBe('receivedDateTime le 2026-12-04T12:00:00.000Z and isRead eq false')
      return Response.json({ value: [records.unread] })
    }
    return Response.json({ value: [records.recent] })
  }
  const service = outlookInboxService({
    request, now: () => now, openExternal: async (url) => { opened.push(url) },
    vault: { available: () => true, read: async () => stored, save: async (value) => { stored = value }, remove: async () => {} }
  })
  const connected = outlookInboxSnapshot.parse(await service.command({ action: 'read' }))
  expect(connected).toMatchObject({ account, recent: [{ id: records.recent.id, isRead: true, canOpen: true }],
    unread: [{ id: records.unread.id, canOpen: false, preview: records.unread.bodyPreview }] })
  expect(connected.recent[0]).not.toHaveProperty('body')
  expect(stored.refreshToken).toBe('fixture-rotated')
  const write = { action: 'set-read' as const, accountId: account.id, id: records.recent.id, isRead: false }
  expect((await service.command({ ...write, accountId: 'other-account' })).error).toContain('no longer available')
  expect(patches).toBe(0)
  const refused = await service.command(write)
  expect(refused.error).toContain('did not confirm')
  expect(refused.recent[0].isRead).toBe(true)
  rejectWrite = false
  const updated = await service.command(write)
  expect(updated).toMatchObject({ error: null, recent: [{ isRead: false }], unread: [{ id: records.recent.id }, { id: records.unread.id }] })
  expect(patches).toBe(2)
  failRefresh = true
  expect(await service.command({ action: 'refresh' })).toMatchObject({ error: expect.any(String), recent: updated.recent, unread: updated.unread })

  await service.command({ action: 'open', accountId: account.id, id: records.unread.id })
  await service.command({ action: 'open', accountId: account.id, id: records.recent.id })
  expect(opened).toEqual([records.recent.webLink])
  expect(await service.command({ action: 'disconnect' })).toMatchObject({ account: null, recent: [], unread: [] })
})

it('persists the inbox connection only after Microsoft verifies the mailbox identity and feed', async () => {
  let stored: unknown
  const service = outlookInboxService({
    now: () => now,
    vault: { available: () => true, read: async () => null, save: async (value) => { stored = value }, remove: async () => {} },
    request: async (input) => {
      const url = new URL(String(input))
      expect(stored).toBeUndefined()
      if (url.hostname === 'login.microsoftonline.com') {
        return Response.json({ token_type: 'Bearer', access_token: 'mail-access', refresh_token: 'mail-refresh', expires_in: 3600 })
      }
      return url.pathname === '/v1.0/me' ? Response.json({ id: account.id, mail: account.address }) : Response.json({ value: [] })
    },
    openExternal: async (value) => {
      const authorize = new URL(value)
      expect(authorize.searchParams.get('scope')).toContain('Mail.ReadWrite')
      expect(authorize.searchParams.get('scope')).not.toContain('Calendars.Read')
      const callback = new URL(authorize.searchParams.get('redirect_uri') ?? '')
      callback.searchParams.set('state', authorize.searchParams.get('state') ?? '')
      callback.searchParams.set('code', 'fixture-code')
      await (await fetch(callback)).text()
    }
  })
  expect(await service.command({ action: 'connect', registration })).toMatchObject({ state: 'connected', account })
  expect(stored).toMatchObject({ account, refreshToken: 'mail-refresh' })
})
