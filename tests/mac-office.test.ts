import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { macMeetingLink, MacOfficeError } from '../src/main/integrations/macos/adapters'
import { macOffice, macOfficeSettings } from '../src/main/integrations/macos/office'
import { macOfficeReply } from '../src/shared/mac-office'

it('displays only a selected inbox, guards read-state changes and persists its selection', async () => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'wb-apple-office-'))
  try {
    const profile = join(folder, 'mac-office.json')
    const account = { id: 'mail-work', title: 'Work Mail', detail: 'work@example.test' }
    const message = { id: '1', version: 'fixture@example.test', title: 'Planning', sender: 'Fixture', isRead: false,
      receivedAt: '2026-12-04T09:00:00Z', preview: 'Preview' }
    let confirm = false
    let reads = 0
    let writes = 0
    let fail = false
    const service = macOffice({
      store: macOfficeSettings(profile), now: () => new Date('2026-12-04T10:00:00Z'),
      openApp: async () => {}, openWeb: async () => {},
      mail: {
        discover: async () => [account],
        read: async (id) => {
          expect(id).toBe(account.id)
          reads++
          if (fail) throw new MacOfficeError('Mail is closed.')
          return { source: account, recent: [message], unread: [message] }
        },
        open: async () => true,
        setRead: async (scope, id, version) => {
          expect([scope, id, version]).toEqual([account.id, message.id, message.version])
          writes++
          return confirm
        }
      },
      calendar: { discover: async () => [], read: async () => { throw new Error('Unexpected calendar read') } }
    })
    const request = { service: 'mail' as const }
    expect((await service({ ...request, action: 'read' })).source).toBeNull()
    expect(reads).toBe(0)
    await service({ ...request, action: 'discover' })
    expect(reads).toBe(0)
    expect(macOfficeReply.parse(await service({ ...request, action: 'select', id: account.id })))
      .toMatchObject({ source: account, unread: [message] })
    const write = { ...request, action: 'set-read' as const, sourceId: account.id, id: message.id, version: message.version, isRead: true }
    expect((await service({ ...write, sourceId: 'another-account' })).error).toContain('changed')
    expect(writes).toBe(0)
    expect(await service(write)).toMatchObject({ unread: [message], error: expect.stringContaining('did not confirm') })
    confirm = true
    expect(await service(write)).toMatchObject({ recent: [{ isRead: true }], unread: [], error: null })
    fail = true
    expect(await service({ ...request, action: 'refresh' })).toMatchObject({ recent: [{ isRead: true }], error: 'Mail is closed.' })
    expect(macOfficeSettings(profile).get('mail')).toEqual(account)
    await service({ ...request, action: 'disconnect' })
    expect(macOfficeSettings(profile).get('mail')).toBeNull()
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('accepts meeting links only from supported HTTPS services', () => {
  expect(macMeetingLink('https://meet.google.com/test')).toBe('https://meet.google.com/test')
  expect(macMeetingLink('https://sub.zoom.us/j/1')).toBe('https://sub.zoom.us/j/1')
  expect(macMeetingLink('https://zoom.us.example.test/j/1')).toBeNull()
  expect(macMeetingLink('https://user@meet.google.com/test')).toBeNull()
})
