import { z } from 'zod'
import { inboxId, type OutlookMessage } from '../../../shared/outlook-inbox'
import { OutlookError, OutlookTokenRejected } from './auth'
import { outlookWebLink } from './graph'

const inboxUrl = 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages'
const sender = z.object({ name: z.string().nullish(), address: z.string().nullish() })
const message = z.object({
  id: inboxId, subject: z.string().nullish(), isRead: z.boolean(), webLink: z.string().nullish(),
  receivedDateTime: z.iso.datetime({ offset: true }), bodyPreview: z.string().nullish(),
  from: z.object({ emailAddress: sender.nullish() }).nullish()
})
const responsePage = z.object({ value: z.array(message) })
const readConfirmation = z.object({ id: inboxId, isRead: z.boolean() })
export const inboxLimit = 15

export type MailRecord = Omit<OutlookMessage, 'canOpen'> & { webUrl: string | null }

async function graphMail(request: typeof fetch, token: string, url: URL, cancel?: AbortSignal, update?: boolean) {
  const timeout = AbortSignal.timeout(12_000)
  const headers = new Headers({ Authorization: 'Bearer ' + token, Prefer: 'IdType="ImmutableId"' })
  const writing = update !== undefined
  if (writing) headers.set('Content-Type', 'application/json')
  const result = await request(url, {
    headers, redirect: 'error', signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout,
    method: writing ? 'PATCH' : 'GET', body: writing ? JSON.stringify({ isRead: update }) : undefined
  })
  if (result.status === 401) throw new OutlookTokenRejected()
  if (result.status === 403) throw new OutlookError('Microsoft denied inbox access. Check the app registration and mailbox consent.', true)
  if (writing && result.status === 404) throw new OutlookError('This message has moved or is unavailable. Refresh the inbox.')
  if (!result.ok) throw new OutlookError(writing
    ? 'Microsoft did not confirm the read-state change. Refresh to check the message.'
    : 'Outlook inbox refresh failed. Try again shortly.')
  return result.json()
}

function summarize(row: z.infer<typeof message>): MailRecord {
  const from = row.from?.emailAddress
  return {
    id: row.id, subject: row.subject?.trim().slice(0, 500) || '(No subject)',
    sender: (from?.name?.trim() || from?.address?.trim() || 'Unknown sender').slice(0, 500),
    receivedAt: new Date(row.receivedDateTime).toISOString(), preview: row.bodyPreview?.trim().slice(0, 255) ?? '',
    isRead: row.isRead, webUrl: outlookWebLink(row.webLink)
  }
}

async function readPage(request: typeof fetch, token: string, filter: string | null, cancel?: AbortSignal) {
  const url = new URL(inboxUrl)
  url.search = new URLSearchParams({
    '$top': String(inboxLimit), '$select': 'id,subject,isRead,webLink,receivedDateTime,bodyPreview,from',
    '$orderby': 'receivedDateTime desc'
  }).toString()
  if (filter) url.searchParams.set('$filter', filter)
  const { value } = responsePage.parse(await graphMail(request, token, url, cancel))
  return [...new Map(value.map((row) => [row.id, summarize(row)])).values()].slice(0, inboxLimit)
}

export async function readMailbox(request: typeof fetch, token: string, now: Date, cancel?: AbortSignal) {
  const [recent, unread] = await Promise.all([
    readPage(request, token, null, cancel),
    readPage(request, token, 'receivedDateTime le ' + now.toISOString() + ' and isRead eq false', cancel)
  ])
  // A read-state change between the two Graph requests can make their results disagree.
  const recentById = new Map(recent.map((row) => [row.id, row]))
  return { recent, unread: unread.map((row) => recentById.get(row.id) ?? row).filter((row) => !row.isRead) }
}

export async function setMessageRead(request: typeof fetch, token: string, id: string, isRead: boolean) {
  const url = new URL(inboxUrl)
  // Graph IDs are opaque path segments. Dot segments must never change the resource path.
  if (id === '.' || id === '..') throw new OutlookError('This Outlook message cannot be updated.')
  url.pathname += '/' + encodeURIComponent(id)
  const confirmed = readConfirmation.safeParse(await graphMail(request, token, url, undefined, isRead))
  if (!confirmed.success || confirmed.data.id !== id || confirmed.data.isRead !== isRead) {
    throw new OutlookError('Microsoft did not confirm the requested read state. Refresh to check the message.')
  }
}
