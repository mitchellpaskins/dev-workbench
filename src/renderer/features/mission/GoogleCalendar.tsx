import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { GoogleCalendarRequest } from '../../../shared/google-calendar'
import { GoogleInvitation } from './GoogleInvitation'
import { DayTimeline } from './DayTimeline'

const queryKey = ['google-calendar'] as const
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

export function GoogleCalendar() {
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
  const calendar = feed.data
  const busy = actions.isPending
  const signingIn = busy && (actions.variables?.action === 'connect' || actions.variables?.action === 'enable-responses')
  const account = calendar?.responseAccount ?? null
  const error = actions.error?.message || (feed.isError ? 'Could not load Google Calendar.' : calendar?.error)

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
    {calendar?.updatedAt && error && <p className="muted">Last synced at {time.format(new Date(calendar.updatedAt))}.</p>}
    {calendar && (calendar.state === 'connected' || calendar.events.length > 0) &&
      <DayTimeline dayStart={calendar.dayStart} events={calendar.events} label="Today's Google Calendar events"
        ready={calendar.state === 'connected' && !error} details={(event, schedule, timing) => <>
          {event.awaitingResponse && <small className="muted">Response requested</small>}
          <GoogleInvitation key={(account?.id ?? '') + ':' + (event.invitation?.version ?? event.id)} event={event} account={account} schedule={schedule}
            busy={busy} canRespond={calendar.state === 'connected' && timing !== 'Ended'} send={(request) => actions.mutate(request)} />
          {(event.canOpen || event.canJoin) && <div className="button-group">
            {event.canOpen && <button type="button" className="action" disabled={busy}
              onClick={() => actions.mutate({ action: 'open', id: event.id, target: 'event' })}>Open in Google Calendar</button>}
            {event.canJoin && <button type="button" className="action" disabled={busy}
              onClick={() => actions.mutate({ action: 'open', id: event.id, target: 'meeting' })}>Join meeting</button>}
          </div>}
        </>} />}
    {!signingIn && (calendar?.state === 'connected' || calendar?.state === 'reconnect' || feed.isError || calendar?.state === 'disconnected' && calendar.error) &&
      <div className="button-group">
        <button type="button" className="action" disabled={busy} onClick={() => actions.mutate({ action: 'refresh' })}>Refresh calendar</button>
        {calendar && (calendar.state === 'connected' || calendar.state === 'reconnect') && <button type="button" className="action" disabled={busy}
          onClick={() => actions.mutate({ action: 'disconnect' })}>Disconnect Google Calendar</button>}
      </div>}
  </>
}
