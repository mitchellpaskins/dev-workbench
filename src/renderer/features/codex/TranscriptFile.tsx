import { useLayoutEffect, useRef } from 'react'
import type { WorkspacePreview } from '../../../shared/codex-live'
import type { WorkspaceReference } from '../../../shared/transcript-links'

export type PreviewState = {
  reference: WorkspaceReference
  file?: WorkspacePreview
  error?: string
}

export function TranscriptFile({ preview, close }: { preview: PreviewState; close: () => void }) {
  const target = useRef<HTMLSpanElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { back.current?.focus() }, [])
  useLayoutEffect(() => {
    target.current?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [preview.file])

  const file = preview.file
  return <section className="transcript-file" aria-label="Workspace file preview">
    <header>
      <button type="button" className="action" ref={back} onClick={close}>Back to chat</button>
      <strong className="wrap-text">{file?.path || preview.reference.path}</strong>
      {file && <small className="muted">Line {file.line} of {file.totalLines}</small>}
    </header>
    {preview.error && <p className="error-text" role="alert">{preview.error}</p>}
    {!file && !preview.error && <p className="muted" aria-live="polite">Loading preview…</p>}
    {file && <pre aria-label={file.path + ', line ' + file.line}><code>
      {file.lines.map((text, index) => {
        const line = index + file.startLine
        return <span key={line} className="transcript-file-line" data-highlighted={line === file.line || undefined}
          ref={line === file.line ? target : undefined}>
          <span className="transcript-line-number" aria-hidden>{line}</span>
          <span>{text || ' '}</span>
        </span>
      })}
    </code></pre>}
  </section>
}
