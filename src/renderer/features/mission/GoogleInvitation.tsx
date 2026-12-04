import { useId, useState } from 'react'
import {
  invitationDecision, type InvitationDecision, type GoogleCalendarRequest, type GoogleCalendarSnapshot
} from '../../../shared/google-calendar'

const labels: Record<InvitationDecision, { action: string; result: string }> = {
  accept: { action: 'Accept', result: 'Accepted' },
  tentative: { action: 'Tentative', result: 'Tentatively accepted' },
  decline: { action: 'Decline', result: 'Declined' }
}

export function GoogleInvitation({ event, account, schedule, busy, canRespond, send }: {
  event: GoogleCalendarSnapshot['events'][number]
  account: GoogleCalendarSnapshot['responseAccount']
  schedule: string
  busy: boolean
  canRespond: boolean
  send: (request: GoogleCalendarRequest) => void
}) {
  const responseId = useId()
  const [review, setReview] = useState(false)
  const [response, setResponse] = useState<InvitationDecision | ''>('')
  const [sendResponse, setSendResponse] = useState(true)
  const invitation = event.invitation
  if (!invitation) return null
  const { organizer, version, decision, conflicts, progress } = invitation
  const submit = account && version && canRespond && event.awaitingResponse
  const hasReview = submit && review

  function close() {
    setReview(false)
    setResponse('')
    setSendResponse(true)
  }

  return <>
    {organizer && <small className="muted">Organiser {organizer}</small>}
    {conflicts.length > 0 && <small className="muted">Overlaps with {conflicts.join(', ')}</small>}
    {decision && <small role="status">{labels[decision].result} in Google Calendar</small>}
    {progress && <small role="status">{progress.state === 'submitted'
      ? labels[progress.decision].action + ' request received by Google Calendar. Waiting for calendar confirmation.'
      : 'Workbench could not verify the ' + labels[progress.decision].action.toLowerCase() + ' request. Check the invitation in Google Calendar.'}</small>}
    {submit && !review && <button type="button" className="action service-rsvp-button" disabled={busy} onClick={() => setReview(true)}>
      Respond to invitation
    </button>}
    {hasReview && <form className="service-form service-rsvp" aria-label={'Respond to ' + event.title} onSubmit={(form) => {
      form.preventDefault()
      if (!response) return
      send({ action: 'respond', accountId: account.id, id: event.id, version, decision: response, sendResponse })
      close()
    }}>
      <p>{event.title} · {schedule}<br />Responding as {account.address}</p>
      <label htmlFor={responseId}>Response</label>
      <select id={responseId} required value={response} disabled={busy} onChange={(input) => {
        const parsed = invitationDecision.safeParse(input.target.value)
        setResponse(parsed.success ? parsed.data : '')
      }}>
        <option value="">Choose a response</option>
        <option value="accept">Accept</option>
        <option value="tentative">Tentative</option>
        <option value="decline">Decline</option>
      </select>
      <label className="service-rsvp-checkbox">
        <input type="checkbox" checked={sendResponse} disabled={busy} onChange={(input) => setSendResponse(input.target.checked)} />
        Send Google Calendar notifications
      </label>
      <div className="button-group">
        <button className="action" type="submit" disabled={busy || !response}>Submit response</button>
        <button className="action" type="button" onClick={close}>Cancel</button>
      </div>
    </form>}
  </>
}
