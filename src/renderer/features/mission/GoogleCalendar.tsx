import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { calendarDay, type GoogleCalendarRequest } from '../../../shared/google-calendar'
import { GoogleInvitation } from './GoogleInvitation'

const queryKey = ['google-calendar'] as const
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

function countdown(startsAt: number, now: number) {
  const minutes = Math.ceil((startsAt - now) / 60_000)
  if (minutes < 60) return 'in ' + minutes + ' min'
  const hours = Math.floor(minutes / 60)
  return 'in ' + hours + ' hr' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '')
}

export function GoogleCalendar() {
  const [now, setNow] = useState(Date.now)
  const client = useQueryClient()
  const actions = useMutation({
    mutationFn: (request: GoogleCalendarRequest) => window.workbench.googleCalendar(request),
    onSuccess: async (snapshot) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, snapshot)
    }
  })
  const cancel = useMutation({ mutationFn: () => window.workbench.googleCalendar({ action: 'cancel' }) })
  const feed = useQuery({
    queryKey, queryFn: () => window.workbench.googleCalendar({ action: 'read' }), retry: false,
    enabled: !actions.isPending, refetchInterval: 60_000
  })
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [])

  const calendar = feed.data
  const day = calendarDay(new Date(now))
  const current = calendar?.dayStart === day.start ? calendar?.events ?? [] : []
  const events = current.filter((event) => event.startsAt < day.end)
  const upcoming = current.filter((event) => event.startsAt >= day.end)
  const next = events.find(({ allDay, startsAt }) => !allDay && Date.parse(startsAt) > now)
  const busy = actions.isPending
  const signingIn = busy && (actions.variables?.action === 'connect' || actions.variables?.action === 'enable-responses')
  const account = calendar?.responseAccount ?? null
  const error = actions.error?.message || (feed.isError ? 'Could not load Google Calendar.' : calendar?.error)

  function eventList(rows: typeof events, label: string, includeDate = false) {
    if (!rows.length) return null
    return <ul className="mission-rows service-events" aria-label={label}>
      {rows.map((event) => {
        const timing = Date.parse(event.endsAt) <= now ? 'Ended' : Date.parse(event.startsAt) <= now ? 'Now' : 'Upcoming'
        const slot = event.allDay ? 'All day' : time.formatRange(new Date(event.startsAt), new Date(event.endsAt))
        const schedule = includeDate ? date.format(new Date(event.startsAt)) + ' · ' + slot : slot
        return <li key={event.id}>
          <strong>{event.title}</strong>
          <small className="muted">{[schedule, event.allDay ? '' : timing, event.awaitingResponse ? 'Response requested' : ''].filter(Boolean).join(' · ')}</small>
          <GoogleInvitation key={(account?.id ?? '') + ':' + (event.invitation?.version ?? event.id)} event={event} account={account} schedule={schedule}
            busy={busy} canRespond={calendar?.state === 'connected' && timing !== 'Ended'} send={(request) => actions.mutate(request)} />
          {(event.canOpen || event.canJoin) && <div className="button-group">
            {event.canOpen && <button type="button" className="action" disabled={busy}
              onClick={() => actions.mutate({ action: 'open', id: event.id, target: 'event' })}>Open in Google Calendar</button>}
            {event.canJoin && <button type="button" className="action" disabled={busy}
              onClick={() => actions.mutate({ action: 'open', id: event.id, target: 'meeting' })}>Join meeting</button>}
          </div>}
        </li>
      })}
    </ul>
  }

  return <>
    {!calendar && !error && <p className="muted" role="status">Loading Google Calendar…</p>}
    {error && <p className="error-text" role="status">{error}</p>}
    {calendar && ['disconnected', 'reconnect'].includes(calendar.state) && <button type="button" className="action"
      disabled={busy} onClick={() => actions.mutate({ action: 'connect' })}>
      {calendar.state === 'reconnect' ? 'Reconnect Google Calendar' : 'Connect Google Calendar'}
    </button>}
    {signingIn && <p role="status">Complete Google sign-in in your browser.{' '}
      <button className="action" type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancel sign-in</button>
    </p>}
    {calendar?.state === 'connected' && calendar.account && <p className="muted service-account">{calendar.account.address}</p>}
    {calendar?.state === 'connected' && !account &&
      <button type="button" className="action" disabled={busy} onClick={() => actions.mutate({ action: 'enable-responses' })}>
        Enable invitation responses
      </button>}
    {next && <p className="service-next"><strong>Next today</strong> {next.title} · {time.format(new Date(next.startsAt))} ({countdown(Date.parse(next.startsAt), now)})</p>}
    {calendar?.updatedAt && error && <p className="muted">Last synced at {time.format(new Date(calendar.updatedAt))}.</p>}
    {calendar?.state === 'connected' && !error && events.length === 0 && <p className="muted">No events today.</p>}
    {eventList(events, "Today's Google Calendar events")}
    {upcoming.length > 0 && <div className="service-upcoming">
      <h4>Upcoming invitations</h4>
      {eventList(upcoming, 'Upcoming Google invitations', true)}
    </div>}
    {!signingIn && (calendar?.state === 'connected' || calendar?.state === 'reconnect' || feed.isError || calendar?.state === 'disconnected' && calendar.error) &&
      <div className="button-group">
        <button type="button" className="action" disabled={busy} onClick={() => actions.mutate({ action: 'refresh' })}>Refresh calendar</button>
        {calendar && (calendar.state === 'connected' || calendar.state === 'reconnect') && <button type="button" className="action" disabled={busy}
          onClick={() => actions.mutate({ action: 'disconnect' })}>Disconnect Google Calendar</button>}
      </div>}
  </>
}
