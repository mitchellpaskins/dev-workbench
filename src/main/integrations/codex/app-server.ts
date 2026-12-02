import { spawn } from 'node:child_process'
import { z } from 'zod'

const rpcResponse = z.object({
  id: z.number(), method: z.never().optional(), result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional()
}).refine((value) => Boolean(value.error) || Object.hasOwn(value, 'result'))
const rpcId = z.union([z.string(), z.number()])
const rpcEvent = z.object({ method: z.string(), params: z.unknown(), id: rpcId.optional() })
const requestTimeout = 5000
const frameLimit = 4 * 1024 * 1024
type EventHandler = (event: z.infer<typeof rpcEvent>) => void
type Transport = {
  write: (data: string) => void
  close: () => void
  listen: (receive: (data: string) => void, disconnect: () => void) => void
  terminated?: Promise<void>
}
export type AppServerConnector = (onEvent: EventHandler, onClose: () => void) => Promise<AppServerConnection>
export type AppServerConnection = Awaited<ReturnType<typeof initializeAppServer>>

export class AppServerRejection extends Error {}

export function localAppServerUrl(endpoint: string | undefined) {
  if (!endpoint) return null
  try {
    const url = new URL(endpoint)
    return url.protocol === 'ws:' && ['127.0.0.1', '[::1]'].includes(url.hostname) && Boolean(url.port) &&
      url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash ? url.href : null
  } catch {
    return null
  }
}

export async function connectAppServer(
  url: string,
  onEvent?: EventHandler,
  onClose?: () => void
) {
  const socket = new WebSocket(url)
  await new Promise<void>((resolve, reject) => {
    const controller = new AbortController()
    const { signal } = controller
    const deadline = setTimeout(fail, requestTimeout)
    function clear() {
      clearTimeout(deadline)
      controller.abort()
    }
    function fail() {
      clear()
      socket.close()
      reject(new Error('Codex App Server connection failed'))
    }
    socket.addEventListener('open', () => { clear(); resolve() }, { signal })
    socket.addEventListener('error', fail, { signal })
    socket.addEventListener('close', fail, { signal })
  })

  return initializeAppServer({
    write(data) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('Codex App Server disconnected')
      socket.send(data)
    },
    close: () => socket.close(),
    listen(receive, disconnect) {
      socket.addEventListener('close', disconnect)
      socket.addEventListener('error', disconnect)
      socket.addEventListener('message', ({ data }) => {
        if (typeof data === 'string') receive(data)
      })
    }
  }, onEvent, onClose)
}

export function connectOwnedAppServer(
  binary: string, home: string, cwd: string, onEvent: EventHandler, onClose: () => void
) {
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: home }
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[key]
  const child = spawn(binary, ['app-server', '--listen', 'stdio://', '-c', 'cli_auth_credentials_store="keyring"'], {
    cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true
  })
  const terminated = new Promise<void>((resolve) => child.once('close', () => resolve()))
  return initializeAppServer({
    terminated,
    write(data) {
      if (!child.stdin.writable || child.stdin.destroyed) throw new Error('Codex App Server disconnected')
      child.stdin.write(data + '\n')
    },
    close() {
      child.stdin.end()
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill()
      const deadline = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, 2000)
      deadline.unref()
      void terminated.then(() => clearTimeout(deadline))
    },
    listen(receive, disconnect) {
      let partial = ''
      child.on('error', disconnect)
      child.on('close', disconnect)
      child.stdin.on('error', disconnect)
      child.stdout.on('error', disconnect)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        const lines = (partial + chunk).split('\n')
        partial = lines.pop() ?? ''
        if (partial.length > frameLimit) {
          disconnect()
          return
        }
        for (const line of lines) receive(line)
      })
    }
  }, onEvent, onClose)
}

async function initializeAppServer(transport: Transport, onEvent?: EventHandler, onClose?: () => void) {
  let nextId = 0
  const pending = new Map<number, { finish: (error?: Error, result?: unknown) => void }>()
  let closed = false
  const disconnected = () => {
    if (closed) return
    closed = true
    for (const request of pending.values()) request.finish(new Error('Codex App Server disconnected'))
    transport.close()
    onClose?.()
  }
  transport.listen((data) => {
    if (closed || data.length > frameLimit) return
    let raw: unknown
    try { raw = JSON.parse(data) } catch { return }
    const response = rpcResponse.safeParse(raw)
    if (response.success) {
      const { id, error, result } = response.data
      pending.get(id)?.finish(error && new AppServerRejection('Codex App Server rejected the request'), result)
    } else if (onEvent) {
      const notification = rpcEvent.safeParse(raw)
      if (notification.success) onEvent(notification.data)
    }
  }, disconnected)

  function write(message: object) {
    if (closed) throw new Error('Codex App Server disconnected')
    transport.write(JSON.stringify(message))
  }

  function request(method: string, params?: object) {
    return new Promise<unknown>((resolve, reject) => {
      const id = ++nextId
      const timeout = setTimeout(() => finish(new Error('Codex App Server request timed out')), requestTimeout)
      function finish(error?: Error, result?: unknown) {
        pending.delete(id)
        clearTimeout(timeout)
        if (error) reject(error)
        else resolve(result)
      }
      pending.set(id, { finish })
      try {
        write({ id, method, params })
      } catch {
        finish(new Error('Could not write to Codex App Server'))
      }
    })
  }
  const close = disconnected

  try {
    await request('initialize', { clientInfo: { name: 'workbench', version: '0.1.0' } })
    write({ method: 'initialized' })
    return {
      request, close, terminated: transport.terminated,
      respond: (id: z.infer<typeof rpcId>, result: object) => write({ id, result }),
      unsupported: (id: z.infer<typeof rpcId>) => write({ id, error: { code: -32601, message: 'Unsupported request' } })
    }
  } catch (error) {
    close()
    throw error
  }
}
