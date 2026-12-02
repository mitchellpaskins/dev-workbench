import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { CodexHandoff, CodexHandoffResult } from '../../../shared/ipc'
import { unavailableCodexCapabilities, type CodexAdapter } from '../ports'
import { localCodexFiles } from './local'

const newThreadUrl = 'codex://threads/new'

export function codexDesktop(home: string, available: () => boolean, openExternal: (url: string) => Promise<void>) {
  const files = localCodexFiles(home)
  return {
    available,
    session: files.session,
    savedHistory: files.history,
    activity: files.activity,
    adapter(readLocal: boolean, directSendConfigured = false): CodexAdapter {
      const handoff = available() ? 'available' : 'unavailable'
      return {
        provider: 'codex',
        status: directSendConfigured
          ? { state: 'connected', detail: 'A local App Server is configured. Open a live chat to connect.' }
          : readLocal
          ? { state: 'read-only', detail: 'Read-only local session catalogue. Live execution status is unavailable.' }
          : handoff === 'available'
            ? { state: 'handoff', detail: 'Desktop handoff available. Local discovery is off.' }
            : { state: 'disconnected', detail: 'No registered Codex Desktop link handler.' },
        capabilities: {
          ...unavailableCodexCapabilities,
          create: directSendConfigured ? 'available' : 'unavailable',
          submit: directSendConfigured ? 'available' : 'unavailable',
          steer: directSendConfigured ? 'available' : 'unavailable',
          interrupt: directSendConfigured ? 'available' : 'unavailable',
          events: directSendConfigured ? 'available' : 'unavailable',
          openInDesktop: handoff,
          newDraft: handoff,
          discovery: readLocal ? 'available' : 'unavailable',
          history: readLocal ? 'available' : 'unavailable'
        },
        async list() {
          return { items: readLocal ? await files.list() : [], nextCursor: null }
        },
        history: readLocal ? files.history : undefined
      }
    },

    async handoff(target: CodexHandoff): Promise<CodexHandoffResult> {
      if (!available()) return 'unavailable'
      let url: string
      if (target.kind === 'existing') {
        const id = z.uuid().parse(target.id)
        url = 'codex://threads/' + id
      } else {
        const params = new URLSearchParams({ prompt: target.prompt })
        if (target.path) {
          if (!isAbsolute(target.path) || !(await stat(target.path).catch(() => null))?.isDirectory()) return 'invalid-path'
          params.set('path', target.path)
        }
        url = newThreadUrl + '?' + params.toString().replaceAll('+', '%20')
      }
      if (url.length > (process.platform === 'win32' ? 2081 : 24000)) return 'too-long'
      try {
        await openExternal(url)
        return 'opened'
      } catch {
        return 'unavailable'
      }
    }
  }
}
