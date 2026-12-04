import { z } from 'zod'
import type { CodexLiveAction, CodexLiveReply } from './codex-live'
import type { CodexTransferRequest, CodexTransferReply } from './codex-transfer'
import type { CodexServerAction, CodexServerStatus } from './codex-server'
import { asanaRequest, type AsanaReply, type AsanaRequest } from './asana'
import type { CodexIngestInput, CodexIngestReply, CodexSendInput, CodexSendReply } from './codex-send'
import type { ChecklistRequest, checklistReply } from './checklist'
import type { OrganisationRequest, OrganisationSnapshot } from './organisation'
import type { ProjectReply, ProjectRequest } from './projects'
import type { WorkspaceBackupAction, WorkspaceBackupReply } from './workspace-backup'
import type { AiChatAction, AiChatReply } from './ai-chat'
import type { GitHubRequest, GitHubSnapshot } from './github'
import type { MacOfficeAction, MacOfficeReply } from './mac-office'
import type { GoogleInboxRequest, GoogleInboxSnapshot } from './google-inbox'
import type { GoogleCalendarRequest, GoogleCalendarSnapshot } from './google-calendar'
import type { MissionRequest, MissionSnapshot } from './mission'
import { codexTrackingRequest, type CodexTrackingReply, type CodexTrackingRequest } from './codex-tracking'
import {
  asanaTask, codexCapabilities, codexConversation, codexHistory, preferences, promptDraft, promptTemplate,
  serviceStatus, todoistTask, workItem, workItemDraft,
  type Preferences
} from './domain'

export const asanaChannel = 'workbench:asana'
export const asanaActionRequest = z.tuple([asanaRequest])

export const snapshotChannel = 'workbench:overview'
export const snapshotRequest = z.tuple([])
export const snapshotSchema = z.strictObject({
  product: z.enum(['workbench', 'study']),
  mode: z.enum(['local', 'demo']),
  macOffice: z.boolean().optional(),
  workItems: z.array(workItem),
  preferences,
  asana: serviceStatus.extend({ tasks: z.array(asanaTask) }),
  codex: serviceStatus.extend({ conversations: z.array(codexConversation), capabilities: codexCapabilities }),
  todoist: serviceStatus.extend({ tasks: z.array(todoistTask) })
})

export const saveWorkItemChannel = 'workbench:save-item'
export const removeWorkItemChannel = 'workbench:remove-item'
export const savePreferencesChannel = 'workbench:save-preferences'
export const listPromptsChannel = 'workbench:list-prompts'
export const savePromptChannel = 'workbench:save-prompt'
export const removePromptChannel = 'workbench:remove-prompt'
export const movePromptChannel = 'workbench:move-prompt'
export const codexHistoryChannel = 'workbench:codex-history'
export const codexHandoffChannel = 'workbench:codex-handoff'
export const codexTrackingChannel = 'workbench:codex-tracking'
export const copyCodexTextChannel = 'workbench:copy-codex-text'
export const codexTrackingActionRequest = z.tuple([codexTrackingRequest])
export const copyCodexTextLimit = 24000
export const copyCodexTextRequest = z.tuple([z.string().min(1).max(copyCodexTextLimit)])
export const copyCodexTextResponse = z.boolean()

const version = workItem.pick({ id: true, updatedAt: true })
const saveWorkItemInput = z.strictObject({
  previous: version.optional(),
  draft: workItemDraft
})
export const saveWorkItemRequest = z.tuple([saveWorkItemInput])
export const removeWorkItemRequest = z.tuple([version])
export const savePreferencesRequest = z.tuple([preferences.partial()])

const conflict = z.strictObject({ status: z.literal('conflict') })
export const saveWorkItemResponse = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('saved'), item: workItem }),
  conflict
])
export const removeWorkItemResponse = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('removed') }),
  conflict
])

const savePromptInput = z.strictObject({ previous: version.optional(), draft: promptDraft })
const movePromptInput = z.strictObject({ id: z.uuid(), direction: z.enum(['up', 'down']) })
export const savePromptRequest = z.tuple([savePromptInput])
export const removePromptRequest = z.tuple([version])
export const movePromptRequest = z.tuple([movePromptInput])
export const promptLibraryResponse = z.array(promptTemplate)
export const savePromptResponse = promptTemplate.nullable()
export const promptChangeResponse = z.boolean()
export const codexHistoryRequest = z.tuple([z.uuid()])
export const codexHistoryResponse = codexHistory.nullable()

const handoff = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('existing'), id: z.uuid() }),
  z.strictObject({
    kind: z.literal('new-draft'),
    prompt: z.string().trim().min(1).max(16000),
    path: z.string().max(4096).optional()
  })
])
export const codexHandoffRequest = z.tuple([handoff])
export const codexHandoffResponse = z.enum(['opened', 'unavailable', 'invalid-path', 'too-long'])

export type CodexHandoff = z.infer<typeof handoff>
export type CodexHandoffResult = z.infer<typeof codexHandoffResponse>
export type SaveWorkItemInput = z.infer<typeof saveWorkItemInput>
export type WorkbenchSnapshot = z.infer<typeof snapshotSchema>
export interface WorkbenchBridge {
  workspaceBackup(action: WorkspaceBackupAction): Promise<WorkspaceBackupReply>
  aiChat(request: AiChatAction): Promise<AiChatReply>
  github(request: GitHubRequest): Promise<GitHubSnapshot>
  macOffice(request: MacOfficeAction): Promise<MacOfficeReply>
  googleInbox(request: GoogleInboxRequest): Promise<GoogleInboxSnapshot>
  googleCalendar(request: GoogleCalendarRequest): Promise<GoogleCalendarSnapshot>
  mission(request: MissionRequest): Promise<MissionSnapshot>
  organisation(request: OrganisationRequest): Promise<OrganisationSnapshot>
  checklist(request: ChecklistRequest): Promise<z.infer<typeof checklistReply>>
  projects(request: ProjectRequest): Promise<ProjectReply>
  overview(): Promise<WorkbenchSnapshot>
  asana(request: AsanaRequest): Promise<AsanaReply>
  saveWorkItem(input: SaveWorkItemInput): Promise<z.infer<typeof saveWorkItemResponse>>
  removeWorkItem(previous: z.infer<typeof version>): Promise<z.infer<typeof removeWorkItemResponse>>
  savePreferences(patch: Partial<Preferences>): Promise<Preferences>
  listPrompts(): Promise<z.infer<typeof promptLibraryResponse>>
  savePrompt(input: z.infer<typeof savePromptInput>): Promise<z.infer<typeof savePromptResponse>>
  removePrompt(previous: z.infer<typeof version>): Promise<boolean>
  movePrompt(input: z.infer<typeof movePromptInput>): Promise<boolean>
  codexHistory(id: string): Promise<z.infer<typeof codexHistoryResponse>>
  codexIngest(input: CodexIngestInput): Promise<CodexIngestReply>
  codexLive(request: CodexLiveAction): Promise<CodexLiveReply>
  codexTransfer(request: CodexTransferRequest): Promise<CodexTransferReply>
  codexServer(action: CodexServerAction): Promise<CodexServerStatus>
  codexSend(input: CodexSendInput): Promise<CodexSendReply>
  codexHandoff(target: CodexHandoff): Promise<CodexHandoffResult>
  codexTracking(request: CodexTrackingRequest): Promise<CodexTrackingReply>
  copyCodexText(text: string): Promise<boolean>
}
