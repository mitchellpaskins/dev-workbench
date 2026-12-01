import { z } from 'zod'

const rpcResponse = z.object({
  id: z.number(), method: z.never().optional(), result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional()
}).refine((value) => Boolean(value.error) || Object.hasOwn(value, 'result'))
const rpcEvent = z.object({ method: z.string(), params: z.unknown() })
const requestTimeout = 5000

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

export async function connectAppServer(url: string, onEvent?: (event: z.infer<typeof rpcEvent>) => void) {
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

  let nextId = 0
  const pending = new Map<number, { finish: (error?: Error, result?: unknown) => void }>()
  const disconnected = () => {
    for (const request of pending.values()) request.finish(new Error('Codex App Server disconnected'))
  }
  socket.addEventListener('close', disconnected)
  socket.addEventListener('error', disconnected)
  socket.addEventListener('message', ({ data }) => {
    if (typeof data !== 'string' || data.length > 4 * 1024 * 1024) return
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
  })

  function notify(method: string, params?: object) {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Codex App Server disconnected')
    socket.send(JSON.stringify({ method, params }))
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
        if (socket.readyState !== WebSocket.OPEN) throw new Error('Codex App Server disconnected')
        socket.send(JSON.stringify({ id, method, params }))
      } catch {
        finish(new Error('Could not write to Codex App Server'))
      }
    })
  }
  const close = () => { disconnected(); socket.close() }

  try {
    await request('initialize', { clientInfo: { name: 'workbench', version: '0.1.0' } })
    notify('initialized')
    return { request, close }
  } catch (error) {
    close()
    throw error
  }
}
