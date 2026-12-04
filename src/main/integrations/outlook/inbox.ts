import { z } from 'zod'
import { outlookAccount, outlookRegistration } from '../../../shared/outlook'
import {
  type OutlookInboxRequest, type OutlookInboxSnapshot, type OutlookMessage
} from '../../../shared/outlook-inbox'
import { OutlookError, OutlookTokenRejected, refreshOutlookToken, signInOutlook } from './auth'
import { inboxLimit, readMailbox, setMessageRead, type MailRecord } from './mail-graph'
import { readOutlookAccount } from './account'

export const outlookInboxCredential = z.strictObject({
  registration: outlookRegistration, refreshToken: z.string().min(1), account: outlookAccount
})
type Credential = z.infer<typeof outlookInboxCredential>
type Vault = {
  available: () => boolean
  read: () => Promise<Credential | null>
  save: (value: Credential) => Promise<void>
  remove: () => Promise<void>
}

function empty(state: OutlookInboxSnapshot['state'] = 'disconnected'): OutlookInboxSnapshot {
  return { state, account: null, recent: [], unread: [], updatedAt: null, error: null }
}

export function unavailableOutlookInbox() {
  return empty('unavailable')
}

function expose({ webUrl, ...record }: MailRecord): OutlookMessage {
  return { ...record, canOpen: !!webUrl }
}

export function outlookInboxService({ vault, openExternal, request = fetch, now = () => new Date() }: {
  vault: Vault; openExternal: (url: string) => Promise<void>; request?: typeof fetch; now?: () => Date
}) {
  let snapshot = empty()
  let credential: Credential | null | undefined
  let access: { accessToken: string; expiresAt: number } | undefined
  let records = new Map<string, MailRecord>()
  let inFlight: Promise<OutlookInboxSnapshot> | undefined
  let signIn: AbortController | undefined
  let checkedAt = -Infinity

  function fail(error: unknown, fallback: string) {
    snapshot = {
      ...snapshot,
      state: error instanceof OutlookError && error.reconnect ? 'reconnect' : snapshot.state,
      error: error instanceof OutlookError ? error.message : fallback
    }
  }

  function apply(account: Credential['account'], { recent, unread }: Awaited<ReturnType<typeof readMailbox>>) {
    records = new Map([...recent, ...unread].map((row) => [row.id, row]))
    snapshot = {
      state: 'connected', account, recent: recent.map(expose), unread: unread.map(expose),
      updatedAt: now().toISOString(), error: null
    }
  }

  async function token(saved: Credential) {
    if (access && access.expiresAt > Date.now() + 60_000) return access.accessToken
    const fresh = await refreshOutlookToken(request, saved.registration, saved.refreshToken, 'inbox')
    if (fresh.refreshToken && fresh.refreshToken !== saved.refreshToken) {
      const rotated = { ...saved, refreshToken: fresh.refreshToken }
      await vault.save(rotated)
      credential = rotated
    }
    access = fresh
    return fresh.accessToken
  }

  async function read(saved: Credential) {
    try {
      return await readMailbox(request, await token(saved), now())
    } catch (error) {
      if (!(error instanceof OutlookTokenRejected)) throw error
      access = undefined
      return readMailbox(request, await token(credential ?? saved), now())
    }
  }

  function checkStorage() {
    if (!vault.available()) throw new OutlookError('OS-backed credential storage is unavailable. Unlock it, then retry.')
  }

  async function refresh() {
    checkedAt = now().getTime()
    try {
      if (credential === undefined) {
        checkStorage()
        credential = await vault.read()
      }
      const saved = credential
      if (!saved) {
        snapshot = empty()
        return
      }
      snapshot = { ...snapshot, state: 'connected', account: saved.account }
      apply(saved.account, await read(saved))
    } catch (error) {
      fail(error, 'Outlook inbox refresh failed. Try again shortly.')
    }
  }

  async function connect(registration: Credential['registration']) {
    const controller = new AbortController()
    signIn = controller
    try {
      checkStorage()
      const result = await signInOutlook(request, registration, openExternal, controller.signal, 'inbox')
      if (!result.refreshToken) throw new OutlookError('Microsoft did not grant ongoing access. Check the app registration and consent.')
      const [account, mailbox] = await Promise.all([
        readOutlookAccount(request, result.accessToken, controller.signal),
        readMailbox(request, result.accessToken, now(), controller.signal)
      ])
      controller.signal.throwIfAborted()
      signIn = undefined
      const saved = { registration, account, refreshToken: result.refreshToken }
      await vault.save(saved)
      credential = saved
      access = result
      apply(account, mailbox)
    } catch (error) {
      if (!controller.signal.aborted) fail(error, 'Workbench could not connect to the Outlook inbox. Check your mailbox permissions.')
    } finally {
      controller.abort()
      signIn = undefined
      checkedAt = now().getTime()
    }
  }

  async function disconnect() {
    try {
      await vault.remove()
      snapshot = empty()
      records.clear()
      credential = null
      access = undefined
      checkedAt = now().getTime()
    } catch {
      snapshot = { ...snapshot, error: 'Workbench could not remove the Outlook inbox connection. Try again.' }
    }
  }

  function findMessage({ accountId, id }: { accountId: string; id: string }) {
    const record = accountId === credential?.account.id && records.get(id)
    if (!record) throw new OutlookError('This message is no longer available in the connected inbox. Refresh the inbox.')
    return record
  }

  async function setRead(input: Extract<OutlookInboxRequest, { action: 'set-read' }>) {
    try {
      const record = findMessage(input)
      if (!credential || snapshot.state !== 'connected') throw new OutlookError('Reconnect the inbox to change read state.', true)
      if (record.isRead === input.isRead) return
      await setMessageRead(request, await token(credential), record.id, input.isRead)
      const confirmed = { ...record, isRead: input.isRead }
      const updated = expose(confirmed)
      const recent = snapshot.recent.map((row) => row.id === record.id ? updated : row)
      const unread = snapshot.unread.filter((row) => row.id !== record.id)
      if (!input.isRead) unread.push(updated)
      unread.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      const shownUnread = unread.slice(0, inboxLimit)
      records.set(record.id, confirmed)
      const visible = new Set([...recent, ...shownUnread].map((row) => row.id))
      for (const id of records.keys()) if (!visible.has(id)) records.delete(id)
      snapshot = { ...snapshot, recent, unread: shownUnread, error: null }
    } catch (error) {
      fail(error, 'The read-state change was not confirmed. Refresh to check the message.')
    }
  }

  function run(action: () => Promise<void>) {
    inFlight = action().then(() => snapshot).finally(() => { inFlight = undefined })
    return inFlight
  }

  async function command(input: OutlookInboxRequest): Promise<OutlookInboxSnapshot> {
    if (input.action === 'cancel') {
      signIn?.abort()
      return snapshot
    }
    if (input.action === 'read') {
      if (inFlight) return signIn ? snapshot : inFlight
      if (snapshot.state === 'reconnect' || now().getTime() - checkedAt < 55_000) return snapshot
      return run(refresh)
    }
    if (input.action === 'refresh') return signIn ? snapshot : inFlight ?? run(refresh)
    if (inFlight) {
      if (signIn || input.action === 'connect') return { ...snapshot, error: 'An Outlook inbox action is in progress.' }
      await inFlight
      return command(input)
    }
    if (input.action === 'connect') return run(() => connect(input.registration))
    if (input.action === 'disconnect') return run(disconnect)
    if (input.action === 'set-read') return run(() => setRead(input))
    try {
      const url = findMessage(input).webUrl
      if (!url) throw new OutlookError('This message has no supported Outlook link.')
      await openExternal(url)
      return snapshot
    } catch (error) {
      return { ...snapshot, error: error instanceof OutlookError ? error.message : 'Workbench could not open the message in Outlook.' }
    }
  }

  return { command, close: () => signIn?.abort() }
}
