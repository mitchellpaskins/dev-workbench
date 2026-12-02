import { constants } from 'node:fs'
import { open, readdir, realpath } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { z } from 'zod'
import { compareResults, type CodexTurnResult, type SavedCodexActivity } from '../../../shared/codex-tracking.ts'
import { codexConversation, type CodexConversation, type CodexHistory } from '../../../shared/domain.ts'

const maxSessions = 240
const maxHeader = 96 * 1024
const maxHistory = 1024 * 1024
const maxMessages = 80
const filename = /^rollout-.*-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.jsonl$/i

const header = z.object({
  type: z.literal('session_meta'),
  payload: z.object({
    id: z.uuid(), cwd: z.string(),
    source: z.unknown().optional(),
    git: z.object({
      branch: z.string().nullish(),
      commit_hash: z.string().nullish(),
      repository_url: z.string().nullish()
    }).nullish()
  })
})
const guardianSource = z.object({ subagent: z.object({ other: z.literal('guardian') }) })
const titleRecord = z.object({ id: z.uuid(), thread_name: z.string().nullish() })
const eventType = z.object({ type: z.literal('event_msg'), payload: z.object({ type: z.string() }) })
const turnEvent = z.object({
  type: z.literal('event_msg'), timestamp: z.iso.datetime(), ordinal: z.int().nonnegative().optional(),
  payload: z.object({
    type: z.enum(['task_started', 'task_complete', 'turn_aborted']),
    turn_id: z.uuid(), root_turn_id: z.uuid().nullish(), error: z.object({}).nullish()
  })
})
const messageEvent = z.object({
  type: z.literal('event_msg'),
  timestamp: z.iso.datetime(),
  payload: z.object({
    type: z.literal('item_completed'),
    item: z.object({
      type: z.enum(['UserMessage', 'AgentMessage']),
      id: z.string(),
      content: z.array(z.object({ type: z.string().optional(), text: z.string().optional() }))
    })
  })
})

function json(line: string): unknown {
  try { return JSON.parse(line) as unknown } catch { return undefined }
}

function rollback(record: unknown) {
  const event = eventType.safeParse(record)
  return event.success && ['thread_rolled_back', 'thread_reverted'].includes(event.data.payload.type)
}

function recordedActivity(lines: string[], updatedAt: string | null): SavedCodexActivity {
  let latest: CodexTurnResult | null = null
  let pending: string | null = null
  for (const line of lines) {
    if (!/task_started|task_complete|turn_aborted|thread_rolled_back|thread_reverted/.test(line)) continue
    const record = json(line)
    if (rollback(record)) {
      latest = null
      pending = null
      continue
    }
    const event = turnEvent.safeParse(record)
    if (!event.success) continue
    const { payload, timestamp, ordinal } = event.data
    if (payload.root_turn_id && payload.root_turn_id !== payload.turn_id) continue
    if (payload.type === 'task_started') {
      pending = payload.turn_id
      continue
    }
    if (pending === payload.turn_id) pending = null
    const result: CodexTurnResult = {
      turnId: payload.turn_id, recordedAt: timestamp, ordinal,
      outcome: payload.type === 'turn_aborted' ? 'interrupted' : payload.error ? 'failed' : 'finished'
    }
    if (!latest || compareResults(result, latest) >= 0) latest = result
  }
  return { result: latest, pendingActivityAt: pending ? updatedAt : null }
}

async function entries(path: string) {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

async function recentFiles(root: string) {
  const sessions = join(root, 'sessions')
  if ((await realpath(sessions).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return sessions
    throw error
  })) !== sessions) return []

  const paths: { path: string; id: string }[] = []
  async function visit(path: string, depth: number) {
    const children = (await entries(path)).sort((a, b) => b.name.localeCompare(a.name))
    for (const child of children) {
      if (paths.length >= maxSessions) break
      if (depth < 3) {
        const date = depth === 0 ? /^\d{4}$/ : /^\d{2}$/
        if (child.isDirectory() && date.test(child.name)) await visit(join(path, child.name), depth + 1)
      } else if (child.isFile()) {
        const id = filename.exec(child.name)?.[1].toLowerCase()
        if (id) paths.push({ id, path: join(path, child.name) })
      }
    }
  }
  await visit(sessions, 0)
  return paths
}

function datedFolders(id: string) {
  if (id[14] !== '7') return []
  const time = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16)
  return [-1, 0, 1].map((offset) => {
    const date = new Date(time + offset * 86_400_000)
    const pad = (part: number) => String(part).padStart(2, '0')
    return join(String(date.getFullYear()), pad(date.getMonth() + 1), pad(date.getDate()))
  })
}

async function targetedFiles(root: string, ids: string[]) {
  const wanted = new Set(ids.map((id) => id.toLowerCase()))
  const found = new Map<string, { path: string; id: string }>()
  const folders = new Set([...wanted].flatMap(datedFolders).map((part) => join(root, 'sessions', part)))

  async function inspect(folder: string) {
    const resolved = await realpath(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (resolved !== folder) return
    for (const file of await entries(folder)) {
      if (!file.isFile()) continue
      const id = filename.exec(file.name)?.[1].toLowerCase()
      if (id && wanted.has(id) && !found.has(id)) found.set(id, { id, path: join(folder, file.name) })
    }
  }

  for (const folder of folders) await inspect(folder)
  if (found.size < wanted.size) {
    for (const file of await recentFiles(root)) {
      if (wanted.has(file.id) && !found.has(file.id)) found.set(file.id, file)
    }
  }
  if (found.size < wanted.size) await inspect(join(root, 'archived_sessions'))
  return [...found.values()]
}

async function readWindow(root: string, path: string, limit: number, tail = false) {
  try {
    const resolved = await realpath(path)
    const fromRoot = relative(root, resolved)
    if (resolved !== path || !fromRoot || fromRoot.startsWith('..') || isAbsolute(fromRoot)) return null
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stats = await file.stat()
      if (!stats.isFile()) return null
      const start = tail ? Math.max(0, stats.size - limit) : 0
      const length = Math.min(stats.size, limit)
      const bytes = Buffer.alloc(length)
      let offset = 0
      while (offset < length) {
        const chunk = tail ? length - offset : Math.min(8192, length - offset)
        const { bytesRead } = await file.read(bytes, offset, chunk, start + offset)
        if (bytesRead === 0) break
        offset += bytesRead
        if (!tail && bytes.subarray(offset - bytesRead, offset).includes(10)) break
      }
      const text = bytes.toString('utf8', 0, offset)
      const end = text.lastIndexOf('\n')
      const beginning = start > 0 ? text.indexOf('\n') + 1 : 0
      return {
        lines: end >= beginning ? text.slice(beginning, end).split('\n') : [],
        partial: start > 0 || offset < length || end < text.length - 1,
        updatedAt: stats.mtime.toISOString(),
        stamp: [stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(':')
      }
    } finally {
      await file.close()
    }
  } catch (error) {
    if (['ENOENT', 'ELOOP', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
    throw error
  }
}

function safeRemote(remote?: string | null) {
  if (!remote) return null
  if (remote.startsWith('git@') && !/[?#\s]/.test(remote)) return remote
  try {
    const url = new URL(remote)
    if (!['http:', 'https:', 'ssh:', 'git:'].includes(url.protocol)) return null
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

async function readHeader(root: string, file: { path: string; id: string }) {
  const head = await readWindow(root, file.path, maxHeader)
  if (!head) return null
  const decoded = header.safeParse(json(head.lines[0] ?? ''))
  return decoded.success && decoded.data.payload.id.toLowerCase() === file.id
    ? { meta: decoded.data.payload, updatedAt: head.updatedAt, stamp: head.stamp }
    : null
}

export function localCodexFiles(home: string) {
  async function rootPath() {
    return realpath(home).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
  }

  const cachedActivity = new Map<string, { path: string; stamp: string; value: SavedCodexActivity }>()

  async function activity(ids: string[]) {
    const out = new Map<string, SavedCodexActivity>()
    if (!ids.length) return out
    const root = await rootPath()
    if (!root) return out
    const paths = await targetedFiles(root, ids)
    for (const file of paths) {
      const head = await readHeader(root, file)
      if (!head || guardianSource.safeParse(head.meta.source).success) continue
      const cached = cachedActivity.get(file.id)
      if (cached?.path === file.path && cached.stamp === head.stamp) {
        out.set(file.id, cached.value)
        continue
      }
      const tail = await readWindow(root, file.path, maxHistory, true)
      if (!tail) continue
      const active = file.path.startsWith(join(root, 'sessions') + sep)
      const value = recordedActivity(tail.lines, active ? tail.updatedAt : null)
      if (cachedActivity.size >= maxSessions && !cached) {
        const oldest = cachedActivity.keys().next().value
        if (oldest !== undefined) cachedActivity.delete(oldest)
      }
      cachedActivity.set(file.id, { path: file.path, stamp: tail.stamp, value })
      out.set(file.id, value)
    }
    return out
  }

  return {
    async list(): Promise<CodexConversation[]> {
      const root = await rootPath()
      if (!root) return []
      const paths = await recentFiles(root)
      const titles = new Map<string, string | null>()
      if (paths.length) {
        const index = await readWindow(root, join(root, 'session_index.jsonl'), 512 * 1024, true)
        for (const line of index?.lines ?? []) {
          const row = titleRecord.safeParse(json(line))
          if (row.success) titles.set(row.data.id.toLowerCase(), row.data.thread_name?.trim() || null)
        }
      }

      const conversations = new Map<string, CodexConversation>()
      for (let offset = 0; offset < paths.length; offset += 16) {
        const candidates = await Promise.all(paths.slice(offset, offset + 16).map(async (file) => {
          const stored = await readHeader(root, file)
          if (!stored) return null
          const { meta, updatedAt } = stored
          if (guardianSource.safeParse(meta.source).success) return null
          return codexConversation.parse({
            ref: { scope: 'local', id: file.id },
            title: titles.get(file.id) ?? null,
            cwd: meta.cwd || null,
            git: meta.git ? {
              branch: meta.git.branch ?? null, sha: meta.git.commit_hash ?? null,
              originUrl: safeRemote(meta.git.repository_url)
            } : null,
            updatedAt,
            execution: { status: 'unknown', evidence: 'unavailable' }
          })
        }))
        for (const candidate of candidates) {
          if (candidate && !conversations.has(candidate.ref.id)) conversations.set(candidate.ref.id, candidate)
        }
      }
      return [...conversations.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },

    async results(ids: string[]) {
      return new Map([...(await activity(ids))].map(([id, entry]) => [id, entry.result]))
    },

    activity,

    async session(id: string) {
      const root = await rootPath()
      if (!root) return null
      const [file] = await targetedFiles(root, [id])
      const header = file && await readHeader(root, file)
      if (!header || guardianSource.safeParse(header.meta.source).success) return null
      return { cwd: header.meta.cwd || null, branch: header.meta.git?.branch ?? null }
    },

    async history(id: string): Promise<CodexHistory | null> {
      const root = await rootPath()
      if (!root) return null
      const [file] = await targetedFiles(root, [id])
      if (!file || !await readHeader(root, file)) return null
      const tail = await readWindow(root, file.path, maxHistory, true)
      if (!tail) return null
      const messages = new Map<string, CodexHistory['messages'][number]>()
      for (const line of tail.lines) {
        const raw = json(line)
        if (rollback(raw)) return null
        const decoded = messageEvent.safeParse(raw)
        if (!decoded.success) continue
        const { timestamp, payload: { item } } = decoded.data
        const text = item.content.filter((part) => part.type === undefined || part.type?.toLowerCase() === 'text')
          .map((part) => part.text ?? '').join('\n').trim()
        if (text) messages.set(item.type + ':' + item.id, {
          timestamp, text, role: item.type === 'UserMessage' ? 'user' : 'assistant'
        })
      }
      return { messages: [...messages.values()].slice(-maxMessages), partial: tail.partial || messages.size > maxMessages }
    }
  }
}
