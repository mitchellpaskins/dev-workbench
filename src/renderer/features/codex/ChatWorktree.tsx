import { useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CodexLiveReply } from '../../../shared/codex-live'
import type { ChatWorktree, CheckoutOptions, CheckoutSource, WorktreeChoice } from '../../../shared/codex-worktree'
import type { WorkItem } from '../../../shared/domain'

export const worktreeMessages: Partial<Record<CodexLiveReply['status'], string>> = {
  'worktree-unavailable': 'Could not use that Git checkout.',
  'worktree-stale': 'The selected branch moved or disappeared. Refresh the branches and choose again.',
  'worktree-subdirectory-missing': 'The work item’s folder does not exist on the selected branch.',
  'worktree-dirty': 'This worktree contains changes or untracked or ignored files. Keep it until you have saved or moved that work.',
  'worktree-detached': 'This worktree has a detached HEAD. Switch to a branch or preserve your commits in Git before removing it.',
  'worktree-missing': 'The chat’s worktree is unavailable. Restore its checkout before sending.'
}

export function CheckoutPicker({ work, busy, error, create, close }: {
  work?: WorkItem
  busy: boolean
  error: string
  create: (choice?: WorktreeChoice) => void
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [picked, setPicked] = useState<CheckoutOptions>()
  const [picking, setPicking] = useState(false)
  const [pickError, setPickError] = useState('')
  const [selected, setSelected] = useState('')
  const itemSource: CheckoutSource | undefined = work?.repository ? { kind: 'work-item', itemId: work.id } : undefined
  const branches = useQuery({
    queryKey: ['codex-checkout-options', work?.id, work?.repository?.path], enabled: Boolean(itemSource), retry: false,
    queryFn: async () => {
      if (!itemSource) return null
      const reply = await window.workbench.codexLive({ action: 'checkout-options', source: itemSource })
      if (reply.status !== 'checkout-options') throw new Error(worktreeMessages[reply.status] ?? 'Could not read local branches.')
      return reply.options
    }
  })
  const options = picked ?? branches.data
  const base = options?.branches.find(({ ref }) => ref === selected) ??
    options?.branches.find(({ ref }) => ref === options.currentRef) ?? options?.branches[0]
  const source = picked?.token ? { kind: 'picked', token: picked.token } as const : itemSource
  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])

  async function chooseFolder() {
    setPicking(true)
    setPickError('')
    try {
      const reply = await window.workbench.codexLive({ action: 'pick-checkout' })
      if (reply.status === 'checkout-options') {
        setPicked(reply.options)
        setSelected('')
      } else if (reply.status !== 'cancelled') {
        setPickError(worktreeMessages[reply.status] ?? 'Could not open the selected checkout.')
      }
    } catch {
      setPickError('Could not choose a Git checkout.')
    } finally {
      setPicking(false)
    }
  }

  async function refreshBranches() {
    if (source?.kind !== 'picked') {
      await branches.refetch()
      return
    }
    setPicking(true)
    setPickError('')
    try {
      const reply = await window.workbench.codexLive({ action: 'checkout-options', source })
      if (reply.status === 'checkout-options') setPicked({ ...reply.options, token: source.token })
      else setPickError(worktreeMessages[reply.status] ?? 'Could not refresh branches.')
    } catch {
      setPickError('Could not refresh branches.')
    } finally {
      setPicking(false)
    }
  }

  return <dialog ref={dialog} className="item-dialog" aria-label="Choose chat checkout"
    onCancel={(event) => { event.preventDefault(); if (!busy && !picking) close() }}>
    <header className="dialog-heading">
      <h2>Choose chat checkout</h2>
      <button type="button" className="action" disabled={busy || picking} onClick={close}>Cancel</button>
    </header>
    <div className="checkout-picker">
      {(options?.cwd || work?.repository?.path) && <p className="muted wrap-text">{options?.cwd || work?.repository?.path}</p>}
      {!itemSource && <button type="button" className="action" disabled={busy || picking} onClick={() => void chooseFolder()}>
        {picking ? 'Opening…' : picked ? 'Choose another Git folder…' : 'Choose Git folder…'}
      </button>}
      {itemSource && branches.isPending && <p className="muted" aria-live="polite">Loading branches…</p>}
      {branches.error && <p className="error-text" role="alert">{branches.error.message}</p>}
      {pickError && <p className="error-text" role="alert">{pickError}</p>}
      {options?.branches.length ? <label>Base branch
        <select value={base?.ref ?? ''} disabled={busy || picking || branches.isFetching}
          onChange={(event) => setSelected(event.target.value)}>
          {options.branches.map(({ ref, label }) => <option key={ref} value={ref}>
            {label}{ref.startsWith('refs/remotes/') ? ' · remote-tracking' : ''}
          </option>)}
        </select>
      </label> : options && <p className="muted">This checkout has no branch with a commit yet.</p>}
      {base && <p className="muted">A new branch starts from commit <code>{base.commit.slice(0, 8)}</code>. The current checkout keeps its uncommitted changes.</p>}
      {error && <p className="error-text wrap-text" role="alert">{error}</p>}
    </div>
    <footer className="dialog-footer button-group">
      {source && <button type="button" className="action" disabled={busy || picking || branches.isFetching}
        onClick={() => void refreshBranches()}>Refresh branches</button>}
      {itemSource && <button type="button" className="action" disabled={busy || picking} onClick={() => create()}>Use current checkout</button>}
      <button type="button" className="action primary" disabled={!source || !base || busy || picking || branches.isFetching}
        onClick={() => { if (source && base) create({ source, base: { ref: base.ref, commit: base.commit } }) }}>
        {busy ? 'Creating…' : 'Create worktree chat'}
      </button>
    </footer>
  </dialog>
}

export function useChatWorktree(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['codex-worktree-info', id], enabled, retry: false,
    queryFn: async () => {
      const reply = await window.workbench.codexLive({ action: 'worktree-info', id })
      return reply.status === 'worktree-info' ? reply.worktree : null
    }
  })
}

export function WorktreeDetails({ id, worktree, canRemove, onRemoved }: {
  id: string
  worktree: ChatWorktree
  canRemove: boolean
  onRemoved: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function remove() {
    setPending(true)
    setError('')
    try {
      const reply = await window.workbench.codexLive({ action: 'remove-worktree', id })
      if (reply.status === 'ok') {
        setConfirm(false)
        onRemoved()
      } else {
        setError(reply.status === 'busy' ? 'Wait for the turn and queued follow-ups to finish.'
          : worktreeMessages[reply.status] ?? 'Could not remove this worktree.')
      }
    } catch {
      setError('Could not remove this worktree.')
    } finally {
      setPending(false)
    }
  }

  return <details className="chat-worktree">
    <summary>{worktree.removed ? 'Worktree removed' : 'Isolated worktree'}</summary>
    <p className="wrap-text"><code>{worktree.branch}</code> from {worktree.base.ref.replace(/^refs\/(?:heads|remotes)\//u, '')}
      {' · '}<code>{worktree.base.commit.slice(0, 8)}</code></p>
    <p className="muted wrap-text">{worktree.path}</p>
    {worktree.removed ? <p className="muted">The branch is still in Git. Send new messages from a chat with an available checkout.</p>
      : confirm ? <>
        <p>Remove this clean checkout? Git keeps the branch and its commits.</p>
        <div className="button-group">
          <button type="button" className="action" disabled={pending} onClick={() => setConfirm(false)}>Keep worktree</button>
          <button type="button" className="action" disabled={!canRemove || pending} onClick={() => void remove()}>Confirm removal</button>
        </div>
      </> : <button type="button" className="action" disabled={!canRemove} onClick={() => { setConfirm(true); setError('') }}>
        Remove clean worktree
      </button>}
    {error && <p className="error-text" role="alert">{error}</p>}
  </details>
}
