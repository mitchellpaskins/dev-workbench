import { z } from 'zod'
import { externalId } from './domain'

export const organisationKind = z.enum(['work-item', 'codex', 'asana'])
export const priority = z.enum(['high', 'normal', 'low'])
const identity = z.strictObject({
  kind: organisationKind,
  scope: externalId,
  id: externalId
})
const reference = identity.refine((ref) => ref.kind !== 'work-item' || ref.scope === 'local')
const title = z.string().trim().min(1).max(500)
const section = z.strictObject({ kind: organisationKind, section: z.enum([...priority.options, 'archive']) })
const request = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('priority'), ref: reference, priority }),
  z.strictObject({ action: z.literal('archive'), ref: reference, title }),
  z.strictObject({ action: z.literal('restore'), ref: reference }),
  z.strictObject({ action: z.literal('collapse'), group: section, collapsed: z.boolean() })
])

export const organisationChannel = 'workbench:organisation'
export const organisationRequest = z.tuple([request])
export const organisationSnapshot = z.strictObject({
  entries: z.array(identity.extend({ priority, archive: z.strictObject({ title, at: z.iso.datetime() }).nullable() })),
  collapsed: z.array(section)
})
export type OrganisationRef = z.infer<typeof reference>
export type OrganisationKind = z.infer<typeof organisationKind>
export type Priority = z.infer<typeof priority>
export type OrganisationSection = z.infer<typeof section>
export type OrganisationRequest = z.infer<typeof request>
export type OrganisationSnapshot = z.infer<typeof organisationSnapshot>
