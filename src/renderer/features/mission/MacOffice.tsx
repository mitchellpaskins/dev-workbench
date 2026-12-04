import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { calendarDay } from '../../../shared/google-calendar'
import type { MacOfficeAction, MacOfficeReply } from '../../../shared/mac-office'
import { GmailInbox } from './GmailInbox'
import { GoogleCalendar } from './GoogleCalendar'

type Service = MacOfficeAction['service']
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dateAndTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

function useSource(service: Service) {
  const key = 'office-source-' + service
  const [source, set] = useState<'apple' | 'google'>(() => localStorage.getItem(key) === 'google' ? 'google' : 'apple')
  return [source, (next: 'apple' | 'google') => {
    localStorage.setItem(key, next)
    set(next)
  }] as const
}

export function OfficeWidget({ service, macAvailable }: { service: Service; macAvailable: boolean }) {
  const [source, setSource] = useSource(service)
  const google = service === 'mail' ? <GmailInbox /> : <GoogleCalendar />
  if (!macAvailable) return google
  return <>
    <label className="github-filter">Data source
      <select aria-label={service === 'mail' ? 'Inbox data source' : 'Calendar data source'} value={source}
        onChange={(event) => setSource(event.target.value === 'google' ? 'google' : 'apple')}>
        <option value="apple">{service === 'mail' ? 'Apple Mail' : 'Apple Calendar'}</option>
        <option value="google">{service === 'mail' ? 'Gmail API' : 'Google Calendar API'}</option>
      </select>
    </label>
    {source === 'apple' ? <AppleOffice service={service} /> : google}
  </>
}

function AppleOffice({ service }: { service: Service }) {
  const key = ['mac-office', service] as const
  const client = useQueryClient()
  const actions = useMutation({
    mutationFn: (request: MacOfficeAction) => window.workbench.macOffice(request),
    onSuccess: async (reply) => {
      await client.cancelQueries({ queryKey: key })
      client.setQueryData(key, reply)
    }
  })
  const query = useQuery({ queryKey: key, queryFn: () => window.workbench.macOffice({ action: 'read', service }),
    enabled: !actions.isPending, retry: false,
    refetchInterval: ({ state }) => state.data?.source ? 60_000 : false })
  const snapshot = query.data
  const subject = service === 'mail' ? 'Apple Mail' : 'Apple Calendar'
  const error = actions.error?.message ?? query.error?.message ?? snapshot?.error
  const [selection, setSelection] = useState('')
  const [changing, setChanging] = useState(false)
  const selected = snapshot?.choices.some(({ id }) => id === selection) ? selection : snapshot?.choices[0]?.id ?? ''
  const submit = actions.mutate
  return <>
    {error && <p className="error-text" role="status">{error}</p>}
    {!snapshot && !error && <p className="muted" role="status">Checking {subject}…</p>}
    {snapshot?.available === false && <p className="muted">{subject} is available in local Workbench on macOS.</p>}
    {snapshot?.source && <p className="muted service-account">{[snapshot.source.title, snapshot.source.detail].filter(Boolean).join(' · ')}</p>}
    {snapshot?.updatedAt && error && <p className="muted">Last synced {dateAndTime.format(new Date(snapshot.updatedAt))}.</p>}
    {snapshot?.available && (!snapshot.source || changing) && <>
      {!snapshot.choices.length && <button type="button" className="action" disabled={actions.isPending}
        onClick={() => submit({ action: 'discover', service })}>{service === 'mail' ? 'Find Apple Mail accounts' : 'Find Apple calendars'}</button>}
      {snapshot.choices.length > 0 && <div className="button-group">
        <select aria-label={service === 'mail' ? 'Apple Mail account' : 'Apple calendar'} value={selected} disabled={actions.isPending}
          onChange={(event) => setSelection(event.target.value)}>
          {snapshot.choices.map(({ id, title, detail }) => <option key={id} value={id}>{[title, detail].filter(Boolean).join(' · ')}</option>)}
        </select>
        <button type="button" className="action" disabled={!selected || actions.isPending} onClick={() =>
          submit({ action: 'select', service, id: selected }, { onSuccess: (value) => { if (value.source?.id === selected) setChanging(false) } })
        }>Use this {service === 'mail' ? 'inbox' : 'calendar'}</button>
      </div>}
    </>}
    {actions.isPending && actions.variables?.action === 'discover' && <p className="muted" role="status">
      Check for a macOS permission prompt.
    </p>}
    {snapshot?.source && snapshot.service === 'calendar' && <AppleAgenda snapshot={snapshot} busy={actions.isPending} act={submit} />}
    {snapshot?.source && snapshot.service === 'mail' && <AppleInbox snapshot={snapshot} busy={actions.isPending} act={submit} />}
    {snapshot?.available && <div className="button-group">
      <button type="button" className="action" disabled={actions.isPending} onClick={() => submit({ action: 'open-app', service })}>
        Open {subject}
      </button>
      {snapshot.source && <>
        <button type="button" className="action" disabled={actions.isPending} onClick={() => submit({ action: 'refresh', service })}>Refresh</button>
        <button type="button" className="action" disabled={actions.isPending} onClick={() => {
          setChanging((value) => !value)
          if (!changing) submit({ action: 'discover', service })
        }}>{changing ? 'Hide choices' : 'Change selection'}</button>
        <button type="button" className="action" disabled={actions.isPending} onClick={() => {
          setChanging(false)
          submit({ action: 'disconnect', service })
        }}>Disconnect</button>
      </>}
    </div>}
  </>
}

type Actions<T extends Service> = {
  snapshot: Extract<MacOfficeReply, { service: T }>
  busy: boolean
  act: (action: MacOfficeAction) => void
}

function AppleAgenda({ snapshot, busy, act }: Actions<'calendar'>) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(timer)
  }, [])
  const day = calendarDay(new Date(now))
  const events = (snapshot.dayStart === day.start ? snapshot.events : []).filter((event) =>
    event.startsAt < day.end || event.awaitingResponse)
  const next = events.find((event) => !event.allDay && event.startsAt < day.end && Date.parse(event.startsAt) > now)
  return <>
    {next && <p className="service-next"><strong>Next today</strong> {next.title} · {clock.format(new Date(next.startsAt))}
      {' (in '}{Math.ceil((Date.parse(next.startsAt) - now) / 60_000)}{' min)'}</p>}
    {!snapshot.error && snapshot.updatedAt && events.length === 0 && <p className="muted">No events today.</p>}
    {events.length > 0 && <ul className="mission-rows service-events" aria-label="Apple Calendar agenda">
      {events.map((event) => <li key={event.id}>
        <strong>{event.title || '(No title)'}</strong>
        <small className="muted">{[
          event.startsAt >= day.end ? date.format(new Date(event.startsAt)) : '',
          event.allDay ? 'All day' : clock.formatRange(new Date(event.startsAt), new Date(event.endsAt)),
          event.awaitingResponse ? 'Respond in Apple Calendar' : ''
        ].filter(Boolean).join(' · ')}</small>
        {event.canJoin && snapshot.source && <button className="action" type="button" disabled={busy}
          onClick={() => act({ action: 'join', service: 'calendar', id: event.id, sourceId: snapshot.source!.id })}>Join meeting</button>}
      </li>)}
    </ul>}
  </>
}

function AppleInbox({ snapshot, busy, act }: Actions<'mail'>) {
  const [unread, setUnread] = useState(false)
  const rows = unread ? snapshot.unread : snapshot.recent
  const sourceId = snapshot.source?.id
  if (!sourceId) return null
  return <>
    <div className="button-group" aria-label="Apple Mail filter">
      <button type="button" className="action" aria-pressed={!unread} onClick={() => setUnread(false)}>Recent</button>
      <button type="button" className="action" aria-pressed={unread} onClick={() => setUnread(true)}>Unread</button>
    </div>
    {!snapshot.error && snapshot.updatedAt && rows.length === 0 && <p className="muted">{unread ? 'No unread messages.' : 'No recent messages.'}</p>}
    {rows.length > 0 && <ul className="mission-rows service-messages" aria-label={unread ? 'Unread Apple Mail messages' : 'Recent Apple Mail messages'}>
      {rows.map(({ id, version, title, sender, receivedAt, preview, isRead }) => <li key={sourceId + ':' + id}>
        <details>
          <summary><strong>{title || '(No subject)'}</strong>{!isRead && <small className="service-unread">Unread</small>}
            <small className="muted service-sender">{sender || 'Unknown sender'} · {dateAndTime.format(new Date(receivedAt))}</small>
          </summary>
          <p>{preview || 'No preview available.'}</p>
          <div className="button-group">
            <button type="button" className="action" disabled={busy} onClick={() =>
              act({ action: 'open-message', service: 'mail', sourceId, id, version })}>Open in Mail</button>
            <button type="button" className="action" disabled={busy} onClick={() =>
              act({ action: 'set-read', service: 'mail', sourceId, id, version, isRead: !isRead })}>{isRead ? 'Mark unread' : 'Mark read'}</button>
          </div>
        </details>
      </li>)}
    </ul>}
  </>
}
