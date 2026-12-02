import { z } from 'zod'

const objectId = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u)
export const checkoutBase = z.strictObject({ ref: z.string().min(1).max(1024), commit: objectId })
export const checkoutSource = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('work-item'), itemId: z.uuid() }),
  z.strictObject({ kind: z.literal('picked'), token: z.uuid() })
])
export const worktreeChoice = z.strictObject({ source: checkoutSource, base: checkoutBase })
export const checkoutOptions = z.object({
  cwd: z.string(), currentRef: z.string().nullable(),
  branches: z.array(checkoutBase.extend({ label: z.string() })),
  token: z.uuid().optional()
})
export const chatWorktree = z.strictObject({
  repository: z.string(), path: z.string(), cwd: z.string(),
  branch: z.string(), base: checkoutBase, removed: z.boolean()
})
export type CheckoutBase = z.infer<typeof checkoutBase>
export type CheckoutOptions = z.infer<typeof checkoutOptions>
export type CheckoutSource = z.infer<typeof checkoutSource>
export type WorktreeChoice = z.infer<typeof worktreeChoice>
export type ChatWorktree = z.infer<typeof chatWorktree>
