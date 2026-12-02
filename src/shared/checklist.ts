import { z } from 'zod'

export const checklistOwner = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('asana'), scope: z.string().min(1).max(512), id: z.string().min(1).max(512) }),
  z.strictObject({ kind: z.literal('work-item'), scope: z.literal('local'), id: z.uuid() }),
  z.strictObject({ kind: z.literal('project'), scope: z.literal('local'), id: z.uuid() })
])
export const checklistText = z.string().trim().min(1).max(300)
const itemId = z.uuid()
export const checklistRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), owner: checklistOwner }),
  z.strictObject({ action: z.literal('add'), owner: checklistOwner, text: checklistText }),
  z.strictObject({ action: z.literal('rename'), owner: checklistOwner, id: itemId, previous: checklistText, text: checklistText }),
  z.strictObject({ action: z.literal('set'), owner: checklistOwner, id: itemId, done: z.boolean() }),
  z.strictObject({ action: z.literal('remove'), owner: checklistOwner, id: itemId, previous: checklistText })
])
export const checklistItems = z.array(z.strictObject({ id: itemId, text: checklistText, done: z.boolean() }))
export const checklistReply = z.strictObject({
  status: z.enum(['ok', 'conflict']),
  items: checklistItems,
  command: z.string().nullable()
})
export const checklistChannel = 'workbench:checklist'
export const checklistArgs = z.tuple([checklistRequest])
export type ChecklistOwner = z.infer<typeof checklistOwner>
export type ChecklistRequest = z.infer<typeof checklistRequest>
export type ChecklistItem = z.infer<typeof checklistItems>[number]
