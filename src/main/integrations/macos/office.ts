import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { calendarDay } from '../../../shared/google-calendar'
import { macSource, type MacOfficeAction, type MacOfficeReply, type MacSource } from '../../../shared/mac-office'
import { type appleCalendar, type appleMail, MacOfficeError, macMeetingLink } from './adapters'

type Service = MacOfficeAction['service']
const settings = z.strictObject({ mail: macSource.nullable(), calendar: macSource.nullable() })
const defaults = { mail: null, calendar: null }

export function macOfficeSettings(path: string) {
  let stored: z.infer<typeof settings> = defaults
  try {
    stored = settings.parse(JSON.parse(readFileSync(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error(JSON.stringify({ event: 'native_office_settings_unreadable' }))
    }
  }
  return {
    get: (service: Service) => stored[service],
    save(service: Service, source: MacSource | null) {
      const next = { ...stored, [service]: source }
      const file = path + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(file, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
        renameSync(file, path)
        stored = next
      } finally {
        try { rmSync(file, { force: true }) } catch { /* A failed cleanup does not change the active settings. */ }
      }
    }
  }
}

type Calendars = Extract<MacOfficeReply, { service: 'calendar' }>
type Inbox = Extract<MacOfficeReply, { service: 'mail' }>
type State = { calendar: Calendars; mail: Inbox }
const emptyCalendar = (available: boolean, source: MacSource | null = null): Calendars =>
  ({ service: 'calendar', available, source, choices: [], dayStart: null, events: [], updatedAt: null, error: null })
const emptyMail = (available: boolean, source: MacSource | null = null): Inbox =>
  ({ service: 'mail', available, source, choices: [], recent: [], unread: [], updatedAt: null, error: null })

export async function unavailableMacOffice({ service }: MacOfficeAction): Promise<MacOfficeReply> {
  return service === 'mail' ? emptyMail(false) : emptyCalendar(false)
}

export function macOffice({ store, mail, calendar, openApp, openWeb, now = () => new Date() }: {
  store: ReturnType<typeof macOfficeSettings>
  mail: ReturnType<typeof appleMail>
  calendar: ReturnType<typeof appleCalendar>
  openApp: (service: Service) => Promise<void>
  openWeb: (url: string) => Promise<void>
  now?: () => Date
}) {
  const state: State = { mail: emptyMail(true, store.get('mail')), calendar: emptyCalendar(true, store.get('calendar')) }
  const inFlight = new Map<Service, Promise<MacOfficeReply>>()
  const checked = new Map<Service, number>()
  let links = new Map<string, string>()

  function clear(service: Service, source: MacSource | null) {
    if (service === 'mail') state.mail = emptyMail(true, source)
    else {
      state.calendar = emptyCalendar(true, source)
      links.clear()
    }
  }

  async function read(service: Service) {
    checked.set(service, now().getTime())
    if (service === 'calendar') {
      const calendarId = state.calendar.source?.id
      if (!calendarId) return
      const date = new Date(now())
      const today = calendarDay(date)
      date.setDate(date.getDate() + 7)
      const last = calendarDay(date).end
      const { source, events } = await calendar.read(calendarId, today.start, last)
      if (source.id !== calendarId) throw new MacOfficeError('Apple Calendar returned a different calendar.')
      const next = new Map<string, string>()
      const metadata = events.filter((event) => event.startsAt < today.end || event.awaitingResponse).map(({ joinUrl, ...event }) => {
        const link = macMeetingLink(joinUrl)
        if (link) next.set(event.id, link)
        return { ...event, canJoin: Boolean(link) }
      })
      links = next
      state.calendar = { ...state.calendar, source, events: metadata, dayStart: today.start,
        updatedAt: now().toISOString(), error: null }
    } else {
      const accountId = state.mail.source?.id
      if (!accountId) return
      const { source, recent, unread } = await mail.read(accountId)
      if (source.id !== accountId) throw new MacOfficeError('Apple Mail returned a different account.')
      const ordered = (rows: typeof recent) => [...new Map(rows.map((row) => [row.id, row])).values()]
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      state.mail = { ...state.mail, source, recent: ordered(recent), unread: ordered(unread.filter(({ isRead }) => !isRead)),
        updatedAt: now().toISOString(), error: null }
    }
  }

  async function act(input: MacOfficeAction) {
    const { service } = input
    try {
      switch (input.action) {
        case 'read': case 'refresh': await read(service); break
        case 'discover':
          state[service].choices = await (service === 'mail' ? mail : calendar).discover()
          state[service].error = state[service].choices.length ? null : 'No accounts or calendars are available in the selected Apple app.'
          break
        case 'select': {
          const source = state[service].choices.find(({ id }) => id === input.id)
          if (!source) throw new MacOfficeError('Refresh the available accounts before choosing one.')
          store.save(service, source)
          clear(service, source)
          await read(service)
          break
        }
        case 'disconnect':
          store.save(service, null)
          clear(service, null)
          break
        case 'open-app': await openApp(service); break
        case 'join': {
          const url = state.calendar.source?.id === input.sourceId &&
            state.calendar.dayStart === calendarDay(now()).start && links.get(input.id)
          if (!url) throw new MacOfficeError('Refresh the calendar to find this meeting.')
          await openWeb(url)
          break
        }
        case 'open-message': case 'set-read': {
          const found = state.mail.source?.id === input.sourceId &&
            [...state.mail.recent, ...state.mail.unread].find(({ id, version }) => id === input.id && version === input.version)
          if (!found) throw new MacOfficeError('This message has changed. Refresh the inbox before trying again.')
          if (input.action === 'open-message') {
            await mail.open(input.sourceId, found.id, found.version)
            break
          }
          if (await mail.setRead(input.sourceId, found.id, found.version, input.isRead) !== input.isRead) {
            throw new MacOfficeError('Apple Mail did not confirm the read state. Refresh the inbox.')
          }
          const next = { ...found, isRead: input.isRead }
          const unread = state.mail.unread.filter(({ id }) => id !== found.id)
          if (!next.isRead) unread.push(next)
          state.mail = { ...state.mail, recent: state.mail.recent.map((row) => row.id === found.id ? next : row),
            unread: unread.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 15), error: null }
          break
        }
      }
    } catch (error) {
      state[service].error = error instanceof MacOfficeError ? error.message : 'Could not complete the Apple app request. Try again.'
    }
    return structuredClone(state[service])
  }

  return async (input: MacOfficeAction): Promise<MacOfficeReply> => {
    const { service } = input
    const active = inFlight.get(service)
    if (input.action === 'read') {
      if (active) return active
      const currentDay = service === 'mail' || !state.calendar.dayStart || state.calendar.dayStart === calendarDay(now()).start
      if (!state[service].source || (currentDay && now().getTime() - (checked.get(service) ?? -Infinity) < 55_000)) {
        return structuredClone(state[service])
      }
    } else if (active) {
      if (input.action === 'refresh') return active
      return { ...structuredClone(state[service]), error: 'An Apple app request is already in progress.' }
    }
    const work = act(input).finally(() => inFlight.delete(service))
    inFlight.set(service, work)
    return work
  }
}
