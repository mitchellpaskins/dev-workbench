import { z } from 'zod'

export const codexTurnResult = z.strictObject({
  turnId: z.uuid(),
  outcome: z.enum(['finished', 'failed', 'interrupted']),
  recordedAt: z.iso.datetime(),
  ordinal: z.int().nonnegative().optional()
})
export type CodexTurnResult = z.infer<typeof codexTurnResult>

export const codexWatch = z.strictObject({
  id: z.uuid(),
  watchedAt: z.iso.datetime(),
  result: codexTurnResult.nullable(),
  unread: z.boolean()
})
export type CodexWatch = z.infer<typeof codexWatch>

const linkedActivity = codexWatch.pick({ id: true, result: true, unread: true }).extend({ pending: z.boolean() })
export type LinkedCodexActivity = z.infer<typeof linkedActivity>
export type SavedCodexActivity = { result: CodexTurnResult | null; pendingActivityAt: string | null }

export const codexTrackingRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('watches') }),
  z.strictObject({ action: z.literal('linkedActivity') }),
  z.strictObject({ action: z.literal('watch'), id: z.uuid(), enabled: z.boolean() }),
  z.strictObject({ action: z.literal('seen'), id: z.uuid(), turnId: z.uuid() }),
  z.strictObject({ action: z.literal('result'), id: z.uuid() })
])
export type CodexTrackingRequest = z.infer<typeof codexTrackingRequest>

export const codexTrackingReply = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('watches'), value: z.array(codexWatch) }),
  z.strictObject({ kind: z.literal('linkedActivity'), value: z.array(linkedActivity) }),
  z.strictObject({ kind: z.literal('result'), value: codexTurnResult.nullable() }),
  z.strictObject({ kind: z.literal('error'), value: z.string() })
])
export type CodexTrackingReply = z.infer<typeof codexTrackingReply>

export function compareResults(left: CodexTurnResult, right: CodexTurnResult) {
  return Date.parse(left.recordedAt) - Date.parse(right.recordedAt) ||
    (left.ordinal ?? -1) - (right.ordinal ?? -1)
}

export const codexOutcomeLabels = { finished: 'Finished', failed: 'Failed', interrupted: 'Interrupted' } as const

export function localCodexThreadId(value: string): string | null {
  const candidate = value.trim()
  const link = /^codex:\/\/threads\/([^/?#]+)$/i.exec(candidate)
  const id = z.uuid().safeParse(link?.[1] ?? candidate)
  return id.success ? id.data.toLowerCase() : null
}
