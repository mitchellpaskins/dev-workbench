import { z } from 'zod'

export const externalId = z.string().trim().min(1).max(512)
const timestamp = z.iso.datetime()
export const externalRef = z.strictObject({ scope: externalId, id: externalId })
export type ExternalRef = z.infer<typeof externalRef>

export const conversationRole = z.enum([
  'investigation', 'planning', 'implementation', 'testing', 'review', 'general'
])
export const executionState = z.strictObject({
  status: z.enum(['unknown', 'idle', 'running', 'awaiting-input', 'completed', 'failed', 'interrupted']),
  evidence: z.enum(['authoritative', 'inferred', 'unavailable'])
})
export const workItem = z.strictObject({
  id: z.uuid(),
  title: z.string().trim().min(1).max(240),
  notes: z.string(),
  asana: externalRef.nullable(),
  conversations: z.array(externalRef.extend({ role: conversationRole.optional() })),
  todoist: z.array(externalRef),
  repository: z.strictObject({
    path: z.string().min(1),
    branches: z.array(z.string().min(1))
  }).nullable(),
  pullRequests: z.array(z.url({ protocol: /^https?$/ })),
  tags: z.array(z.string().trim().min(1)),
  display: z.strictObject({ color: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }),
  createdAt: timestamp,
  updatedAt: timestamp
})
export type WorkItem = z.infer<typeof workItem>

export const workItemDraft = workItem.omit({ id: true, createdAt: true, updatedAt: true })
  .superRefine((draft, context) => {
    for (const field of ['conversations', 'todoist'] as const) {
      const keys = draft[field].map(({ id, scope }) => JSON.stringify([scope, id]))
      if (new Set(keys).size !== keys.length) {
        context.addIssue({ code: 'custom', path: [field], message: 'Each scoped record can be linked once.' })
      }
    }
  })
export type WorkItemDraft = z.infer<typeof workItemDraft>

export const panelWidths = {
  sidebarWidth: { min: 150, max: 290, initial: 188 },
  detailWidth: { min: 280, max: 560, initial: 365 },
  missionWidth: { min: 192, max: 360, initial: 240 }
} as const
export const preferences = z.strictObject({
  theme: z.enum(['system', 'light', 'dark']),
  sort: z.enum(['recent', 'title']),
  codexReadLocal: z.boolean(),
  sidebarWidth: z.int().min(panelWidths.sidebarWidth.min).max(panelWidths.sidebarWidth.max),
  detailWidth: z.int().min(panelWidths.detailWidth.min).max(panelWidths.detailWidth.max),
  missionWidth: z.int().min(panelWidths.missionWidth.min).max(panelWidths.missionWidth.max),
  sidebarCollapsed: z.boolean(),
  missionOpen: z.boolean()
})
export type Preferences = z.infer<typeof preferences>
export const defaultPreferences: Preferences = {
  theme: 'system',
  sort: 'recent',
  codexReadLocal: false,
  sidebarWidth: panelWidths.sidebarWidth.initial,
  detailWidth: panelWidths.detailWidth.initial,
  missionWidth: panelWidths.missionWidth.initial,
  sidebarCollapsed: false,
  missionOpen: false
}

export const promptTemplate = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000),
  body: z.string().trim().min(1).max(16000),
  category: z.string().trim().min(1).max(80),
  icon: z.string().trim().min(1).max(12).optional(),
  favorite: z.boolean(),
  order: z.int().nonnegative(),
  roles: z.array(conversationRole),
  variables: z.array(z.string().min(1)),
  preview: z.boolean(),
  submission: z.enum(['draft', 'immediate']),
  createdAt: timestamp,
  updatedAt: timestamp
})
export type PromptTemplate = z.infer<typeof promptTemplate>
export const promptDraft = promptTemplate.omit({ id: true, createdAt: true, updatedAt: true, variables: true, order: true })
export type PromptDraft = z.infer<typeof promptDraft>

export const asanaTask = z.strictObject({
  ref: externalRef,
  title: z.string(),
  project: z.string().nullable(),
  status: z.string().nullable(),
  projectNames: z.array(z.string()).optional(),
  statusNames: z.array(z.string()).optional(),
  parent: z.strictObject({ ref: externalRef, title: z.string() }).nullable().optional(),
  dueOn: z.iso.date().nullable(),
  completed: z.boolean(),
  description: z.string().optional(),
  acceptanceCriteria: z.string().optional(),
  url: z.url({ protocol: /^https?$/ }).optional()
})
export const codexConversation = z.strictObject({
  ref: externalRef,
  title: z.string().nullable(),
  cwd: z.string().nullable(),
  git: z.strictObject({
    branch: z.string().nullable(),
    sha: z.string().nullable(),
    originUrl: z.string().nullable()
  }).nullable(),
  execution: executionState,
  updatedAt: timestamp
})
export const todoistTask = z.strictObject({
  ref: externalRef,
  title: z.string(),
  project: z.string().nullable(),
  completed: z.boolean()
})
export type AsanaTask = z.infer<typeof asanaTask>
export type CodexConversation = z.infer<typeof codexConversation>
export type TodoistTask = z.infer<typeof todoistTask>

export const capability = z.enum(['available', 'unavailable'])
export const integrationState = z.enum(['disconnected', 'connected', 'handoff', 'read-only', 'degraded', 'demo'])
export const serviceStatus = z.strictObject({
  state: integrationState,
  detail: z.string()
})
export const codexCapabilities = z.strictObject({
  discovery: capability,
  history: capability,
  openInDesktop: capability,
  newDraft: capability,
  create: capability,
  submit: capability,
  queue: capability,
  steer: capability,
  interrupt: capability,
  events: capability
})

export const codexHistory = z.strictObject({
  messages: z.array(z.strictObject({
    role: z.enum(['user', 'assistant']),
    text: z.string(),
    timestamp
  })),
  partial: z.boolean()
})
export type CodexHistory = z.infer<typeof codexHistory>
