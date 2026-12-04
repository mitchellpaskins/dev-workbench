import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { OutlookInboxRequest } from '../../../shared/outlook-inbox'
import { OutlookConnection } from './OutlookConnection'

const queryKey = ['outlook-inbox'] as const
const received = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function OutlookInbox() {
  const [view, setView] = useState<'recent' | 'unread'>('recent')
  const client = useQueryClient()
  const actions = useMutation({
    mutationFn: (request: OutlookInboxRequest) => window.workbench.outlookInbox(request),
    onSuccess: async (snapshot) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, snapshot)
    }
  })
  const cancel = useMutation({ mutationFn: () => window.workbench.outlookInbox({ action: 'cancel' }) })
  const feed = useQuery({
    queryKey, queryFn: () => window.workbench.outlookInbox({ action: 'read' }), retry: false,
    enabled: !actions.isPending, refetchInterval: 60_000
  })
  const inbox = feed.data
  const account = inbox?.account
  const messages = inbox?.[view] ?? []
  const busy = actions.isPending
  const signingIn = busy && actions.variables?.action === 'connect'
  const error = actions.error?.message || cancel.error?.message || (feed.isError ? 'Could not load Outlook inbox.' : inbox?.error)

  return <>
    {!inbox && !error && <p className="muted" role="status">Loading Outlook inbox…</p>}
    {inbox?.state === 'unavailable' && <p className="muted">Outlook inbox is unavailable in this workspace.</p>}
    {error && <p className="error-text" role="status">{error}</p>}
    {inbox && ['disconnected', 'reconnect'].includes(inbox.state) && <>
      <p className="muted">Connect a Microsoft 365 inbox to see previews and change read status.</p>
      <OutlookConnection busy={busy} label={inbox.state === 'reconnect' ? 'Reconnect inbox' : 'Connect inbox'}
        connect={(registration) => actions.mutate({ action: 'connect', registration })} />
    </>}
    {signingIn && <p role="status">Complete Microsoft sign-in in your browser.{' '}
      <button type="button" className="action" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancel inbox sign-in</button>
    </p>}
    {account && <>
      <p className="muted outlook-account">{account.address}</p>
      <div className="button-group" aria-label="Inbox filter">
        <button type="button" className="action" aria-pressed={view === 'recent'} onClick={() => setView('recent')}>Recent</button>
        <button type="button" className="action" aria-pressed={view === 'unread'} onClick={() => setView('unread')}>Unread</button>
      </div>
      {inbox?.updatedAt && error && <p className="muted">Last synced {received.format(new Date(inbox.updatedAt))}.</p>}
      {messages.length === 0 && !error && <p className="muted">{view === 'unread' ? 'No unread messages.' : 'No recent messages.'}</p>}
      {messages.length > 0 && <ul className="mission-rows outlook-messages" aria-label={view === 'unread' ? 'Unread messages' : 'Recent messages'}>
        {messages.map((message) => <li key={account.id + ':' + message.id}>
          <details>
            <summary>
              <strong>{message.subject}</strong>
              {!message.isRead && <small className="outlook-unread">Unread</small>}
              <small className="muted outlook-sender">{message.sender} · <time dateTime={message.receivedAt}>
                {received.format(new Date(message.receivedAt))}
              </time></small>
            </summary>
            <p className="outlook-preview">{message.preview || 'No preview available.'}</p>
            <div className="button-group">
              {message.canOpen && <button type="button" className="action" disabled={busy}
                onClick={() => actions.mutate({ action: 'open', accountId: account.id, id: message.id })}>Open in Outlook</button>}
              <button type="button" className="action" disabled={busy || inbox?.state !== 'connected'}
                onClick={() => actions.mutate({ action: 'set-read', accountId: account.id, id: message.id, isRead: !message.isRead })}>
                {message.isRead ? 'Mark unread' : 'Mark read'}
              </button>
            </div>
          </details>
        </li>)}
      </ul>}
    </>}
    {!signingIn && (account || feed.isError || inbox?.error) && <div className="button-group">
      <button type="button" className="action" disabled={busy} onClick={() => actions.mutate({ action: 'refresh' })}>Refresh inbox</button>
      {(account || inbox?.state === 'reconnect') && <button type="button" className="action" disabled={busy}
        onClick={() => actions.mutate({ action: 'disconnect' })}>Disconnect inbox</button>}
    </div>}
  </>
}
