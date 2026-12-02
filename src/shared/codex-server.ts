import { z } from 'zod'

export const codexServerChannel = 'workbench:codex-server'
export const codexServerAction = z.enum(['status', 'start', 'stop', 'sign-in', 'cancel-sign-in'])
export const codexServerRequest = z.tuple([codexServerAction])
export const codexServerStatus = z.strictObject({
  state: z.enum(['stopped', 'starting', 'running', 'stopping', 'missing-cli', 'failed', 'external', 'unavailable']),
  account: z.enum(['unknown', 'signed-out', 'signed-in', 'provider-configured']),
  signingIn: z.boolean(),
  message: z.string().nullable()
})
export type CodexServerAction = z.infer<typeof codexServerAction>
export type CodexServerStatus = z.infer<typeof codexServerStatus>
