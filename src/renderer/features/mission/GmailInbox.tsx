import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { GoogleInboxRequest } from '../../../shared/google-inbox'

const queryKey = ['google-inbox'] as const
const received = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function GmailInbox() {
  const [view, setView] = useState<'recent' | 'unread'>('recent')
  const client = useQueryClient()
  const actions = useMutation({
    mutationFn: (request: GoogleInboxRequest) => window.workbench.googleInbox(request),
    onSuccess: async (snapshot) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, snapshot)
    }
  })
  const cancel = useMutation({ mutationFn: () => window.workbench.googleInbox({ action: 'cancel' }) })
  const feed = useQuery({
    queryKey, queryFn: () => window.workbench.googleInbox({ action: 'read' }), retry: false,
    enabled: !actions.isPending, refetchInterval: 60_000
  })
  const inbox = feed.data
  const account = inbox?.account
  const messages = inbox?.[view] ?? []
  const busy = actions.isPending
  const signingIn = busy && actions.variables?.action === 'connect'
  const error = actions.error?.message || cancel.error?.message || (feed.isError ? 'Could not load Gmail inbox.' : inbox?.error)

  return <>
    {!inbox && !error && <p className="muted" role="status">Loading Gmail inbox…</p>}
    {inbox?.state === 'unavailable' && <p className="muted">Gmail inbox is unavailable in this workspace.</p>}
    {error && <p className="error-text" role="status">{error}</p>}
    {inbox && ['disconnected', 'reconnect'].includes(inbox.state) && <>
      <p className="muted">Connect a Google account to see previews and change read status.</p>
      <button type="button" className="action" disabled={busy} onClick={() => actions.mutate({ action: 'connect' })}>
        {inbox.state === 'reconnect' ? 'Reconnect Gmail' : 'Connect Gmail'}
      </button>
    </>}
    {signingIn && <p role="status">Complete Google sign-in in your browser.{' '}
      <button type="button" className="action" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancel inbox sign-in</button>
    </p>}
    {account && <>
      <p className="muted service-account">{account.address}</p>
      <div className="button-group" aria-label="Inbox filter">
        <button type="button" className="action" aria-pressed={view === 'recent'} onClick={() => setView('recent')}>Recent</button>
        <button type="button" className="action" aria-pressed={view === 'unread'} onClick={() => setView('unread')}>Unread</button>
      </div>
      {inbox?.updatedAt && error && <p className="muted">Last synced {received.format(new Date(inbox.updatedAt))}.</p>}
      {messages.length === 0 && !error && <p className="muted">{view === 'unread' ? 'No unread messages.' : 'No recent messages.'}</p>}
      {messages.length > 0 && <ul className="mission-rows service-messages" aria-label={view === 'unread' ? 'Unread messages' : 'Recent messages'}>
        {messages.map((message) => <li key={account.id + ':' + message.id}>
          <details>
            <summary>
              <strong>{message.subject}</strong>
              {!message.isRead && <small className="service-unread">Unread</small>}
              <small className="muted service-sender">{message.sender} · <time dateTime={message.receivedAt}>
                {received.format(new Date(message.receivedAt))}
              </time></small>
            </summary>
            <p className="service-preview">{message.preview || 'No preview available.'}</p>
            <div className="button-group">
              {message.canOpen && <button type="button" className="action" disabled={busy}
                onClick={() => actions.mutate({ action: 'open', accountId: account.id, id: message.id })}>Open in Gmail</button>}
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
        onClick={() => actions.mutate({ action: 'disconnect' })}>Disconnect Gmail</button>}
    </div>}
  </>
}
