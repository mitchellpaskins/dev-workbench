import { z } from 'zod'
import { webLink } from './transcript-links'

export const projectModule = z.enum(['notes', 'checklist', 'work-items', 'chats', 'files', 'links', 'repositories', 'journal'])
const layoutEntry = z.strictObject({ id: projectModule, visible: z.boolean() })
const layout = z.array(layoutEntry).length(projectModule.options.length)
  .refine((entries) => new Set(entries.map(({ id }) => id)).size === projectModule.options.length)
export const defaultProjectLayout = projectModule.options.map((id) => ({ id, visible: true }))
export const projectDraft = z.strictObject({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(8000),
  tags: z.array(z.string().trim().min(1).max(60)).max(30),
  pinned: z.boolean(),
  layout
})
const id = z.uuid()
const version = z.strictObject({ id, updatedAt: z.iso.datetime() })
const project = projectDraft.extend({
  ...version.shape,
  createdAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
  workItemIds: z.array(id),
  chatIds: z.array(id)
})
const noteDraft = z.strictObject({
  title: z.string().trim().min(1).max(160),
  body: z.string().max(100000),
  kind: z.enum(['note', 'journal'])
})
const note = noteDraft.extend(version.shape)
const url = z.string().trim().max(4096).refine((value) => Boolean(webLink(value)))
const resourceTitle = z.string().trim().min(1).max(240)
export const projectResource = z.discriminatedUnion('kind', [
  z.strictObject({ id, kind: z.literal('web'), label: resourceTitle, url }),
  z.strictObject({ id, kind: z.literal('attachment'), label: resourceTitle }),
  z.strictObject({ id, kind: z.enum(['file', 'folder', 'repository']), label: resourceTitle, path: z.string().min(1).max(4096) })
])
const contents = z.strictObject({ notes: z.array(note), resources: z.array(projectResource) })
const source = { projectId: id }
export const projectRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('details'), ...source }),
  z.strictObject({ action: z.literal('save'), previous: version.optional(), draft: projectDraft }),
  z.strictObject({ action: z.literal('archive'), previous: version, archived: z.boolean() }),
  z.strictObject({ action: z.literal('delete'), previous: version }),
  z.strictObject({ action: z.literal('work-item'), ...source, itemId: id, linked: z.boolean() }),
  z.strictObject({ action: z.literal('chat'), ...source, chatId: id, linked: z.boolean() }),
  z.strictObject({ action: z.literal('save-note'), ...source, previous: version.optional(), draft: noteDraft }),
  z.strictObject({ action: z.literal('delete-note'), ...source, previous: version }),
  z.strictObject({ action: z.literal('add-link'), ...source, label: resourceTitle, url }),
  z.strictObject({ action: z.literal('pick-resource'), ...source, kind: z.enum(['attachment', 'file', 'folder', 'repository']) }),
  z.strictObject({ action: z.literal('open-resource'), ...source, resourceId: id }),
  z.strictObject({ action: z.literal('remove-resource'), ...source, resourceId: id })
])
export const projectArgs = z.tuple([projectRequest])
export const projectReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('list'), projects: z.array(project) }),
  z.strictObject({ status: z.literal('details'), contents }),
  z.strictObject({ status: z.literal('saved'), project }),
  z.strictObject({ status: z.enum(['ok', 'cancelled', 'conflict', 'assigned', 'unavailable', 'file-error', 'file-too-large']) })
])
export const projectChannel = 'workbench:projects'
export type Project = z.infer<typeof project>
export type ProjectDraft = z.infer<typeof projectDraft>
export type ProjectModule = z.infer<typeof projectModule>
export type ProjectNote = z.infer<typeof note>
export type ProjectResource = z.infer<typeof projectResource>
export type ProjectRequest = z.infer<typeof projectRequest>
export type ProjectReply = z.infer<typeof projectReply>
