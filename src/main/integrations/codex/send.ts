import { z } from 'zod'
import type { CodexSendInput, CodexSendReply } from '../../../shared/codex-send.ts'
import { AppServerRejection, connectAppServer, localAppServerUrl } from './app-server.ts'

const loadedThreads = z.object({ data: z.array(z.string()) })
const threadState = z.object({ thread: z.object({ id: z.string(), status: z.object({ type: z.string() }) }) })
const startedTurn = z.object({ turn: z.object({ id: z.string().min(1).max(128) }) })

export function codexDirectSend(endpoint: string | undefined) {
  const url = localAppServerUrl(endpoint)
  const sending = new Set<string>()
  return {
    configured: Boolean(url),
    async send({ id, text }: CodexSendInput): Promise<CodexSendReply> {
      if (!url) return { status: 'unavailable' }
      if (sending.has(id)) return { status: 'busy' }
      sending.add(id)
      let server: Awaited<ReturnType<typeof connectAppServer>> | undefined
      let submitted = false
      try {
        server = await connectAppServer(url)
        const loaded = loadedThreads.parse(await server.request('thread/loaded/list', {}))
        if (!loaded.data.includes(id)) return { status: 'not-loaded' }
        const { thread } = threadState.parse(await server.request('thread/read', { threadId: id }))
        if (thread.id !== id || thread.status.type === 'notLoaded') return { status: 'not-loaded' }
        if (thread.status.type === 'active') return { status: 'busy' }
        if (thread.status.type !== 'idle') return { status: 'rejected' }
        submitted = true
        const reply = startedTurn.parse(await server.request('turn/start', { threadId: id, input: [{ type: 'text', text }] }))
        return { status: 'sent', turnId: reply.turn.id }
      } catch (error) {
        if (!submitted) return { status: 'unavailable' }
        return { status: error instanceof AppServerRejection ? 'rejected' : 'unconfirmed' }
      } finally {
        server?.close()
        sending.delete(id)
      }
    }
  }
}
