import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import type { AsanaAccount, AsanaConnection, AsanaRequest } from '../../../shared/asana'
import { asanaCall, asanaDataKey, connectionKey } from './queries'

const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

export function Connection({ connected, refresh }: { connected: AsanaConnection; refresh: () => void }) {
  const client = useQueryClient()
  const [confirm, setConfirm] = useState<'disconnect' | 'clear'>()
  const [linkError, setLinkError] = useState('')
  const mutation = useMutation({
    mutationFn: (request: AsanaRequest) => asanaCall(request, 'connection'),
    onSuccess: (value, request) => {
      client.setQueryData(connectionKey, value)
      if (request.action !== 'refresh') client.removeQueries({ queryKey: asanaDataKey })
      client.setQueryData<WorkbenchSnapshot>(['overview'], (current) => {
        if (!current) return current
        const account = value.account
        const tasks = request.action === 'clear' || !account ? [] : current.asana.tasks.filter(
          (task) => account.user.gid === connected.account?.user.gid && account.selected.includes(task.ref.scope)
        )
        return { ...current, asana: { ...current.asana, tasks } }
      })
      refresh()
      setConfirm(undefined)
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: connectionKey })
      refresh()
    }
  })
  const { account, canConnect, mode, syncing, cachedCount } = connected

  async function openSettings() {
    setLinkError('')
    try {
      await asanaCall({ action: 'openDeveloperSettings' }, 'done')
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : 'Could not open Asana.')
    }
  }

  if (mode === 'demo') return null
  return (
    <details className="asana-connection" open={!account || account.selected.length === 0}>
      <summary>Asana connection
        <span className="muted">{account ? account.user.name : 'Disconnected'}{syncing && ' · Syncing…'}</span>
      </summary>
      <div className="asana-connection-body">
        {!account ? (
          <>
            <p>Open Asana’s developer console and create a personal access token for Workbench. Paste it only into the macOS password prompt when you connect.</p>
            <div className="button-group">
              <button type="button" className="action" onClick={() => void openSettings()}>Open Asana token settings</button>
              <button type="button" className="action primary" disabled={!canConnect || mutation.isPending}
                onClick={() => mutation.mutate({ action: 'connect' })}>
                {mutation.isPending ? 'Connecting…' : 'Connect with token'}
              </button>
            </div>
            {!canConnect && <p className="muted">Token entry requires macOS and an available system keychain.</p>}
          </>
        ) : (
          <>
            <WorkspaceSelection key={account.user.gid + JSON.stringify(account.selected)}
              account={account} pending={mutation.isPending} save={(scopes) => mutation.mutate({ action: 'select', scopes })} />
            <p className="muted">{cachedCount} cached {cachedCount === 1 ? 'task' : 'tasks'} · {syncing ? 'Syncing…'
              : account.lastSync ? 'Last sync ' + fullDate.format(new Date(account.lastSync)) : 'No completed sync yet'}</p>
            <div className="button-group">
              <button type="button" className="action" disabled={syncing || mutation.isPending}
                onClick={() => mutation.mutate({ action: 'refresh' })}>Refresh now</button>
              <button type="button" className="action" disabled={!canConnect || mutation.isPending}
                onClick={() => mutation.mutate({ action: 'connect' })}>Replace token</button>
              <button type="button" className="action" disabled={!cachedCount || mutation.isPending}
                onClick={() => setConfirm('clear')}>Clear cached tasks</button>
              <button type="button" className="action quiet danger-text" disabled={mutation.isPending}
                onClick={() => setConfirm('disconnect')}>Disconnect Asana</button>
            </div>
          </>
        )}
        {confirm && <div className="asana-confirm button-group">
          <span>{confirm === 'disconnect' ? 'Remove the saved token and cached Asana tasks?' : 'Clear the local copy of assigned tasks?'}</span>
          <button type="button" className="action" disabled={mutation.isPending} onClick={() => setConfirm(undefined)}>Cancel</button>
          <button type="button" className="action danger" disabled={mutation.isPending}
            onClick={() => mutation.mutate({ action: confirm })}>Confirm</button>
        </div>}
        {account?.syncError && !mutation.isError && <p className="error-text" role="status">{account.syncError}</p>}
        {mutation.error && <p className="error-text" role="alert">{mutation.error.message}</p>}
        {linkError && <p className="error-text" role="alert">{linkError}</p>}
      </div>
    </details>
  )
}

function WorkspaceSelection({ account, pending, save }: {
  account: AsanaAccount
  pending: boolean
  save: (scopes: string[]) => void
}) {
  const [selected, setSelected] = useState(account.selected)
  const current = selected.filter((id) => account.workspaces.some(({ gid }) => gid === id))
  const changed = current.length !== account.selected.length || current.some((id) => !account.selected.includes(id))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (changed) save(current)
  }
  return (
    <form className="asana-workspaces" onSubmit={submit}>
      <fieldset className="role-options" disabled={pending}>
        <legend>Workspaces to sync</legend>
        {account.workspaces.length === 0 && <p className="muted">No workspaces are visible to this account.</p>}
        {account.workspaces.map(({ gid, name }) => (
          <label className="check-field" key={gid}><input type="checkbox" checked={current.includes(gid)} onChange={(event) => {
            setSelected(event.target.checked ? [...current, gid] : current.filter((id) => id !== gid))
          }} />{name}</label>
        ))}
      </fieldset>
      <button type="submit" className="action primary" disabled={pending || !changed}>Save workspaces</button>
    </form>
  )
}
