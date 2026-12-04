import { z } from 'zod'
import {
  calendarDay, invitationDecision, googleAccount, type InvitationProgress, type GoogleCalendarRequest, type GoogleCalendarSnapshot
} from '../../../shared/google-calendar'
import { googleRegistration, GoogleError, GoogleTokenRejected, readGoogleAccount, refreshGoogleToken, signInGoogle } from './auth'
import { readCalendar, readCalendarEvent, submitInvitationResponse, type CalendarRecord } from './calendar'

const responseAttempt = z.strictObject({
  id: z.string().min(1).max(2048), endsAt: z.iso.datetime(), decision: invitationDecision
})
export const googleCalendarCredential = z.strictObject({
  registration: googleRegistration, refreshToken: z.string().min(1), responseAccount: googleAccount.optional(),
  account: googleAccount, responseAttempts: z.array(responseAttempt).optional()
})
type Credential = z.infer<typeof googleCalendarCredential>
type Vault = {
  available: () => boolean
  read: () => Promise<Credential | null>
  save: (value: Credential) => Promise<void>
  remove: () => Promise<void>
}

function empty(state: GoogleCalendarSnapshot['state'] = 'disconnected', error: string | null = null): GoogleCalendarSnapshot {
  return { state, account: null, responseAccount: null, updatedAt: null, dayStart: null, events: [], error }
}

export function unavailableGoogleCalendar() {
  return empty('unavailable', 'Google Calendar is unavailable in this workspace.')
}

function calendarRange(from: Date, invitationAccess: boolean) {
  const day = calendarDay(from)
  if (!invitationAccess) return day
  const last = new Date(from)
  last.setDate(last.getDate() + 7)
  return { start: day.start, end: calendarDay(last).end }
}

export function googleCalendarService({ vault, pickRegistration, openExternal, request = fetch, now = () => new Date() }: {
  vault: Vault; pickRegistration: () => Promise<Credential['registration'] | null>; openExternal: (url: string) => Promise<void>; request?: typeof fetch; now?: () => Date
}) {
  let snapshot = empty()
  let records: CalendarRecord[] = []
  let credential: Credential | null | undefined
  let access: { accessToken: string; expiresAt: number } | undefined
  let inFlight: Promise<GoogleCalendarSnapshot> | undefined
  let signIn: AbortController | undefined
  let checkedAt = -Infinity

  // Keep provider-confirmed and unresolved submissions while the invitation is in the calendar window.
  const responses = new Map<string, { event: CalendarRecord; progress: InvitationProgress | null }>()

  function publish() {
    const source = new Map(records.map((event) => [event.id, event]))
    for (const attempt of credential?.responseAttempts ?? []) {
      const event = source.get(attempt.id)
      if (event?.awaitingResponse && !responses.has(event.id) && attempt.endsAt > now().toISOString()) {
        responses.set(event.id, { event, progress: { decision: attempt.decision, state: 'unverified' } })
      }
    }
    for (const [id, response] of responses) {
      const event = source.get(id)
      if (event?.decision) responses.set(id, { event, progress: null })
      if (!event && response.progress) source.set(id, response.event)
    }
    const day = calendarDay(now())
    snapshot = {
      ...snapshot,
      events: [...source.values()].filter((event) => event.startsAt < day.end || event.awaitingResponse || responses.has(event.id)).map((event) => {
        const { id, title, startsAt, endsAt, allDay, eventUrl, meetingUrl, version, organizer, decision } = event
        const response = responses.get(event.id)
        const recorded = decision ?? response?.event.decision ?? null
        const awaiting = event.awaitingResponse && !response
        const conflicts = awaiting ? records.filter((other) => other.id !== event.id && other.busy && other.decision !== 'decline'
          && other.startsAt < event.endsAt && event.startsAt < other.endsAt).slice(0, 3).map((other) => other.title) : []
        return {
          id, title, startsAt, endsAt, allDay, awaitingResponse: awaiting,
          canOpen: !!eventUrl, canJoin: !!meetingUrl && recorded !== 'decline' && response?.progress?.decision !== 'decline',
          invitation: awaiting || recorded || response ? {
            organizer, version: awaiting ? version : null, decision: recorded, conflicts, progress: response?.progress ?? null
          } : undefined
        }
      })
    }
  }

  function update(events: CalendarRecord[], dayStart: string) {
    for (const [id, response] of responses) if (response.event.endsAt <= dayStart) responses.delete(id)
    records = events
    snapshot = {
      ...snapshot, state: 'connected', account: credential?.account ?? null, responseAccount: credential?.responseAccount ?? null,
      updatedAt: now().toISOString(), dayStart, error: null
    }
    publish()
  }

  async function getAccess(saved: Credential) {
    if (!access || access.expiresAt <= Date.now() + 60_000) {
      const token = await refreshGoogleToken(request, saved.registration, saved.refreshToken,
        saved.responseAccount ? 'invitations' : 'calendar')
      if (token.refreshToken && token.refreshToken !== saved.refreshToken) {
        const rotated = { ...saved, refreshToken: token.refreshToken }
        await vault.save(rotated)
        credential = rotated
      }
      access = token
    }
    return access.accessToken
  }

  function problem(error: unknown, fallback: string) {
    return {
      ...snapshot,
      state: error instanceof GoogleError && error.reconnect ? 'reconnect' as const : snapshot.state,
      error: error instanceof GoogleError ? error.message : fallback
    }
  }

  async function refresh() {
    checkedAt = now().getTime()
    if (credential === undefined && !vault.available()) {
      snapshot = { ...snapshot, error: 'OS-backed credential storage is unavailable. Unlock it, then retry.' }
      return
    }
    try {
      if (credential === undefined) credential = await vault.read()
      const saved = credential
      if (!saved) {
        snapshot = empty()
        records = []
        access = undefined
        return
      }
      snapshot = { ...snapshot, state: 'connected', account: saved.account, responseAccount: saved.responseAccount ?? null }
      const day = calendarRange(now(), Boolean(saved.responseAccount))
      for (const attempt of [0, 1]) {
        try {
          const token = await getAccess(credential ?? saved)
          update(await readCalendar(request, token, day), day.start)
          return
        } catch (error) {
          if (!(error instanceof GoogleTokenRejected && attempt === 0)) throw error
          access = undefined
        }
      }
    } catch (error) {
      snapshot = problem(error, 'Google Calendar calendar refresh failed. Try again shortly.')
    }
  }

  async function connect(enableResponses: boolean) {
    if (!vault.available()) {
      snapshot = { ...snapshot, error: 'OS-backed credential storage is unavailable. Unlock it, then retry.' }
      return
    }
    const controller = new AbortController()
    signIn = controller
    try {
      const registration = credential?.registration ?? await pickRegistration()
      if (!registration || controller.signal.aborted) return
      const token = await signInGoogle(request, registration, openExternal, controller.signal,
        enableResponses ? 'invitations' : 'calendar', credential?.account.address)
      if (!token.refreshToken) throw new GoogleError('Google did not grant ongoing access. Check the app registration and consent.')
      const day = calendarRange(now(), enableResponses)
      const [events, account] = await Promise.all([
        readCalendar(request, token.accessToken, day, controller.signal),
        readGoogleAccount(request, token.accessToken, controller.signal)
      ])
      if (credential?.account && account.id !== credential.account.id) {
        throw new GoogleError('You chose a different Google account. Disconnect the calendar first to switch accounts.')
      }
      controller.signal.throwIfAborted()
      // After validation, persist and publish the same connection as a single operation.
      signIn = undefined
      const saved: Credential = { registration, account, refreshToken: token.refreshToken }
      if (enableResponses) {
        saved.responseAccount = account
        if (credential?.account.id === account.id) saved.responseAttempts = credential.responseAttempts
      }
      await vault.save(saved)
      credential = saved
      access = token
      update(events, day.start)
    } catch (error) {
      if (!controller.signal.aborted) {
        const previousState = snapshot.state
        snapshot = problem(error, 'Workbench could not connect to Google Calendar. Check the app permissions and try again.')
        if (enableResponses && !credential?.responseAccount) snapshot = { ...snapshot, state: previousState }
      }
    } finally {
      controller.abort()
      checkedAt = now().getTime()
      signIn = undefined
    }
  }

  async function disconnect() {
    try {
      await vault.remove()
      credential = null
      snapshot = empty()
      records = []
      responses.clear()
      access = undefined
      checkedAt = now().getTime()
    } catch {
      snapshot = { ...snapshot, error: 'Workbench could not remove the saved Google Calendar connection. Try again.' }
    }
  }

  function replaceEvent(id: string, latest: CalendarRecord | null) {
    const index = records.findIndex((event) => event.id === id)
    if (index === -1) return
    if (latest) records[index] = latest
    else records.splice(index, 1)
  }

  async function saveAttempts(attempts: z.infer<typeof responseAttempt>[]) {
    if (!credential) throw new GoogleError('Reconnect Google Calendar before responding.')
    const next = { ...credential, responseAttempts: attempts }
    await vault.save(next)
    credential = next
  }

  async function respond(input: Extract<GoogleCalendarRequest, { action: 'respond' }>) {
    try {
      const saved = credential
      if (!saved?.responseAccount || saved.responseAccount.id !== input.accountId || snapshot.state !== 'connected') {
        throw new GoogleError('Select an invitation from the connected Google Calendar calendar.')
      }
      const event = records.find(({ id }) => id === input.id)
      const day = calendarRange(now(), true)
      if (responses.has(input.id)) return
      if (snapshot.dayStart !== day.start || !event?.awaitingResponse || event.version !== input.version) {
        throw new GoogleError('This invitation has changed. Refresh the calendar before responding.')
      }
      const accessToken = await getAccess(saved)
      const latest = await readCalendarEvent(request, accessToken, event.id)
      if (!latest?.awaitingResponse || latest.version !== input.version || latest.endsAt <= now().toISOString()
        || latest.startsAt >= day.end || calendarDay(now()).start !== day.start) {
        replaceEvent(event.id, latest && latest.startsAt < day.end && latest.endsAt > day.start ? latest : null)
        publish()
        throw new GoogleError('This invitation has changed. Review the updated event before responding.')
      }

      const attempts = (credential?.responseAttempts ?? []).filter((attempt) => attempt.endsAt > now().toISOString())
      try {
        await saveAttempts([...attempts, { id: latest.id, endsAt: latest.endsAt, decision: input.decision }])
      } catch {
        throw new GoogleError('Workbench could not save the local duplicate-response guard. Retry before submitting.')
      }
      let state: InvitationProgress['state'] = 'submitted'
      try {
        await submitInvitationResponse(request, accessToken, latest, input.decision, input.sendResponse)
      } catch (error) {
        if (error instanceof GoogleError) {
          await saveAttempts(attempts).catch(() => {})
          publish()
          throw error
        }
        state = 'unverified'
      }
      responses.set(latest.id, { event: latest, progress: { state, decision: input.decision } })
      snapshot = { ...snapshot, error: null }
      const confirmed = await readCalendarEvent(request, accessToken, latest.id).catch(() => undefined)
      if (confirmed !== undefined) {
        if (confirmed?.decision) responses.set(confirmed.id, { event: confirmed, progress: null })
        replaceEvent(latest.id, confirmed && confirmed.startsAt < day.end && confirmed.endsAt > day.start ? confirmed : null)
      }
      publish()
    } catch (error) {
      snapshot = problem(error, 'Workbench could not verify the invitation. Refresh the calendar before trying again.')
    }
  }

  function run(action: () => Promise<void>) {
    inFlight = action().then(() => snapshot).finally(() => { inFlight = undefined })
    return inFlight
  }

  async function command(input: GoogleCalendarRequest): Promise<GoogleCalendarSnapshot> {
    if (input.action === 'cancel') {
      signIn?.abort()
      return snapshot
    }
    if (input.action === 'open') {
      const event = snapshot.dayStart === calendarDay(now()).start &&
        (records.find(({ id }) => id === input.id) ?? responses.get(input.id)?.event)
      const response = responses.get(input.id)
      const canJoin = response?.progress?.decision !== 'decline' && (event && event.decision) !== 'decline'
      const url = event && (input.target === 'meeting' ? canJoin && event.meetingUrl : event.eventUrl)
      try {
        if (!url) throw new Error('missing link')
        await openExternal(url)
        return snapshot
      } catch {
        return { ...snapshot, error: 'Workbench could not open this Google Calendar link.' }
      }
    }
    if (input.action === 'read') {
      if (inFlight) return signIn ? snapshot : inFlight
      if (snapshot.state === 'reconnect' || (now().getTime() - checkedAt < 55_000
        && (!snapshot.dayStart || snapshot.dayStart === calendarDay(now()).start))) return snapshot
      return run(refresh)
    }
    if (input.action === 'refresh') return inFlight ?? run(refresh)
    if (inFlight) {
      if (signIn || input.action === 'connect' || input.action === 'enable-responses') return { ...snapshot, error: 'An Google Calendar action is already in progress. Try again shortly.' }
      await inFlight
      return command(input)
    }
    if (input.action === 'connect') return run(() => connect(Boolean(credential?.responseAccount)))
    if (input.action === 'enable-responses') {
      const saved = credential
      if (snapshot.state !== 'connected' || !saved || saved.responseAccount) return snapshot
      return run(() => connect(true))
    }
    if (input.action === 'respond') return run(() => respond(input))
    return run(disconnect)
  }

  return { command, close: () => signIn?.abort() }
}
