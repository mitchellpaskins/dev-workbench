import { z } from 'zod'

const action = z.enum(['status', 'export', 'restore', 'previous'])
export const workspaceBackupArgs = z.tuple([action])
export const workspaceBackupChannel = 'workbench:workspace-backup'
export const workspaceBackupReply = z.strictObject({
  status: z.enum(['ready', 'saved', 'cancelled', 'restarting', 'unavailable', 'error']),
  canSwitch: z.boolean(),
  message: z.string().max(500).nullable()
})
export type WorkspaceBackupAction = z.infer<typeof action>
export type WorkspaceBackupReply = z.infer<typeof workspaceBackupReply>
