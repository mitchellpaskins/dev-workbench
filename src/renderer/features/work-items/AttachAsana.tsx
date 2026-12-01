import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { asanaTaskIdFromUrl } from '../../../shared/asana'
import type { WorkItem } from '../../../shared/domain'
import { asanaCall } from '../asana/queries'

export function AttachAsana({ item, onUpdated }: { item: WorkItem; onUpdated: (item: WorkItem) => void }) {
  const [url, setUrl] = useState('')
  const link = useMutation({
    mutationFn: async () => {
      const asana = await asanaCall({ action: 'resolveTaskLink', url }, 'taskRef')
      const { id, updatedAt, title, notes, conversations, todoist, repository, pullRequests, tags, display } = item
      const result = await window.workbench.saveWorkItem({
        previous: { id, updatedAt }, draft: { asana, title, notes, conversations, todoist, repository, pullRequests, tags, display }
      })
      if (result.status === 'conflict') throw new Error('This work item changed. Reopen it and try again.')
      return result.item
    },
    onSuccess: onUpdated
  })
  const valid = Boolean(asanaTaskIdFromUrl(url))
  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid && !link.isPending) link.mutate()
  }
  return <form className="asana-attach" onSubmit={submit}>
    <label>Asana task link<input type="url" maxLength={4096} placeholder="https://app.asana.com/…" value={url}
      onChange={(event) => { setUrl(event.target.value); link.reset() }} disabled={link.isPending} /></label>
    <button type="submit" className="action" disabled={!valid || link.isPending}>{link.isPending ? 'Linking…' : 'Link Asana task'}</button>
    {url && !valid && <p className="muted">Paste a link directly to an Asana task or subtask.</p>}
    {link.error && <p className="error-text" role="alert">{link.error.message}</p>}
  </form>
}
