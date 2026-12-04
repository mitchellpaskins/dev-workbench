import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { WorkspaceBackupAction } from '../../../shared/workspace-backup'

const key = ['workspace-backup'] as const

export function WorkspaceBackup() {
  const client = useQueryClient()
  const state = useQuery({ queryKey: key, queryFn: () => window.workbench.workspaceBackup('status'), retry: false })
  const operation = useMutation({
    mutationFn: (action: WorkspaceBackupAction) => window.workbench.workspaceBackup(action),
    onSuccess: (reply) => client.setQueryData(key, reply)
  })
  const reply = state.data
  const disabled = operation.isPending || reply?.status === 'restarting'
  const notice = operation.error?.message || state.error?.message || reply?.message
  return <section className="settings-section" aria-labelledby="backup-heading">
    <h2 id="backup-heading">Workspace backup</h2>
    <p className="muted">Save your work items, projects, copied attachments, checklists, prompts and app settings in one backup file.</p>
    <div className="button-group">
      <button type="button" className="action" disabled={disabled} onClick={() => operation.mutate('export')}>Export workspace backup</button>
      <button type="button" className="action" disabled={disabled} onClick={() => operation.mutate('restore')}>Restore workspace backup</button>
      {reply?.canSwitch && <button type="button" className="action" disabled={disabled}
        onClick={() => operation.mutate('previous')}>Switch to previous workspace</button>}
    </div>
    {operation.isPending && <p className="muted" role="status">Working on the workspace backup…</p>}
    {notice && <p role="status" className={reply?.status === 'error' || operation.isError || state.isError ? 'error-text' : 'muted'}>{notice}</p>}
  </section>
}
