import { z } from 'zod'
import type { CodexIngestReply, CodexSendInput, CodexSendReply } from '../../../shared/codex-send.ts'
import type { WorkItem } from '../../../shared/domain.ts'
import { AppServerRejection, connectAppServer, localAppServerUrl } from './app-server.ts'

const loadedThreads = z.object({ data: z.array(z.string()) })
const threadState = z.object({ thread: z.object({ id: z.string(), status: z.object({ type: z.string() }) }) })
const createdThread = z.object({ thread: z.object({ id: z.uuid(), ephemeral: z.literal(false).optional() }) })
const startedTurn = z.object({ turn: z.object({ id: z.string().min(1).max(128) }) })

function startTurn(server: Awaited<ReturnType<typeof connectAppServer>>, threadId: string, text: string) {
  return server.request('turn/start', { threadId, input: [{ type: 'text', text }] }).then((value) => startedTurn.parse(value).turn)
}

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
        const turn = await startTurn(server, id, text)
        return { status: 'sent', turnId: turn.id }
      } catch (error) {
        if (!submitted) return { status: 'unavailable' }
        return { status: error instanceof AppServerRejection ? 'rejected' : 'unconfirmed' }
      } finally {
        server?.close()
        sending.delete(id)
      }
    },
    async startLinked(text: string, cwd: string | undefined, link: (id: string) => WorkItem | null): Promise<CodexIngestReply> {
      if (!url) return { status: 'unavailable' }
      let server: Awaited<ReturnType<typeof connectAppServer>> | undefined
      let creating = false
      try {
        server = await connectAppServer(url)
        creating = true
        const { thread } = createdThread.parse(await server.request('thread/start', { cwd, ephemeral: false }))
        const item = link(thread.id)
        if (!item) return { status: 'conflict' }
        const delivery = await startTurn(server, thread.id, text).then(() => 'sent' as const,
          (error) => error instanceof AppServerRejection ? 'rejected' as const : 'unconfirmed' as const)
        return { status: 'linked', item, delivery }
      } catch (error) {
        if (!creating) return { status: 'unavailable' }
        return { status: error instanceof AppServerRejection ? 'rejected' : 'unconfirmed' }
      } finally {
        server?.close()
      }
    }
  }
}
