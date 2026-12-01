import { contextBridge, ipcRenderer } from 'electron'
import { asanaReply } from '../shared/asana'
import { codexIngestChannel, codexIngestReply, codexSendChannel, codexSendReply } from '../shared/codex-send'
import { codexTrackingReply } from '../shared/codex-tracking'
import { preferences } from '../shared/domain'
import { checklistChannel, checklistReply } from '../shared/checklist'
import { organisationChannel, organisationSnapshot } from '../shared/organisation'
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
  async checklist(request) {
    return checklistReply.parse(await ipcRenderer.invoke(checklistChannel, request))
  },
  async organisation(request) {
    return organisationSnapshot.parse(await ipcRenderer.invoke(organisationChannel, request))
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
  async codexSend(input) {
    return codexSendReply.parse(await ipcRenderer.invoke(codexSendChannel, input))
  },
  async codexHandoff(target) {
    return codexHandoffResponse.parse(await ipcRenderer.invoke(codexHandoffChannel, target))
  }
}

contextBridge.exposeInMainWorld('workbench', bridge)
