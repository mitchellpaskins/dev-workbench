import { z } from 'zod'
import { workspaceReference } from './transcript-links.ts'

export const reviewSource = z.enum(['working', 'staged', 'untracked', 'conflict'])
export const reviewFileKey = z.strictObject({ path: workspaceReference.shape.path, source: reviewSource })
export const reviewFile = reviewFileKey.extend({
  change: z.enum(['added', 'modified', 'deleted', 'type-changed', 'conflicted']),
  openWorkingLines: z.boolean()
})
const diffLine = z.object({
  id: z.int().nonnegative(), kind: z.enum(['added', 'removed', 'context', 'note']),
  text: z.string(), oldLine: z.int().positive().optional(), newLine: z.int().positive().optional()
})
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u)
export const reviewPatch = z.object({
  file: reviewFile, fingerprint,
  hunks: z.array(z.object({ header: z.string(), lines: z.array(diffLine) })),
  notice: z.string().nullable()
})
export const reviewFeedback = z.strictObject({
  file: reviewFileKey,
  fingerprint,
  lines: z.array(z.int().nonnegative()).min(1).max(30),
  comment: z.string().trim().min(1).max(4000),
  delivery: z.enum(['draft', 'send'])
})
export type ReviewSource = z.infer<typeof reviewSource>
export type ReviewFileKey = z.infer<typeof reviewFileKey>
export type ReviewFile = z.infer<typeof reviewFile>
export type DiffLine = z.infer<typeof diffLine>
export type ReviewPatch = z.infer<typeof reviewPatch>
export type ReviewFeedback = z.infer<typeof reviewFeedback>

export const reviewSourceLabels: Record<ReviewSource, string> = {
  working: 'Working tree', staged: 'Staged', untracked: 'Untracked', conflict: 'Conflict'
}
