import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import type { CodexLiveReply } from '../../../shared/codex-live'
import { reviewSourceLabels, type DiffLine, type ReviewFile, type ReviewPatch } from '../../../shared/codex-review'
import type { WorkspaceReference } from '../../../shared/transcript-links'

const changeLabels: Record<ReviewFile['change'], string> = {
  added: 'Added', modified: 'Modified', deleted: 'Deleted', 'type-changed': 'Type changed', conflicted: 'Conflicted'
}
const errors: Partial<Record<CodexLiveReply['status'], string>> = {
  'review-not-git': 'This chat’s workspace is outside a Git working tree.',
  'review-stale': 'The workspace diff changed. Refresh and select the lines again.',
  'review-too-large': 'This Git result is too large to display.',
  'review-invalid-lines': 'The selected diff excerpt is too large or the lines are no longer available. Select fewer changed lines.',
  busy: 'The chat is running. Add the feedback to your draft to steer or queue it.',
  unconfirmed: 'Delivery could not be confirmed. Check the transcript before sending again.',
  rejected: 'Codex rejected the feedback. You can add it to your draft instead.'
}
const fileKey = ({ source, path }: ReviewFile) => JSON.stringify([source, path])
const errorMessage = (reply: CodexLiveReply) => errors[reply.status] ?? 'Could not read changes from this workspace.'

export function ChangesPanel({ id, canSend, openFile, addToDraft, sent, close }: {
  id: string
  canSend: boolean
  openFile: (reference: WorkspaceReference) => void
  addToDraft: (text: string) => boolean
  sent: () => void
  close: () => void
}) {
  const [selected, setSelected] = useState('')
  const files = useQuery({
    queryKey: ['codex-review-files', id], gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await window.workbench.codexLive({ action: 'review-files', id })
      if (response.status !== 'review-files') throw new Error(errorMessage(response))
      return response
    }
  })
  const available = files.data?.files ?? []
  const current = available.find((file) => selected === fileKey(file)) ?? available[0]
  const patch = useQuery({
    queryKey: ['codex-review-patch', id, current?.path, current?.source], enabled: Boolean(current),
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!current) throw new Error('Select a changed file.')
      const { path, source } = current
      const response = await window.workbench.codexLive({ action: 'review-patch', id, file: { path, source } })
      if (response.status !== 'review-patch') throw new Error(errorMessage(response))
      return response.patch
    }
  })
  const [refreshing, setRefreshing] = useState(false)

  async function refresh() {
    setRefreshing(true)
    try {
      const next = await files.refetch()
      if (current && next.data?.files.some((candidate) => fileKey(candidate) === fileKey(current))) await patch.refetch()
    } finally {
      setRefreshing(false)
    }
  }

  return <section className="changes-panel" aria-label="Workspace changes">
    <header className="changes-heading">
      <h3>Workspace changes</h3>
      <div className="button-group">
        <button type="button" className="action" disabled={refreshing || files.isFetching || patch.isFetching}
          onClick={() => void refresh()}>Refresh changes</button>
        <button type="button" className="action" onClick={close}>Close changes</button>
      </div>
    </header>
    {files.isPending && <p className="muted" aria-live="polite">Loading workspace changes…</p>}
    {files.error && <p className="error-text" role="alert">{files.error.message}</p>}
    {files.data && available.length === 0 && <p className="muted">No uncommitted changes in this workspace.</p>}
    {current && <label className="changes-file-picker">Changed file
      <select value={fileKey(current)} disabled={refreshing} onChange={(event) => setSelected(event.target.value)}>
        {available.map((file) => <option value={fileKey(file)} key={fileKey(file)}>
          {file.path} · {reviewSourceLabels[file.source]} · {changeLabels[file.change]}
        </option>)}
      </select>
    </label>}
    {files.data && files.data.total > available.length && <p className="muted">Showing {available.length} of {files.data.total} changed entries.</p>}
    {current && patch.isPending && <p className="muted" aria-live="polite">Loading diff…</p>}
    {patch.error && <p className="error-text" role="alert">{patch.error.message}</p>}
    {patch.data && !patch.isError && !files.isError && <PatchReview key={fileKey(patch.data.file)} id={id} patch={patch.data}
      canSend={canSend} disabled={refreshing || patch.isFetching} openFile={openFile} addToDraft={addToDraft} sent={sent} />}
  </section>
}

function PatchReview({ id, patch, canSend, disabled, openFile, addToDraft, sent }: {
  id: string
  patch: ReviewPatch
  canSend: boolean
  disabled: boolean
  openFile: (reference: WorkspaceReference) => void
  addToDraft: (text: string) => boolean
  sent: () => void
}) {
  const [selection, setSelection] = useState<{ fingerprint: string; lines: number[] }>({ fingerprint: '', lines: [] })
  const [comment, setComment] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const lines = selection.fingerprint === patch.fingerprint ? selection.lines : []
  const canSubmit = !disabled && !pending && !unconfirmed && Boolean(lines.length && comment.trim())

  function toggle(row: DiffLine) {
    setSelection({ fingerprint: patch.fingerprint, lines: lines.includes(row.id)
      ? lines.filter((line) => line !== row.id) : [...lines, row.id] })
    setError('')
    setNotice('')
  }

  async function submit(delivery: 'draft' | 'send') {
    if (!canSubmit || (delivery === 'send' && !canSend)) return
    setPending(true)
    setError('')
    setNotice('')
    try {
      const { path, source } = patch.file
      const result = await window.workbench.codexLive({
        action: 'review-feedback', id,
        feedback: { file: { path, source }, fingerprint: patch.fingerprint, lines, comment, delivery }
      })
      if (result.status === 'review-draft' && !addToDraft(result.text)) {
        setError('The feedback would make the chat draft too long. Shorten the draft or select fewer lines.')
      } else if (result.status === 'review-draft' || result.status === 'sent') {
        setComment('')
        setSelection({ fingerprint: '', lines: [] })
        setNotice(result.status === 'sent' ? 'Feedback sent to this chat.' : 'Feedback added to the chat draft.')
        if (result.status === 'sent') sent()
      } else {
        setError(errorMessage(result))
        if (result.status === 'unconfirmed') setUnconfirmed(true)
      }
    } catch {
      setError('Could not confirm the review action. Check the chat before trying again.')
      setUnconfirmed(delivery === 'send')
    } finally {
      setPending(false)
    }
  }

  function submitForm(event: FormEvent) {
    event.preventDefault()
    void submit('draft')
  }

  return <>
    <div className="changes-diff" aria-label="Inline diff">
      {patch.notice && <p className="muted">{patch.notice}</p>}
      {patch.hunks.length > 0 && <table aria-label={'Diff for ' + patch.file.path}>
        <thead><tr><th scope="col">Pick</th><th scope="col">Old</th><th scope="col">New</th><th scope="col">Change</th></tr></thead>
        <tbody>{patch.hunks.map((hunk, index) => <DiffHunk key={index} hunk={hunk} file={patch.file}
          lines={lines} disabled={disabled || pending} toggle={toggle} openFile={openFile} />)}</tbody>
      </table>}
    </div>
    {(lines.length > 0 || comment || error || notice) && <form className="changes-feedback" onSubmit={submitForm}>
      <label>Review comment<textarea rows={2} value={comment} maxLength={4000} disabled={pending}
        onChange={(event) => { setComment(event.target.value); setNotice('') }} /></label>
      <div className="button-group">
        <span className="muted">{lines.length} selected</span>
        <button type="submit" className="action" disabled={!canSubmit}>Add feedback to draft</button>
        <button type="button" className="primary action" disabled={!canSubmit || !canSend}
          onClick={() => void submit('send')}>Send feedback</button>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {notice && <p className="muted" aria-live="polite">{notice}</p>}
      {unconfirmed && <button type="button" className="action" onClick={() => setUnconfirmed(false)}>I’ve checked the transcript</button>}
    </form>}
  </>
}

function DiffHunk({ hunk, file, lines, disabled, toggle, openFile }: {
  hunk: ReviewPatch['hunks'][number]
  file: ReviewFile
  lines: number[]
  disabled: boolean
  toggle: (line: DiffLine) => void
  openFile: (reference: WorkspaceReference) => void
}) {
  return <>
    <tr className="changes-hunk"><td colSpan={4}><code>{hunk.header}</code></td></tr>
    {hunk.lines.map((row) => {
      const selectable = row.kind === 'added' || row.kind === 'removed'
      const checked = lines.includes(row.id)
      const line = row.newLine
      const mark = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
      return <tr key={row.id} data-diff-kind={row.kind} data-selected={checked || undefined}>
        <td>{selectable && <input type="checkbox" checked={checked} disabled={disabled || (!checked && lines.length >= 30)}
          aria-label={'Select ' + (row.kind === 'added' ? 'new line ' + row.newLine : 'old line ' + row.oldLine)}
          onChange={() => toggle(row)} />}</td>
        <td>{row.oldLine}</td>
        <td>{line && file.openWorkingLines ? <button type="button" className="transcript-link"
          aria-label={'Open working file at line ' + line} onClick={() => openFile({ path: file.path, line })}>{line}</button> : line}</td>
        <td><code>{mark}{row.text}</code></td>
      </tr>
    })}
  </>
}
