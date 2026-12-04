import type { z } from 'zod'
import { ipcMain, type BrowserWindow } from 'electron'
import { asanaReply } from '../../shared/asana'
import { codexLiveChannel, codexLiveReply, codexLiveRequest } from '../../shared/codex-live'
import { codexTransferChannel, codexTransferReply, codexTransferRequest } from '../../shared/codex-transfer'
import { codexServerChannel, codexServerRequest, codexServerStatus } from '../../shared/codex-server'
import { codexIngestChannel, codexIngestReply, codexIngestRequest, codexSendChannel, codexSendReply, codexSendRequest } from '../../shared/codex-send'
import { codexTrackingReply } from '../../shared/codex-tracking'
import { preferences } from '../../shared/domain'
import { checklistArgs, checklistChannel, checklistReply, type ChecklistOwner } from '../../shared/checklist'
import { organisationChannel, organisationRequest, organisationSnapshot } from '../../shared/organisation'
import { projectArgs, projectChannel, projectReply } from '../../shared/projects'
import { workspaceBackupArgs, workspaceBackupChannel, workspaceBackupReply } from '../../shared/workspace-backup'
import { aiChatArgs, aiChatChannel, aiChatReply } from '../../shared/ai-chat'
import { githubArgs, githubChannel, githubSnapshot } from '../../shared/github'
import { macOfficeArgs, macOfficeChannel, macOfficeReply } from '../../shared/mac-office'
import { googleInboxArgs, googleInboxChannel, googleInboxSnapshot } from '../../shared/google-inbox'
import { googleCalendarArgs, googleCalendarChannel, googleCalendarSnapshot } from '../../shared/google-calendar'
import { missionArgs, missionChannel, missionSnapshot } from '../../shared/mission'
import {
  asanaActionRequest, asanaChannel,
  codexTrackingActionRequest, codexTrackingChannel,
  copyCodexTextChannel, copyCodexTextRequest, copyCodexTextResponse,
  codexHandoffChannel, codexHandoffRequest, codexHandoffResponse,
  codexHistoryChannel, codexHistoryRequest, codexHistoryResponse,
  listPromptsChannel, movePromptChannel, movePromptRequest, promptChangeResponse, promptLibraryResponse,
  removePromptChannel, removePromptRequest, savePromptChannel, savePromptRequest, savePromptResponse,
  removeWorkItemChannel, removeWorkItemRequest, removeWorkItemResponse,
  savePreferencesChannel, savePreferencesRequest,
  saveWorkItemChannel, saveWorkItemRequest, saveWorkItemResponse,
  snapshotChannel, snapshotRequest, snapshotSchema, type WorkbenchBridge, type WorkbenchSnapshot
} from '../../shared/ipc'
import type { WorkspaceStore } from '../database/work-items'

export function registerWorkspace(
  currentWindow: () => BrowserWindow | null,
  rendererUrl: string,
  store: WorkspaceStore,
  overview: () => Promise<WorkbenchSnapshot>,
  checklistCommand: (owner: ChecklistOwner) => string | null,
  services: Pick<WorkbenchBridge, 'projects' | 'codexHistory' | 'codexIngest' | 'codexLive' | 'codexTransfer' | 'codexServer' | 'codexSend' | 'codexHandoff' | 'codexTracking' | 'copyCodexText' | 'asana' | 'googleCalendar' | 'googleInbox' | 'github' | 'aiChat' | 'workspaceBackup' | 'macOffice'>
) {
  function handle<Args extends unknown[], Result>(
    channel: string,
    request: z.ZodType<Args>,
    response: z.ZodType<Result>,
    action: (...args: Args) => Result | Promise<Result>
  ) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      const contents = currentWindow()?.webContents
      const frame = event.senderFrame
      if (!contents || event.sender !== contents || frame !== contents.mainFrame || frame?.url !== rendererUrl) {
        throw new Error('Untrusted IPC sender')
      }
      const input = request.safeParse(args)
      if (!input.success) throw new Error('Invalid Workbench request')
      try {
        return response.parse(await action(...input.data))
      } catch {
        console.error(JSON.stringify({ event: 'workspace_action_failed', channel }))
        throw new Error('Could not complete the Workbench action')
      }
    })
  }

  handle(snapshotChannel, snapshotRequest, snapshotSchema, overview)
  handle(organisationChannel, organisationRequest, organisationSnapshot, store.organise)
  handle(projectChannel, projectArgs, projectReply, services.projects)
  handle(workspaceBackupChannel, workspaceBackupArgs, workspaceBackupReply, services.workspaceBackup)
  handle(aiChatChannel, aiChatArgs, aiChatReply, services.aiChat)
  handle(githubChannel, githubArgs, githubSnapshot, services.github)
  handle(macOfficeChannel, macOfficeArgs, macOfficeReply, services.macOffice)
  handle(googleInboxChannel, googleInboxArgs, googleInboxSnapshot, services.googleInbox)
  handle(googleCalendarChannel, googleCalendarArgs, googleCalendarSnapshot, services.googleCalendar)
  handle(missionChannel, missionArgs, missionSnapshot, store.mission)
  handle(checklistChannel, checklistArgs, checklistReply, (request) => ({
    ...store.checklist(request), command: checklistCommand(request.owner)
  }))
  handle(saveWorkItemChannel, saveWorkItemRequest, saveWorkItemResponse, ({ previous, draft }) => {
    const item = previous ? store.update(previous, draft) : store.create(draft)
    return item ? { status: 'saved' as const, item } : { status: 'conflict' as const }
  })
  handle(removeWorkItemChannel, removeWorkItemRequest, removeWorkItemResponse, (version) =>
    ({ status: store.remove(version) ? 'removed' : 'conflict' }))
  handle(savePreferencesChannel, savePreferencesRequest, preferences, (patch) => store.updatePreferences(patch))
  handle(listPromptsChannel, snapshotRequest, promptLibraryResponse, store.prompts.list)
  handle(savePromptChannel, savePromptRequest, savePromptResponse,
    ({ draft, previous }) => store.prompts.save(draft, previous))
  handle(removePromptChannel, removePromptRequest, promptChangeResponse, store.prompts.remove)
  handle(movePromptChannel, movePromptRequest, promptChangeResponse,
    ({ id, direction }) => store.prompts.move(id, direction))
  handle(codexHistoryChannel, codexHistoryRequest, codexHistoryResponse, services.codexHistory)
  handle(codexIngestChannel, codexIngestRequest, codexIngestReply, services.codexIngest)
  handle(codexLiveChannel, codexLiveRequest, codexLiveReply, services.codexLive)
  handle(codexTransferChannel, codexTransferRequest, codexTransferReply, services.codexTransfer)
  handle(codexServerChannel, codexServerRequest, codexServerStatus, services.codexServer)
  handle(codexSendChannel, codexSendRequest, codexSendReply, services.codexSend)
  handle(codexHandoffChannel, codexHandoffRequest, codexHandoffResponse, services.codexHandoff)
  handle(asanaChannel, asanaActionRequest, asanaReply, services.asana)
  handle(codexTrackingChannel, codexTrackingActionRequest, codexTrackingReply, services.codexTracking)
  handle(copyCodexTextChannel, copyCodexTextRequest, copyCodexTextResponse, services.copyCodexText)
}
