import { z } from 'zod'
import { asanaTask } from './domain'

export const asanaGid = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/)
export const asanaRef = z.strictObject({ scope: asanaGid, id: asanaGid })
export function asanaTaskIdFromUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.origin !== 'https://app.asana.com' || url.username || url.password) return null
    const path = url.pathname.replace(/\/$/, '')
    const match = /^\/0\/[0-9]+\/([0-9]{1,128})(?:\/(?:f|focus))?$/.exec(path)
      ?? /^\/1\/[0-9]+(?:\/project\/[0-9]+)?\/task\/([0-9]{1,128})(?:\/focus)?$/.exec(path)
    return match?.[1] ?? null
  } catch {
    return null
  }
}

export const asanaNamed = z.strictObject({ gid: asanaGid, name: z.string() })
export const asanaAccount = z.strictObject({
  user: asanaNamed,
  workspaces: z.array(asanaNamed),
  selected: z.array(asanaGid),
  lastSync: z.iso.datetime().nullable(),
  syncError: z.string().nullable()
})
export type AsanaAccount = z.infer<typeof asanaAccount>
export const asanaConnection = z.strictObject({
  canConnect: z.boolean(),
  account: asanaAccount.nullable(),
  syncing: z.boolean(),
  mode: z.enum(['local', 'demo']),
  cachedCount: z.int().nonnegative()
})
export type AsanaConnection = z.infer<typeof asanaConnection>

export const asanaTaskDetail = asanaTask.extend({
  ref: asanaRef,
  memberships: z.array(z.strictObject({ project: asanaNamed, section: asanaNamed.nullable() })),
  assignee: asanaNamed.nullable(),
  dueAt: z.iso.datetime().nullable(),
  fields: z.array(z.strictObject({
    gid: asanaGid, name: z.string(), display: z.string().nullable(),
    values: z.array(asanaNamed), kind: z.string(), editable: z.boolean()
  }))
})
export type AsanaTaskDetail = z.infer<typeof asanaTaskDetail>
export type AsanaRef = z.infer<typeof asanaRef>
export const asanaComment = z.strictObject({
  gid: asanaGid, author: z.string(), text: z.string(), createdAt: z.iso.datetime()
})
export const asanaWorkflow = z.strictObject({
  project: asanaNamed, sections: z.array(asanaNamed), unavailable: z.array(z.string()),
  fields: z.array(z.strictObject({
    gid: asanaGid, name: z.string(), kind: z.enum(['enum', 'multi_enum']), options: z.array(asanaNamed)
  }))
})
export type AsanaWorkflow = z.infer<typeof asanaWorkflow>
export const asanaUpdate = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('completed'), value: z.boolean() }),
  z.strictObject({ kind: z.literal('due'), value: z.iso.date().nullable() }),
  z.strictObject({ kind: z.literal('assignee'), value: asanaGid.nullable() }),
  z.strictObject({ kind: z.literal('section'), project: asanaGid, value: asanaGid }),
  z.strictObject({ kind: z.literal('field'), project: asanaGid, field: asanaGid, values: z.array(asanaGid).max(500) })
])
export type AsanaUpdate = z.infer<typeof asanaUpdate>

const commentText = z.string().trim().min(1).max(10000)
export const asanaRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('connection') }),
  z.strictObject({ action: z.literal('connect') }),
  z.strictObject({ action: z.literal('openDeveloperSettings') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('clear') }),
  z.strictObject({ action: z.literal('refresh') }),
  z.strictObject({ action: z.literal('select'), scopes: z.array(asanaGid) }),
  z.strictObject({ action: z.literal('resolveTaskLink'), url: z.string().trim().min(1).max(4096) }),
  z.strictObject({ action: z.literal('task'), ref: asanaRef }),
  z.strictObject({ action: z.literal('openTask'), ref: asanaRef }),
  z.strictObject({ action: z.literal('subtasks'), ref: asanaRef }),
  z.strictObject({ action: z.literal('comments'), ref: asanaRef }),
  z.strictObject({ action: z.literal('comment'), ref: asanaRef, text: commentText }),
  z.strictObject({ action: z.literal('workflow'), ref: asanaRef, project: asanaGid }),
  z.strictObject({ action: z.literal('assignees'), ref: asanaRef }),
  z.strictObject({ action: z.literal('update'), ref: asanaRef, update: asanaUpdate })
])
export type AsanaRequest = z.infer<typeof asanaRequest>

export const asanaReply = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connection'), value: asanaConnection }),
  z.strictObject({ kind: z.literal('taskRef'), value: asanaRef }),
  z.strictObject({ kind: z.literal('task'), value: asanaTaskDetail }),
  z.strictObject({ kind: z.literal('subtasks'), value: z.array(asanaNamed) }),
  z.strictObject({ kind: z.literal('comments'), value: z.array(asanaComment) }),
  z.strictObject({ kind: z.literal('workflow'), value: asanaWorkflow }),
  z.strictObject({ kind: z.literal('assignees'), value: z.array(asanaNamed) }),
  z.strictObject({ kind: z.literal('done'), value: z.null() }),
  z.strictObject({ kind: z.literal('error'), value: z.string() })
])
export type AsanaReply = z.infer<typeof asanaReply>
