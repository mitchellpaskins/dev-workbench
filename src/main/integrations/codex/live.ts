import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CodexLiveAction, CodexLiveReply, LiveChat, LiveItem, LiveModel, LivePrompt, LiveRuntime, LiveSignal, QueuedMessage } from '../../../shared/codex-live.ts'
import type { CodexIngestReply, CodexSendReply } from '../../../shared/codex-send.ts'
import type { WorkItem } from '../../../shared/domain.ts'
import { AppServerRejection, connectAppServer, localAppServerUrl, type AppServerConnector, type AppServerConnection } from './app-server.ts'
import { displayItem, displayPrompt, textLimit } from './live-items.ts'
import { listModels, resolveImages, stageImages, workspaceFiles, type StagedImage } from './composer.ts'
import { exportTranscript } from './transfer-history.ts'

type Connection = AppServerConnection
type RequestId = LivePrompt['id']
const threadStatus = z.object({ type: z.string(), activeFlags: z.array(z.string()).optional() })
const modelSettings = {
  model: z.string().min(1).max(256).nullish(),
  modelProvider: z.string().min(1).nullish(),
  reasoningEffort: z.string().min(1).max(64).nullish()
}
const threadResponse = z.object({
  ...modelSettings,
  thread: z.object({
    id: z.uuid(), name: z.string().nullish(), cwd: z.string().nullish(), status: threadStatus.optional(),
    ...modelSettings,
    gitInfo: z.object({ branch: z.string().nullish() }).nullish()
  })
})
const turnSchema = z.object({ id: z.string(), status: z.string(), items: z.array(z.unknown()).optional() })
const turnResponse = z.object({ turn: turnSchema })
const pageSchema = z.object({ data: z.array(turnSchema), nextCursor: z.string().nullish() })
const eventParams = z.object({ threadId: z.uuid(), turnId: z.string().optional() })
const maxItems = 400

type Entry = {
  id: string
  revision: number
  ready: boolean
  name: string | null
  cwd: string | null
  model: string | null
  modelProvider: string | undefined
  effort: string | null
  running: boolean
  activeTurnId: string | null
  attention: boolean
  unread: boolean
  failed: boolean
  finishedTurnId: string | null
  outcome?: LiveSignal
  waiting?: LiveSignal
  items: Map<string, LiveItem>
  prompts: Map<RequestId, { prompt: LivePrompt; signal: LiveSignal }>
  nextCursor: string | null
  historyUnavailable: boolean
  notice: string | null
  busy: boolean
  images: Map<string, StagedImage>
  queue?: QueueEntry
}
const key = (turnId: string, itemId: string) => JSON.stringify([turnId, itemId])
type LiveMessage = { text: string; imageIds?: string[]; model?: string; effort?: string }
type LiveSubmission = CodexSendReply | { status: 'invalid-attachment' | 'invalid-options' }
type QueueEntry = {
  id: string
  at: string
  afterTurnId: string | null
  state: QueuedMessage['state']
  editing: boolean
  detail: string | null
  message: LiveMessage
}

export function codexLive(
  endpoint: string | AppServerConnector | undefined,
  isArchived: (id: string) => boolean = () => false
) {
  const url = typeof endpoint === 'string' ? localAppServerUrl(endpoint) : null
  const connect: AppServerConnector | undefined = typeof endpoint === 'function' ? endpoint :
    url ? (onEvent, onClose) => connectAppServer(url, onEvent, onClose) : undefined
  const chats = new Map<string, Entry>()
  const opening = new Map<string, Promise<boolean>>()
  const catalogues = new Map<string | undefined, { expires: number; value: Promise<LiveModel[]> }>()
  let connection: Connection | undefined
  let connecting: Promise<Connection> | undefined
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let revision = 0

  const changed = (entry: Entry) => { entry.revision = ++revision }
  const queueNeedsAttention = (entry: Entry) => entry.queue?.state === 'paused' || entry.queue?.state === 'unconfirmed'
  const signal = (kind: LiveSignal['kind'], key: string = randomUUID()): LiveSignal => ({ kind, key, at: new Date().toISOString() })
  function entryFor(id: string): Entry {
    const existing = chats.get(id)
    if (existing) return existing
    const entry: Entry = {
      id, revision: ++revision, ready: false, name: null, cwd: null, model: null, effort: null,
      modelProvider: undefined, running: false, activeTurnId: null, images: new Map(),
      attention: false, unread: false, failed: false, finishedTurnId: null, items: new Map(), prompts: new Map(),
      nextCursor: null, historyUnavailable: false, notice: null, busy: false
    }
    chats.set(id, entry)
    return entry
  }

  function read(entry: Entry): LiveChat {
    const queue = entry.queue
    return {
      id: entry.id, revision: entry.revision, connected: Boolean(connection), ready: entry.ready,
      name: entry.name, cwd: entry.cwd, model: entry.model, effort: entry.effort,
      running: entry.running, activeTurnId: entry.activeTurnId,
      attention: entry.attention || queueNeedsAttention(entry),
      queue: queue ? {
        id: queue.id, state: queue.state, editing: queue.editing, detail: queue.detail, text: queue.message.text,
        images: (queue.message.imageIds ?? []).flatMap((id) => entry.images.get(id)?.name ?? [])
      } : null,
      items: [...entry.items].map(([id, item]) => ({ ...item, id })),
      approvals: [...entry.prompts.values()].map(({ prompt }) => prompt),
      hasOlder: Boolean(entry.nextCursor) && entry.items.size < maxItems,
      historyUnavailable: entry.historyUnavailable, notice: entry.notice
    }
  }

  function pauseQueue(entry: Entry, detail: string) {
    if (entry.queue?.state !== 'queued') return
    entry.queue.state = 'paused'
    entry.queue.at = new Date().toISOString()
    entry.queue.detail = detail
    changed(entry)
  }

  async function sendQueued(entry: Entry, queue: QueueEntry) {
    if (entry.busy || entry.running || !connection || !entry.ready) return { status: 'busy' } as const
    queue.state = 'sending'
    queue.detail = null
    changed(entry)
    const result = await submit(entry, queue.message)
    if (result.status === 'sent') entry.queue = undefined
    else if (result.status === 'unconfirmed') {
      queue.state = 'unconfirmed'
      queue.detail = 'Delivery could not be confirmed. Check the transcript before sending this message again.'
    } else {
      queue.state = 'paused'
      queue.detail = result.status === 'invalid-attachment' ? 'An attachment changed or is unavailable.'
        : result.status === 'invalid-options' ? 'The selected model or reasoning options are unavailable.'
        : 'Codex could not start the queued turn. Review the message before sending it.'
    }
    if (entry.queue) entry.queue.at = new Date().toISOString()
    changed(entry)
    return result
  }

  function advanceQueue(entry: Entry) {
    const queue = entry.queue
    if (queue?.state !== 'queued' || queue.editing || queue.afterTurnId !== null || entry.busy || entry.running) return
    if (isArchived(entry.id) || !connection || !entry.ready) {
      pauseQueue(entry, 'The chat became unavailable. Review the queued message before sending it.')
      return
    }
    void sendQueued(entry, queue)
  }

  function storeItem(entry: Entry, turnId: string, item: LiveItem) {
    entry.items.set(key(turnId, item.id), item)
    if (entry.items.size > maxItems) {
      const first = entry.items.keys().next()
      if (!first.done) entry.items.delete(first.value)
      entry.notice = 'Showing the most recent activity. Earlier items can be reloaded by reconnecting to the chat.'
    }
  }

  function applyStatus(entry: Entry, status: z.infer<typeof threadStatus>) {
    entry.running = status.type === 'active'
    entry.attention = Boolean(status.activeFlags?.length)
    entry.waiting = entry.attention ? entry.waiting ?? signal('waiting') : undefined
    if (!entry.running) entry.activeTurnId = null
    if (status.type === 'systemError' || status.type === 'notLoaded') {
      entry.ready = false
      entry.notice = 'The server no longer has this chat ready. Reopen it to restore live controls.'
    }
  }

  function applyEvent({ id, method, params }: { id?: RequestId; method: string; params: unknown }) {
    const scope = eventParams.safeParse(params)
    const entry = scope.success ? chats.get(scope.data.threadId) : undefined
    if (id !== undefined) {
      const prompt = entry && displayPrompt(method, id, params, [...entry.items.values()])
      if (!entry || !prompt) {
        try { connection?.unsupported(id) } catch { /* The server connection closed. */ }
        if (entry) {
          entry.notice = 'This chat requested an action Workbench could not display.'
          changed(entry)
        }
        return
      }
      entry.prompts.set(id, { prompt, signal: entry.prompts.get(id)?.signal ?? signal(prompt.kind) })
      changed(entry)
      return
    }
    if (!entry || !scope.success) return
    const turnId = scope.data.turnId
    if (method === 'turn/started' || method === 'turn/completed') {
      const result = turnResponse.safeParse(params)
      if (!result.success) return
      const turn = result.data.turn
      const running = method === 'turn/started'
      if (entry.finishedTurnId === turn.id || (!running && entry.activeTurnId && entry.activeTurnId !== turn.id)) return
      for (const raw of turn.items ?? []) {
        const item = displayItem(raw)
        if (item) storeItem(entry, turn.id, item)
      }
      entry.running = running
      entry.activeTurnId = running ? turn.id : null
      if (running && entry.queue?.afterTurnId !== turn.id) {
        pauseQueue(entry, 'Another turn started. Review the queued message before sending it.')
      }
      if (!running) {
        entry.finishedTurnId = turn.id
        entry.prompts.clear()
        entry.attention = false
        entry.waiting = undefined
        entry.unread = true
        entry.failed = turn.status === 'failed' || turn.status === 'interrupted'
        entry.outcome = signal(turn.status === 'failed' || turn.status === 'interrupted' ? turn.status : 'reply', turn.id.slice(0, 512))
        if (turn.status === 'failed') entry.notice = 'The turn failed. You can review the activity and send a follow-up.'
        if (turn.status === 'interrupted') entry.notice = 'The turn was stopped.'
        if (entry.queue?.state === 'queued' && entry.queue.afterTurnId === turn.id) {
          if (turn.status === 'completed') {
            entry.queue.afterTurnId = null
            advanceQueue(entry)
          } else {
            pauseQueue(entry, 'The previous turn did not complete successfully.')
          }
        }
      }
    } else if (method === 'thread/status/changed') {
      const result = z.object({ status: threadStatus }).safeParse(params)
      if (!result.success) return
      applyStatus(entry, result.data.status)
      if (!entry.ready) pauseQueue(entry, 'The chat became unavailable. Review the queued message before sending it.')
    } else if (method === 'serverRequest/resolved') {
      const result = z.object({ requestId: z.union([z.string(), z.number()]) }).safeParse(params)
      if (!result.success) return
      entry.prompts.delete(result.data.requestId)
    } else if ((method === 'item/started' || method === 'item/completed') && turnId) {
      const result = z.object({ item: z.unknown() }).safeParse(params)
      const item = result.success && displayItem(result.data.item)
      if (!item) return
      storeItem(entry, turnId, item)
    } else if (turnId && ['item/agentMessage/delta', 'item/plan/delta', 'item/commandExecution/outputDelta'].includes(method)) {
      const result = z.object({ itemId: z.string(), delta: z.string() }).safeParse(params)
      if (!result.success) return
      const { itemId, delta } = result.data
      const previous = entry.items.get(key(turnId, itemId))
      const kind = method === 'item/agentMessage/delta' ? 'assistant' : method === 'item/plan/delta' ? 'plan' : 'activity'
      const title = kind === 'assistant' ? 'Codex' : kind === 'plan' ? 'Plan' : 'Command'
      const priorText = previous?.text ?? ''
      if (priorText.length >= textLimit) return
      const text = priorText + delta
      storeItem(entry, turnId, { id: itemId, kind, title, status: previous?.status, text: text.slice(0, textLimit) })
    } else {
      return
    }
    changed(entry)
  }

  function retryConnection() {
    if (stopped || reconnect || !chats.size) return
    reconnect = setTimeout(() => {
      reconnect = undefined
      void getConnection().then(async () => {
        await Promise.allSettled([...chats.keys()].filter((id) => !isArchived(id)).map(open))
      }).catch(retryConnection)
    }, 2000)
    reconnect.unref()
  }

  function getConnection() {
    if (!connect || stopped) return Promise.reject(new Error('App Server is unavailable'))
    if (connection) return Promise.resolve(connection)
    if (connecting) return connecting
    connecting = connect(applyEvent, () => {
      connection = undefined
      catalogues.clear()
      for (const entry of chats.values()) {
        entry.ready = false
        entry.activeTurnId = null
        entry.prompts.clear()
        entry.attention = false
        entry.waiting = undefined
        pauseQueue(entry, 'The server disconnected. Review the queued message before sending it.')
        changed(entry)
      }
      retryConnection()
    }).then((server) => {
      if (stopped) {
        server.close()
        throw new Error('Workbench is closing')
      }
      connection = server
      for (const entry of chats.values()) changed(entry)
      return server
    }).finally(() => { connecting = undefined })
    return connecting
  }

  function catalogue(server: Connection, provider: string | undefined) {
    const previous = catalogues.get(provider)
    if (previous && previous.expires > Date.now()) return previous.value
    const cached = {
      expires: Date.now() + 60_000,
      value: listModels(server, provider).catch((error: unknown) => {
        if (catalogues.get(provider) === cached) catalogues.delete(provider)
        throw error
      })
    }
    catalogues.set(provider, cached)
    return cached.value
  }

  function setThreadDetails(entry: Entry, result: z.infer<typeof threadResponse>) {
    const { thread } = result
    entry.name = thread.name ?? null
    entry.cwd = thread.cwd ?? entry.cwd
    entry.model = result.model ?? thread.model ?? entry.model
    entry.modelProvider = result.modelProvider ?? thread.modelProvider ?? entry.modelProvider
    entry.effort = result.reasoningEffort ?? thread.reasoningEffort ?? null
  }

  function applyPage(entry: Entry, page: z.infer<typeof pageSchema>, replace: boolean) {
    const items = new Map<string, LiveItem>()
    for (const turn of [...page.data].reverse()) {
      for (const raw of turn.items ?? []) {
        const item = displayItem(raw)
        if (item) items.set(key(turn.id, item.id), item)
      }
    }
    // Items received over the live stream take precedence over a concurrent history page.
    for (const [id, item] of entry.items) items.set(id, item)
    const entries = [...items]
    entry.items = new Map(entries.slice(-maxItems))
    entry.nextCursor = page.nextCursor ?? null
    entry.historyUnavailable = false
    if (replace && entry.running && !entry.activeTurnId) {
      const active = page.data.find(({ status }) => status === 'inProgress')
      if (active) entry.activeTurnId = active.id
    }
    changed(entry)
  }

  async function loadPage(server: Connection, entry: Entry, cursor?: string) {
    const value = await server.request('thread/turns/list', {
      threadId: entry.id, limit: cursor ? 1 : 8, sortDirection: 'desc', itemsView: 'full', cursor
    })
    return pageSchema.parse(value)
  }

  function open(id: string): Promise<boolean> {
    if (isArchived(id)) return Promise.resolve(false)
    const existing = opening.get(id)
    if (existing) return existing
    const entry = entryFor(id)
    if (entry.ready && connection) return Promise.resolve(true)
    const attempt = (async () => {
      const server = await getConnection()
      const previousItems = entry.items
      entry.items = new Map()
      entry.notice = null
      const before = entry.revision
      try {
        const result = threadResponse.parse(await server.request('thread/resume', { threadId: id, excludeTurns: true }))
        const { thread } = result
        if (thread.id !== id || server !== connection) throw new Error('Invalid chat')
        if (entry.revision === before && thread.status) applyStatus(entry, thread.status)
        setThreadDetails(entry, result)
        entry.ready = true
        changed(entry)
      } catch (error) {
        entry.items = previousItems
        if (error instanceof AppServerRejection) {
          chats.delete(id)
          return false
        }
        throw error
      }
      try {
        const page = await loadPage(server, entry)
        if (server === connection) applyPage(entry, page, true)
      } catch {
        if (!entry.items.size) entry.items = previousItems
        entry.historyUnavailable = true
        changed(entry)
      }
      return true
    })().finally(() => { opening.delete(id) })
    opening.set(id, attempt)
    return attempt
  }

  async function create(cwd?: string) {
    const server = await getConnection()
    const result = threadResponse.parse(await server.request('thread/start', { cwd, ephemeral: false }))
    const entry = entryFor(result.thread.id)
    entry.cwd = cwd ?? null
    setThreadDetails(entry, result)
    entry.ready = server === connection
    changed(entry)
    return entry
  }

  async function submit(entry: Entry, message: LiveMessage, steerId?: string): Promise<LiveSubmission> {
    const server = connection
    if (!server || !entry.ready || isArchived(entry.id)) return { status: 'unavailable' }
    if (entry.busy || (steerId ? entry.activeTurnId !== steerId : entry.running)) return { status: 'busy' }
    entry.busy = true
    entry.notice = null
    changed(entry)
    try {
      const { text, model, effort: requestedEffort, imageIds } = message
      const images = await resolveImages(imageIds, entry.images)
      if (!images || (!text && !images.length)) return { status: 'invalid-attachment' }
      const models = model || requestedEffort || images.length
        ? await catalogue(server, entry.modelProvider).catch(() => []) : []
      const modelId = model ?? entry.model
      const effectiveModel = modelId ? models.find((candidate) => candidate.model === modelId)
        : models.find((candidate) => candidate.isDefault)
      if ((model && !effectiveModel) ||
          (requestedEffort && !effectiveModel?.efforts.some(({ value }) => value === requestedEffort)) ||
          (images.length && effectiveModel?.supportsImages === false)) return { status: 'invalid-options' }
      if (server !== connection || !entry.ready || isArchived(entry.id)) return { status: 'unavailable' }
      if (steerId ? entry.activeTurnId !== steerId : entry.running) return { status: 'busy' }
      const inputs = [
        ...(text ? [{ type: 'text', text }] : []),
        ...images.map(({ path }) => ({ type: 'localImage', path }))
      ]
      if (steerId) {
        const result = await server.request('turn/steer', { threadId: entry.id, expectedTurnId: steerId, input: inputs })
        const { turnId } = z.object({ turnId: z.string() }).parse(result)
        for (const image of images) entry.images.delete(image.id)
        return { status: 'sent', turnId }
      }
      const effort = requestedEffort ?? (model ? effectiveModel?.defaultEffort ?? undefined : undefined)
      const { turn } = turnResponse.parse(await server.request('turn/start', { threadId: entry.id, input: inputs, model, effort }))
      if (model) {
        entry.model = model
        entry.effort = effort ?? null
      } else if (effort) {
        entry.effort = effort
      }
      for (const image of images) entry.images.delete(image.id)
      if (server === connection && entry.finishedTurnId !== turn.id && !entry.activeTurnId) {
        entry.running = turn.status === 'inProgress'
        entry.activeTurnId = entry.running ? turn.id : null
        for (const raw of turn.items ?? []) {
          const item = displayItem(raw)
          if (item && !entry.items.has(key(turn.id, item.id))) storeItem(entry, turn.id, item)
        }
      }
      return { status: 'sent', turnId: turn.id }
    } catch (error) {
      if (error instanceof AppServerRejection) return { status: 'rejected' }
      entry.notice = 'Delivery could not be confirmed. Check the chat before sending again.'
      return { status: 'unconfirmed' }
    } finally {
      entry.busy = false
      changed(entry)
      advanceQueue(entry)
    }
  }

  function availableEntry(id: string) {
    const entry = chats.get(id.toLowerCase())
    return connection && entry?.ready && !isArchived(entry.id) ? entry : undefined
  }

  async function action(
    request: Exclude<CodexLiveAction, {
      action: 'create' | 'pick-images' | 'pick-files' | 'preview-file' | 'open-web-link' |
        'review-files' | 'review-patch' | 'review-feedback' | 'checkout-options' | 'pick-checkout' |
        'worktree-info' | 'remove-worktree'
    }>
  ): Promise<CodexLiveReply> {
    if (request.action === 'statuses') {
      const runtime: LiveRuntime[] = []
      for (const entry of chats.values()) {
        if (isArchived(entry.id) || ((!connection || !entry.ready) && !queueNeedsAttention(entry))) continue
        runtime.push({
          id: entry.id, name: entry.name, running: Boolean(connection) && entry.running,
          attention: entry.attention || Boolean(entry.prompts.size) || queueNeedsAttention(entry),
          unread: entry.unread, failed: entry.failed, lastTurnId: entry.finishedTurnId?.slice(0, 512) ?? null,
          signals: [
            ...[...entry.prompts.values()].map((prompt) => prompt.signal),
            ...(entry.waiting && !entry.prompts.size ? [entry.waiting] : []),
            ...(entry.queue && queueNeedsAttention(entry) ? [{ kind: 'queue' as const, key: entry.queue.id, at: entry.queue.at }] : []),
            ...(entry.unread && entry.outcome ? [entry.outcome] : [])
          ]
        })
      }
      return { status: 'statuses', chats: runtime }
    }
    const id = request.id.toLowerCase()
    if (!connect || isArchived(id)) return { status: 'unavailable' }
    try {
      if (request.action === 'open' && !await open(id)) return { status: 'not-found' }
      const entry = chats.get(id)
      if (!entry) return { status: 'not-found' }
      if (request.action === 'read' && request.revision === entry.revision) return { status: 'unchanged' }
      if (request.action === 'open' || request.action === 'read') {
        entry.unread = false
        return { status: 'chat', chat: read(entry) }
      }
      if (request.action === 'edit-queue-start' || request.action === 'edit-queued' || request.action === 'edit-queue-cancel' ||
          request.action === 'cancel-queued' || request.action === 'send-queued') {
        const queue = entry.queue
        if (!queue || queue.id !== request.queueId) return { status: 'conflict' }
        if (queue.state === 'sending') return { status: 'busy' }
        if (request.action === 'cancel-queued') {
          for (const id of queue.message.imageIds ?? []) entry.images.delete(id)
          entry.queue = undefined
        } else if (request.action === 'edit-queue-start') {
          if (queue.state === 'unconfirmed') return { status: 'conflict' }
          queue.editing = true
        } else if (request.action === 'edit-queued' || request.action === 'edit-queue-cancel') {
          if (!queue.editing) return { status: 'conflict' }
          if (queue.state === 'unconfirmed') return { status: 'conflict' }
          if (request.action === 'edit-queued') {
            if (!request.text && !queue.message.imageIds?.length) return { status: 'invalid-message' }
            queue.message.text = request.text
          }
          queue.editing = false
          advanceQueue(entry)
        } else {
          if (queue.state !== 'paused' || queue.editing) return { status: 'conflict' }
          const result = await sendQueued(entry, queue)
          if (result.status === 'sent') return result
          return { status: result.status === 'not-loaded' ? 'not-found' : result.status }
        }
        changed(entry)
        return { status: 'ok' }
      }
      const server = connection
      if (!server || !entry.ready) return { status: 'unavailable' }
      if (request.action === 'queue') {
        if (entry.queue || !entry.running || entry.activeTurnId !== request.turnId) return { status: 'conflict' }
        const { text, imageIds, model, effort } = request
        if (imageIds?.some((id) => !entry.images.has(id))) return { status: 'invalid-attachment' }
        entry.queue = {
          id: randomUUID(), at: new Date().toISOString(), afterTurnId: request.turnId, state: 'queued', editing: false, detail: null,
          message: { text, imageIds, model, effort }
        }
        changed(entry)
        return { status: 'queued' }
      }
      if (request.action === 'models') return { status: 'models', models: await catalogue(server, entry.modelProvider) }
      if (request.action === 'discard-image') {
        if (!entry.queue?.message.imageIds?.includes(request.imageId)) entry.images.delete(request.imageId)
        return { status: 'ok' }
      }
      if (request.action === 'older') {
        if (entry.nextCursor && entry.items.size < maxItems && !entry.busy) {
          entry.busy = true
          try {
            const page = await loadPage(server, entry, entry.nextCursor)
            if (server !== connection) return { status: 'unavailable' }
            applyPage(entry, page, false)
          } finally {
            entry.busy = false
            advanceQueue(entry)
          }
        }
        return { status: 'chat', chat: read(entry) }
      }
      if (request.action === 'send' || request.action === 'steer') {
        const result = await submit(entry, request, request.action === 'steer' ? request.turnId : undefined)
        if (result.status === 'sent') return result
        return { status: result.status === 'not-loaded' ? 'not-found' : result.status }
      }
      if (request.action === 'stop') {
        if (entry.activeTurnId !== request.turnId) return { status: 'busy' }
        pauseQueue(entry, 'The previous turn was stopped.')
        await server.request('turn/interrupt', { threadId: id, turnId: request.turnId })
      } else {
        const prompt = entry.prompts.get(request.requestId)?.prompt
        if (request.action === 'approve' && prompt?.kind === 'approval' && prompt.decisions.includes(request.decision)) {
          server.respond(prompt.id, { decision: request.decision })
        } else if (request.action === 'answer' && prompt?.kind === 'question') {
          if (!prompt.questions.every(({ id, options, isOther }) =>
            Object.hasOwn(request.answers, id) && (isOther || !options?.length || options.some(({ label }) => label === request.answers[id])))) {
            return { status: 'rejected' }
          }
          server.respond(prompt.id, { answers: Object.fromEntries(prompt.questions.map(({ id }) => [id, { answers: [request.answers[id]] }])) })
        } else {
          return { status: 'conflict' }
        }
        entry.prompts.delete(prompt.id)
        changed(entry)
      }
      return { status: 'ok' }
    } catch (error) {
      return { status: error instanceof AppServerRejection ? 'rejected' : 'unavailable' }
    }
  }

  return {
    configured: Boolean(connect),
    connect: getConnection,
    hasActiveTurns: () => Boolean(connection) && [...chats.values()].some((entry) => entry.running || entry.busy),
    async transferMetadata(id: string) {
      if (!connect || isArchived(id)) return null
      const known = chats.get(id)
      const busy = Boolean(known?.running || known?.busy || known?.queue || known?.prompts.size)
      try {
        const server = await getConnection()
        const { thread } = threadResponse.parse(await server.request('thread/read', { threadId: id }))
        if (thread.id !== id) return null
        return {
          title: thread.name ?? known?.name ?? null, cwd: thread.cwd ?? known?.cwd ?? null,
          branch: thread.gitInfo?.branch ?? null, busy: busy || thread.status?.type === 'active'
        }
      } catch {
        return known ? { title: known.name, cwd: known.cwd, branch: null, busy } : null
      }
    },
    async transferHistory(id: string) {
      if (!connect || isArchived(id)) return null
      try {
        const server = await getConnection()
        return await exportTranscript(server, id)
      } catch {
        return null
      }
    },
    reserveIdleWorkspace(id: string) {
      const entry = availableEntry(id)
      if (!entry || entry.running || entry.busy || entry.queue || entry.prompts.size) return null
      entry.busy = true
      return () => { entry.busy = false; changed(entry) }
    },
    action,
    workspaceFor(id: string) {
      return availableEntry(id)?.cwd
    },
    async pickImages(id: string, paths: string[], existing: string[]): Promise<CodexLiveReply> {
      const entry = availableEntry(id)
      if (!entry) return { status: 'unavailable' }
      const retained = [...new Set(existing)].flatMap((id) => entry.images.get(id) ?? [])
      if (retained.length !== new Set(existing).size) return { status: 'invalid-attachment' }
      const staged = await stageImages(paths, retained)
      if (!staged) return { status: 'invalid-attachment' }
      if (availableEntry(id) !== entry) return { status: 'unavailable' }
      const queued = (entry.queue?.message.imageIds ?? []).flatMap((id) => entry.images.get(id) ?? [])
      entry.images = new Map([...queued, ...retained, ...staged].map((image) => [image.id, image]))
      return { status: 'images', images: staged.map(({ id, name }) => ({ id, name })) }
    },
    async pickFiles(id: string, paths: string[]): Promise<CodexLiveReply> {
      const cwd = availableEntry(id)?.cwd
      if (!cwd) return { status: 'unavailable' }
      const files = await workspaceFiles(cwd, paths)
      if (availableEntry(id)?.cwd !== cwd) return { status: 'unavailable' }
      return files ? { status: 'files', files } : { status: 'invalid-path' }
    },
    async create(cwd?: string, link?: (id: string) => WorkItem | null): Promise<CodexLiveReply> {
      if (!connect) return { status: 'unavailable' }
      try {
        const entry = await create(cwd)
        const item = link?.(entry.id)
        if (link && !item) return { status: 'conflict' }
        return { status: 'created', id: entry.id, item: item ?? undefined }
      } catch (error) {
        return { status: error instanceof AppServerRejection ? 'rejected' : 'unavailable' }
      }
    },
    async startLinked(text: string, cwd: string | undefined, link: (id: string) => WorkItem | null): Promise<CodexIngestReply> {
      if (!connect) return { status: 'unavailable' }
      let entry: Entry
      try { entry = await create(cwd) } catch (error) {
        return { status: error instanceof AppServerRejection ? 'rejected' : 'unconfirmed' }
      }
      const item = link(entry.id)
      if (!item) return { status: 'conflict' }
      const result = await submit(entry, { text })
      return { status: 'linked', item, delivery: result.status === 'sent' ? 'sent' : result.status === 'rejected' ? 'rejected' : 'unconfirmed' }
    },
    sendIfOpen(request: { id: string; text: string }) {
      const entry = chats.get(request.id)
      return entry ? submit(entry, { text: request.text }).then((result): CodexSendReply => {
        if (result.status === 'sent') return result
        return { status: result.status === 'invalid-attachment' || result.status === 'invalid-options' ? 'rejected' : result.status }
      }) : undefined
    },
    close() {
      stopped = true
      clearTimeout(reconnect)
      const server = connection
      server?.close()
      chats.clear()
      return server?.terminated
    }
  }
}
