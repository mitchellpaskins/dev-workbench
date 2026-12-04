import { rm } from 'node:fs/promises'
import type { WorkspaceBackupAction, WorkspaceBackupReply } from '../../../shared/workspace-backup'
import { BackupError, exportWorkspace, restoreWorkspace } from './archive'
import type { workspaceLocation } from './location'

export const unavailableWorkspaceBackup = async (): Promise<WorkspaceBackupReply> =>
  ({ status: 'unavailable', canSwitch: false, message: 'Workspace backups are available in Workbench.' })

export function workspaceBackupActions({ location, snapshot, saveFile, pickFile, confirm, restart }: {
  location: Awaited<ReturnType<typeof workspaceLocation>>
  snapshot: (path: string) => Promise<unknown>
  saveFile: () => Promise<string | null>
  pickFile: () => Promise<string | null>
  confirm: (details: { kind: 'restore'; summary: Awaited<ReturnType<typeof restoreWorkspace>> } | { kind: 'previous' }) => Promise<boolean>
  restart: () => void
}) {
  let busy = false
  let restarting = false
  const reply = (status: WorkspaceBackupReply['status'], message: string | null = null): WorkspaceBackupReply =>
    ({ status, message, canSwitch: location.canSwitch() })

  return async (action: WorkspaceBackupAction): Promise<WorkspaceBackupReply> => {
    if (restarting) return reply('restarting')
    if (action === 'status') return reply('ready')
    if (busy) return reply('error', 'A workspace backup or restore is already in progress.')
    busy = true
    let staged: string | undefined
    try {
      if (action === 'export') {
        const destination = await saveFile()
        if (!destination) return reply('cancelled')
        await exportWorkspace(location.root, destination, snapshot)
        return reply('saved', 'Workspace backup saved.')
      }
      if (action === 'restore') {
        const source = await pickFile()
        if (!source) return reply('cancelled')
        const generation = await location.create()
        staged = generation.root
        const summary = await restoreWorkspace(source, staged)
        if (!await confirm({ kind: 'restore', summary })) return reply('cancelled')
        await generation.activate()
        staged = undefined
      } else {
        if (!location.canSwitch() || !await confirm({ kind: 'previous' })) return reply('cancelled')
        if (!await location.switchPrevious()) return reply('cancelled')
      }
      restarting = true
      restart()
      return reply('restarting', 'Workbench will reopen with the selected workspace.')
    } catch (error) {
      return reply('error', error instanceof BackupError ? error.message : action === 'export'
        ? 'Could not save the workspace backup. Check that project attachments are available and the destination is writable.'
        : 'Could not restore this workspace. Check the backup and try again.')
    } finally {
      if (staged) await rm(staged, { force: true, recursive: true }).catch(() => {})
      busy = false
    }
  }
}
