import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

const apiBase = 'https://app.asana.com/api/1.0/'
const pageInfo = z.object({ offset: z.string().min(1) })

export class AsanaError extends Error {
  constructor(message: string, readonly status?: number) { super(message) }
}

function retryAt(header: string | null) {
  const now = Date.now()
  if (header && /^\d+$/.test(header)) {
    const seconds = Number(header)
    return now + (Number.isSafeInteger(seconds) && seconds < 31536000 ? Math.max(1, seconds) * 1000 : 60_000)
  }
  const parsed = header ? Date.parse(header) : NaN
  return Number.isFinite(parsed) ? Math.max(now + 1000, parsed) : now + 60_000
}

function failure(status: number, writing: boolean) {
  if (status === 401) return 'Asana did not accept your token. Reconnect with a valid token.'
  if (status === 403) return 'Asana denied this action. Check your access or workspace policy.'
  if (status === 404) return 'Asana could not find this record. It may have been removed or access may have changed.'
  if (status >= 500 && writing) return 'Asana did not confirm the change. Check the task in Asana before retrying.'
  if (status >= 500) return 'Asana is temporarily unavailable. Try again later.'
  return 'Asana rejected the request. Check the current task and try again.'
}

export function asanaHttp(fetchRequest: typeof fetch = fetch) {
  let pausedUntil = 0
  function waiting() {
    return new AsanaError('Asana rate limited requests. Try again after ' +
      new Date(pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.', 429)
  }

  function using(token: string, signal?: AbortSignal) {
    async function request<T>(path: string, schema: z.ZodType<T>, query: Record<string, string> = {},
      write?: { method: 'PUT' | 'POST'; data: Record<string, unknown> }): Promise<T> {
      const url = new URL(path, apiBase)
      if (url.origin !== 'https://app.asana.com' || !url.pathname.startsWith('/api/1.0/')) {
        throw new AsanaError('Invalid Asana API endpoint.')
      }
      url.search = new URLSearchParams(query).toString()
      const attempts = write ? 1 : 3
      for (let count = 0; count < attempts; count++) {
        signal?.throwIfAborted()
        if (Date.now() < pausedUntil) throw waiting()
        let response: Response
        try {
          const timeout = AbortSignal.timeout(12_000)
          response = await fetchRequest(url, {
            method: write?.method ?? 'GET', redirect: 'error',
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            headers: {
              Accept: 'application/json', Authorization: 'Bearer ' + token,
              ...(write && { 'Content-Type': 'application/json' })
            },
            ...(write && { body: JSON.stringify({ data: write.data }) })
          })
        } catch {
          signal?.throwIfAborted()
          if (count + 1 < attempts) {
            await delay(250 * 2 ** count, undefined, { signal })
            continue
          }
          throw new AsanaError(write
            ? 'The connection ended before Asana confirmed the change. Check the task before retrying.'
            : 'Could not reach Asana. Check your connection and try again.')
        }

        if (!response.ok) {
          await response.body?.cancel().catch(() => {})
          if (response.status === 429) {
            pausedUntil = retryAt(response.headers.get('retry-after'))
            throw waiting()
          }
          if (response.status >= 500 && count + 1 < attempts) {
            await delay(250 * 2 ** count, undefined, { signal })
            continue
          }
          throw new AsanaError(failure(response.status, Boolean(write)), response.status)
        }
        if (response.status === 204) return schema.parse({})
        try {
          return schema.parse(await response.json())
        } catch {
          throw new AsanaError(write
            ? 'Asana returned an unreadable confirmation. Check the task before retrying.'
            : 'Asana returned a response Workbench could not read.')
        }
      }
      throw new AsanaError('Could not reach Asana.')
    }

    return {
      async one<T>(path: string, schema: z.ZodType<T>, query?: Record<string, string>) {
        return (await request(path, z.object({ data: schema }), query)).data
      },
      async all<T>(path: string, schema: z.ZodType<T>, query: Record<string, string> = {}): Promise<T[]> {
        const shape = z.object({ data: z.array(schema), next_page: pageInfo.nullish() })
        const entries: T[] = []
        const cursors = new Set<string>()
        let offset: string | undefined
        do {
          const page = await request(path, shape, { ...query, limit: '100', ...(offset && { offset }) })
          entries.push(...page.data)
          offset = page.next_page?.offset
          if (offset) {
            if (cursors.has(offset)) throw new AsanaError('Asana repeated a pagination cursor. The previous cache is still available.')
            cursors.add(offset)
          }
        } while (offset)
        return entries
      },
      async write(path: string, method: 'PUT' | 'POST', data: Record<string, unknown>) {
        await request(path, z.object({}), {}, { method, data })
      }
    }
  }
  return { using, paused: () => Date.now() < pausedUntil }
}

export type AsanaHttp = ReturnType<typeof asanaHttp>
