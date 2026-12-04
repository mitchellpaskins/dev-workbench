import { z } from 'zod'
import { inboxId, type GoogleMessage } from '../../../shared/google-inbox'
import { GoogleError, GoogleTokenRejected } from './auth'

const endpoint = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const id = inboxId.regex(/^[a-zA-Z0-9_-]+$/)
const list = z.object({ messages: z.array(z.object({ id })).default([]) })
const labels = z.object({ id, labelIds: z.array(z.string()) })
const message = labels.extend({
  threadId: id, internalDate: z.string().regex(/^\d{1,15}$/), snippet: z.string().optional(),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]) }).optional()
})
export const inboxLimit = 15
export type MailRecord = Omit<GoogleMessage, 'canOpen'> & { webUrl: string }

async function api(request: typeof fetch, token: string, url: URL, signal: AbortSignal, body?: object) {
  const reply = await request(url, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    redirect: 'error', signal
  })
  if (reply.status === 404) return null
  if (reply.status === 401) throw new GoogleTokenRejected()
  if (reply.status === 403) throw new GoogleError('Gmail denied access. Check API activation and mailbox consent.', true)
  if (!reply.ok) throw new GoogleError(body ? 'Google did not confirm the read-state change. Refresh to check the message.'
    : 'Gmail refresh failed. Try again shortly.')
  return reply.json()
}

async function findIds(request: typeof fetch, token: string, unread: boolean, signal: AbortSignal) {
  const url = new URL(endpoint)
  url.searchParams.set('maxResults', String(inboxLimit))
  url.searchParams.append('labelIds', 'INBOX')
  if (unread) url.searchParams.append('labelIds', 'UNREAD')
  url.searchParams.set('fields', 'messages(id)')
  return list.parse(await api(request, token, url, signal)).messages.slice(0, inboxLimit).map(({ id }) => id)
}

async function detail(request: typeof fetch, token: string, id: string, address: string, signal: AbortSignal) {
  const url = new URL(endpoint + '/' + encodeURIComponent(id))
  url.searchParams.set('format', 'full')
  url.searchParams.set('fields', 'id,threadId,labelIds,internalDate,snippet,payload(headers)')
  const value = await api(request, token, url, signal)
  if (!value) return null
  const row = message.parse(value)
  if (row.id !== id) throw new GoogleError('Gmail returned a different message. Refresh the inbox.')
  if (!row.labelIds.includes('INBOX')) return null
  const header = (key: string) => row.payload?.headers.find(({ name }) => name.toLowerCase() === key)?.value.trim().slice(0, 500)
  const link = new URL('https://mail.google.com/mail/')
  link.searchParams.set('authuser', address)
  link.hash = 'all/' + row.threadId
  return {
    id, subject: header('subject') || '(No subject)', sender: header('from') || 'Unknown sender',
    receivedAt: new Date(Number(row.internalDate)).toISOString(), preview: row.snippet?.trim().slice(0, 255) ?? '',
    isRead: !row.labelIds.includes('UNREAD'), webUrl: link.href
  } satisfies MailRecord
}

export async function readMailbox(request: typeof fetch, token: string, address: string, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(20_000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  const [recentIds, unreadIds] = await Promise.all([
    findIds(request, token, false, signal), findIds(request, token, true, signal)
  ])
  const ids = [...new Set([...recentIds, ...unreadIds])]
  const messages = new Map<string, MailRecord>()
  for (let offset = 0; offset < ids.length; offset += 5) {
    const rows = await Promise.all(ids.slice(offset, offset + 5).map((id) => detail(request, token, id, address, signal)))
    for (const row of rows) if (row) messages.set(row.id, row)
  }
  const group = (ids: string[]) => ids.flatMap((id) => messages.get(id) ?? [])
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
  return { recent: group(recentIds), unread: group(unreadIds).filter((row) => !row.isRead) }
}

export async function setMessageRead(request: typeof fetch, token: string, messageId: string, isRead: boolean) {
  const key = id.parse(messageId)
  const url = new URL(endpoint + '/' + encodeURIComponent(key) + '/modify')
  url.searchParams.set('fields', 'id,labelIds')
  const result = await api(request, token, url, AbortSignal.timeout(12_000),
    isRead ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] })
  const confirmed = labels.safeParse(result)
  if (!confirmed.success || confirmed.data.id !== messageId || confirmed.data.labelIds.includes('UNREAD') === isRead) {
    throw new GoogleError('Google did not confirm the requested read state. Refresh to check the message.')
  }
}
