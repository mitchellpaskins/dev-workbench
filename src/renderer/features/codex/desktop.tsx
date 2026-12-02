import { useState } from 'react'
import { z } from 'zod'
import type { ExternalRef } from '../../../shared/domain'
import { copyCodexTextLimit, type CodexHandoffResult } from '../../../shared/ipc'

export function canOpenConversation(ref: ExternalRef) {
  return ref.scope === 'local' && z.uuid().safeParse(ref.id).success
}

export function handoffMessage(result: CodexHandoffResult) {
  switch (result) {
    case 'opened': return 'Opened in Codex Desktop.'
    case 'invalid-path': return 'The repository path must be an existing absolute folder. Uncheck the path option to open without it.'
    case 'too-long': return 'This draft is too long for a Desktop link. Shorten it or copy the text manually.'
    case 'unavailable': return 'Could not open Codex Desktop.'
  }
}

export function OpenConversation({ reference, available }: { reference: ExternalRef; available: boolean }) {
  const [result, setResult] = useState<CodexHandoffResult>()
  const [busy, setBusy] = useState(false)
  if (!available || !canOpenConversation(reference)) return null

  async function open() {
    setBusy(true)
    setResult(undefined)
    try {
      setResult(await window.workbench.codexHandoff({ kind: 'existing', id: reference.id }))
    } catch {
      setResult('unavailable')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <button type="button" className="action" disabled={busy} onClick={() => void open()}>Open in Desktop</button>
      {result && result !== 'opened' && <small className="error-text" role="alert">{handoffMessage(result)}</small>}
    </div>
  )
}

export function CopyCodexText({ text, label, success, disabled = false }: {
  text: string
  label: string
  success: string
  disabled?: boolean
}) {
  const [feedback, setFeedback] = useState<{ text: string; copied: boolean }>()
  const [pending, setPending] = useState(false)
  const current = feedback?.text === text ? feedback : undefined

  async function copy() {
    setPending(true)
    setFeedback(undefined)
    try {
      setFeedback({ text, copied: await window.workbench.copyCodexText(text) })
    } catch {
      setFeedback({ text, copied: false })
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="copy-codex">
      <button type="button" className="action" disabled={disabled || pending || !text.trim() || text.length > copyCodexTextLimit}
        onClick={() => void copy()}>{label}</button>
      {current && <small className={current.copied ? 'muted' : 'error-text'} role={current.copied ? 'status' : 'alert'}>
        {current.copied ? success : 'Could not copy. Select the text to copy it manually.'}
      </small>}
    </div>
  )
}
