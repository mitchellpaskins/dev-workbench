import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { CodexServerAction, CodexServerStatus } from '../../../shared/codex-server'

const serverKey = ['codex-server']
const statusLabels: Record<CodexServerStatus['state'], string> = {
  stopped: 'Stopped', starting: 'Starting…', running: 'Running', stopping: 'Stopping…',
  'missing-cli': 'Codex installation not found', failed: 'Could not run the server',
  external: 'Using a configured shared server', unavailable: 'Unavailable'
}

export function useCodexServer(enabled: boolean, onChanged: () => void) {
  const client = useQueryClient()
  const server = useQuery({
    queryKey: serverKey, queryFn: () => window.workbench.codexServer('status'), enabled,
    refetchInterval: ({ state }) => ['starting', 'running', 'stopping'].includes(state.data?.state ?? '') ? 2000 : false
  })
  const command = useMutation({
    mutationFn: (action: CodexServerAction) => window.workbench.codexServer(action),
    onSuccess: (value) => { client.setQueryData(serverKey, value) }
  })
  const state = server.data?.state
  const account = server.data?.account
  useEffect(() => {
    if (state && state !== 'external') onChanged()
  }, [state, account, onChanged])
  return { status: server.data, error: server.isError || command.isError, pending: command.isPending, command: command.mutate }
}

export function CodexServerSettings({ status, error, pending, command }: ReturnType<typeof useCodexServer>) {
  const state = status?.state
  const account = status?.account
  const signingIn = status?.signingIn
  return <section className="settings-section" aria-labelledby="codex-server-heading">
    <h2 id="codex-server-heading">Codex App Server</h2>
    <p role="status">{state ? statusLabels[state] : error ? 'Status unavailable' : 'Checking server status…'}
      {state === 'running' && account === 'signed-in' ? ' · Signed in' : ''}
      {state === 'running' && account === 'provider-configured' ? ' · Provider configured' : ''}
      {state === 'running' && account === 'signed-out' ? ' · Sign-in required' : ''}
    </p>
    {error && <p className="error-text" role="alert">Could not update the Codex App Server. Try again.</p>}
    {status?.message && <p className="muted">{status.message}</p>}
    {state && ['stopped', 'missing-cli', 'failed'].includes(state) &&
      <p className="muted">Start a private server for Workbench chats. Workbench will start it again when you reopen the app.</p>}
    {signingIn && <p className="muted">Finish signing in in your browser to enable live chat.</p>}
    <div className="button-group">
      {state && ['stopped', 'missing-cli', 'failed'].includes(state) &&
        <button type="button" className="action primary" disabled={pending} onClick={() => command('start')}>Start Codex server</button>}
      {state === 'failed' && <button type="button" className="action" disabled={pending}
        onClick={() => command('stop')}>Disable automatic start</button>}
      {state === 'running' && (account === 'signed-out' || account === 'unknown') &&
        <button type="button" className="action primary" disabled={pending || signingIn}
          onClick={() => command('sign-in')}>Sign in with ChatGPT</button>}
      {signingIn && <button type="button" className="action" disabled={pending}
        onClick={() => command('cancel-sign-in')}>Cancel sign-in</button>}
      {state === 'running' && <button type="button" className="action" disabled={pending}
        onClick={() => command('stop')}>Stop Codex server</button>}
    </div>
  </section>
}
