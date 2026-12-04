import { expect, it } from 'vitest'
import { googleInboxSnapshot } from '../src/shared/google-inbox'
import { googleInboxService } from '../src/main/integrations/google/inbox'

const registration = { clientId: 'fixture.apps.googleusercontent.com', clientSecret: 'synthetic-registration' }
const account = { id: 'fixture-account', address: 'mail@example.test' }
const token = { token_type: 'Bearer', access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 3600 }
const now = new Date('2026-12-04T12:00:00Z')
const gmail = '/gmail/v1/users/me/messages'
const first = {
  id: 'first', threadId: 'thread1', labelIds: ['INBOX'], internalDate: '1796382000000', snippet: 'A plain text preview',
  payload: { headers: [{ name: 'Subject', value: 'Recent mail' }, { name: 'From', value: 'Test sender' }],
    body: { data: 'Fixture full body' } }
}

it('loads bounded summaries and updates only the scoped message unread label after confirmation', async () => {
  let rejected = true
  let unavailable = false
  const opened: string[] = []
  const gets: string[] = []
  let writes = 0
  const service = googleInboxService({
    now: () => now, openExternal: async (url) => { opened.push(url) }, pickRegistration: async () => null,
    vault: { available: () => true, read: async () => ({ registration, account, refreshToken: 'fixture-refresh' }),
      save: async () => {}, remove: async () => {} },
    request: async (input, init) => {
      const url = new URL(String(input))
      if (url.hostname === 'oauth2.googleapis.com') return Response.json(token)
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-access')
      expect(init?.redirect).toBe('error')
      if (init?.method === 'POST') {
        writes++
        expect(url.pathname).toBe(gmail + '/first/modify')
        expect(JSON.parse(String(init.body))).toEqual({ addLabelIds: ['UNREAD'] })
        return Response.json({ id: 'first', labelIds: rejected ? ['INBOX'] : ['INBOX', 'UNREAD'] })
      }
      if (unavailable) return Response.json({}, { status: 503 })
      if (url.pathname === gmail) {
        expect(url.searchParams.get('maxResults')).toBe('15')
        return Response.json({ messages: url.searchParams.getAll('labelIds').includes('UNREAD')
          ? [{ id: 'older' }] : [{ id: 'first' }, { id: 'older' }] })
      }
      expect(url.searchParams.get('fields')).toContain('payload(headers)')
      expect(url.searchParams.get('fields')).not.toContain('body')
      gets.push(url.pathname)
      return Response.json(url.pathname.endsWith('/first') ? first : {
        ...first, id: 'older', labelIds: ['INBOX', 'UNREAD'], internalDate: '1796209200000'
      })
    }
  })
  const connected = googleInboxSnapshot.parse(await service.command({ action: 'read' }))
  expect(connected).toMatchObject({ account, recent: [{ id: 'first', isRead: true }, { id: 'older', isRead: false }],
    unread: [{ id: 'older' }] })
  expect(gets).toHaveLength(2)
  expect(connected.recent[0]).not.toHaveProperty('payload')
  const write = { action: 'set-read', accountId: account.id, id: 'first', isRead: false } as const
  expect((await service.command({ ...write, accountId: 'other' })).error).toContain('no longer available')
  expect(writes).toBe(0)
  expect(await service.command(write)).toMatchObject({ error: expect.stringContaining('did not confirm'), recent: connected.recent })
  rejected = false
  expect(await service.command(write)).toMatchObject({ error: null, recent: [{ isRead: false }, { isRead: false }] })
  await service.command({ action: 'open', id: 'first', accountId: account.id })
  expect(opened).toEqual(['https://mail.google.com/mail/?authuser=mail%40example.test#all/thread1'])
  unavailable = true
  expect(await service.command({ action: 'refresh' })).toMatchObject({ error: expect.any(String), recent: [{ isRead: false }, { isRead: false }] })
  expect(await service.command({ action: 'disconnect' })).toMatchObject({ account: null, recent: [], unread: [] })
})

it('requests Gmail separately and verifies account and inbox before saving', async () => {
  let saved: unknown
  const service = googleInboxService({
    now: () => now, pickRegistration: async () => registration,
    vault: { available: () => true, read: async () => null, save: async (value) => { saved = value }, remove: async () => {} },
    request: async (input) => {
      const hostname = new URL(String(input)).hostname
      expect(saved).toBeUndefined()
      if (hostname === 'oauth2.googleapis.com') return Response.json(token)
      if (hostname === 'openidconnect.googleapis.com') {
        return Response.json({ sub: account.id, email: account.address, email_verified: true })
      }
      expect(hostname).toBe('gmail.googleapis.com')
      return Response.json({ messages: [] })
    },
    openExternal: async (value) => {
      const authorize = new URL(value)
      expect(authorize.searchParams.get('scope')).toContain('gmail.modify')
      expect(authorize.searchParams.get('scope')).not.toContain('calendar')
      const callback = new URL(authorize.searchParams.get('redirect_uri') ?? '')
      callback.searchParams.set('state', authorize.searchParams.get('state') ?? '')
      callback.searchParams.set('code', 'fixture-code')
      await (await fetch(callback)).text()
    }
  })
  expect(await service.command({ action: 'connect' })).toMatchObject({ state: 'connected', account })
  expect(saved).toMatchObject({ account, refreshToken: token.refresh_token })
})
