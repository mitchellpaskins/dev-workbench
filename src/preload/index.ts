import { contextBridge, ipcRenderer } from 'electron'
import { asanaReply } from '../shared/asana'
import { codexLiveChannel, codexLiveReply } from '../shared/codex-live'
import { codexTransferChannel, codexTransferReply } from '../shared/codex-transfer'
import { codexServerChannel, codexServerStatus } from '../shared/codex-server'
import { codexIngestChannel, codexIngestReply, codexSendChannel, codexSendReply } from '../shared/codex-send'
import { codexTrackingReply } from '../shared/codex-tracking'
import { preferences } from '../shared/domain'
import { checklistChannel, checklistReply } from '../shared/checklist'
import { organisationChannel, organisationSnapshot } from '../shared/organisation'
import { projectChannel, projectReply } from '../shared/projects'
import { workspaceBackupChannel, workspaceBackupReply } from '../shared/workspace-backup'
import { aiChatChannel, aiChatReply } from '../shared/ai-chat'
import { githubChannel, githubSnapshot } from '../shared/github'
import { macOfficeChannel, macOfficeReply } from '../shared/mac-office'
import { googleInboxChannel, googleInboxSnapshot } from '../shared/google-inbox'
import { googleCalendarChannel, googleCalendarSnapshot } from '../shared/google-calendar'
import { missionChannel, missionSnapshot } from '../shared/mission'
import {
  asanaChannel,
  codexTrackingChannel, copyCodexTextChannel, copyCodexTextResponse,
  codexHandoffChannel, codexHandoffResponse, codexHistoryChannel, codexHistoryResponse,
  listPromptsChannel, movePromptChannel, promptChangeResponse, promptLibraryResponse,
  removePromptChannel, savePromptChannel, savePromptResponse,
  removeWorkItemChannel, removeWorkItemResponse, savePreferencesChannel,
  saveWorkItemChannel, saveWorkItemResponse, snapshotChannel, snapshotSchema, type WorkbenchBridge
} from '../shared/ipc'

const bridge: WorkbenchBridge = {
  async workspaceBackup(action) {
    return workspaceBackupReply.parse(await ipcRenderer.invoke(workspaceBackupChannel, action))
  },
  async aiChat(request) {
    return aiChatReply.parse(await ipcRenderer.invoke(aiChatChannel, request))
  },
  async github(request) {
    return githubSnapshot.parse(await ipcRenderer.invoke(githubChannel, request))
  },
  async macOffice(request) {
    return macOfficeReply.parse(await ipcRenderer.invoke(macOfficeChannel, request))
  },
  async googleInbox(request) {
    return googleInboxSnapshot.parse(await ipcRenderer.invoke(googleInboxChannel, request))
  },
  async googleCalendar(request) {
    return googleCalendarSnapshot.parse(await ipcRenderer.invoke(googleCalendarChannel, request))
  },
  async mission(request) {
    return missionSnapshot.parse(await ipcRenderer.invoke(missionChannel, request))
  },
  async checklist(request) {
    return checklistReply.parse(await ipcRenderer.invoke(checklistChannel, request))
  },
  async organisation(request) {
    return organisationSnapshot.parse(await ipcRenderer.invoke(organisationChannel, request))
  },
  async projects(request) {
    return projectReply.parse(await ipcRenderer.invoke(projectChannel, request))
  },
  async codexTracking(request) {
    return codexTrackingReply.parse(await ipcRenderer.invoke(codexTrackingChannel, request))
  },
  async copyCodexText(text) {
    return copyCodexTextResponse.parse(await ipcRenderer.invoke(copyCodexTextChannel, text))
  },
  async asana(request) {
    return asanaReply.parse(await ipcRenderer.invoke(asanaChannel, request))
  },
  async overview() {
    return snapshotSchema.parse(await ipcRenderer.invoke(snapshotChannel))
  },
  async saveWorkItem(input) {
    return saveWorkItemResponse.parse(await ipcRenderer.invoke(saveWorkItemChannel, input))
  },
  async removeWorkItem(version) {
    return removeWorkItemResponse.parse(await ipcRenderer.invoke(removeWorkItemChannel, version))
  },
  async savePreferences(patch) {
    return preferences.parse(await ipcRenderer.invoke(savePreferencesChannel, patch))
  },
  async listPrompts() {
    return promptLibraryResponse.parse(await ipcRenderer.invoke(listPromptsChannel))
  },
  async savePrompt(input) {
    return savePromptResponse.parse(await ipcRenderer.invoke(savePromptChannel, input))
  },
  async removePrompt(previous) {
    return promptChangeResponse.parse(await ipcRenderer.invoke(removePromptChannel, previous))
  },
  async movePrompt(input) {
    return promptChangeResponse.parse(await ipcRenderer.invoke(movePromptChannel, input))
  },
  async codexHistory(id) {
    return codexHistoryResponse.parse(await ipcRenderer.invoke(codexHistoryChannel, id))
  },
  async codexIngest(input) {
    return codexIngestReply.parse(await ipcRenderer.invoke(codexIngestChannel, input))
  },
  async codexLive(request) {
    return codexLiveReply.parse(await ipcRenderer.invoke(codexLiveChannel, request))
  },
  async codexTransfer(request) {
    return codexTransferReply.parse(await ipcRenderer.invoke(codexTransferChannel, request))
  },
  async codexServer(action) {
    return codexServerStatus.parse(await ipcRenderer.invoke(codexServerChannel, action))
  },
  async codexSend(input) {
    return codexSendReply.parse(await ipcRenderer.invoke(codexSendChannel, input))
  },
  async codexHandoff(target) {
    return codexHandoffResponse.parse(await ipcRenderer.invoke(codexHandoffChannel, target))
  }
}

contextBridge.exposeInMainWorld('workbench', bridge)
