import { useEffect, useState, type ReactNode } from 'react'
import { calendarDay } from '../../../shared/google-calendar'

type DayEvent = { id: string; title: string; startsAt: string; endsAt: string; allDay: boolean }
type Timing = 'Ended' | 'Now' | 'Upcoming'

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' })

export function DayTimeline<Event extends DayEvent>({ dayStart, events, label, ready, details }: {
  dayStart: string | null
  events: Event[]
  label: string
  ready: boolean
  details: (event: Event, schedule: string, timing: Timing) => ReactNode
}) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const update = () => setNow(Date.now())
    const timer = window.setInterval(update, 15_000)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [])

  const today = new Date(now)
  const day = calendarDay(today)
  const rows = dayStart === day.start ? events.filter(({ startsAt, endsAt }) =>
    startsAt < day.end && (startsAt >= day.start || endsAt > day.start)) : []
  const allDay = rows.filter((event) => event.allDay)
  const timed = rows.filter((event) => !event.allDay).sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  const firstFuture = timed.findIndex(({ startsAt }) => Date.parse(startsAt) > now)

  function eventRow(event: Event) {
    const start = new Date(event.startsAt)
    const end = new Date(event.endsAt)
    const timing = end.getTime() <= now ? 'Ended' : start.getTime() <= now ? 'Now' : 'Upcoming'
    return <li key={event.id} className="day-event" data-current={!event.allDay && timing === 'Now'}>
      <div className="day-time">{event.allDay ? 'All day' : <>
        <time dateTime={event.startsAt}>{clock.format(start)}</time>
        <small><time dateTime={event.endsAt}>{clock.format(end)}</time></small>
      </>}</div>
      <div className="day-card">
        <strong>{event.title || '(No title)'}</strong>
        {details(event, event.allDay ? 'All day' : clock.formatRange(start, end), timing)}
      </div>
    </li>
  }

  return <>
    <p className="day-date">{date.format(today)}</p>
    {ready && !rows.length && <p className="muted">No events today.</p>}
    {rows.length > 0 && <ul className="day-timeline" aria-label={label}>
      {allDay.map(eventRow)}
      {timed.slice(0, firstFuture === -1 ? timed.length : firstFuture).map(eventRow)}
      {timed.length > 0 && <li className="day-now"><time dateTime={today.toISOString()}>{clock.format(today)}</time><span>Now</span></li>}
      {firstFuture !== -1 && timed.slice(firstFuture).map(eventRow)}
    </ul>}
  </>
}
