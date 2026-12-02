import { z } from 'zod'
import type { AppServerConnection } from './app-server.ts'
import { displayItem } from './live-items.ts'

const itemLimit = 160_000
const transcriptLimit = 4 * 1024 * 1024
const maxPages = 160
const cursor = z.string().nullish()
const itemPage = z.object({ data: z.array(z.object({ item: z.unknown() })), nextCursor: cursor })
const turnPage = z.object({ data: z.array(z.object({ items: z.array(z.unknown()) })), nextCursor: cursor })

export type TransferHistory = { sections: string[]; partial: boolean }

async function collect(load: (cursor: string | undefined) => Promise<{ items: unknown[]; cursor?: string | null }>): Promise<TransferHistory> {
  const sections: string[] = []
  const cursors = new Set<string>()
  let next: string | undefined
  let size = 0
  let partial = false
  for (let page = 0; page < maxPages; page++) {
    let result: Awaited<ReturnType<typeof load>>
    try {
      result = await load(next)
    } catch (error) {
      if (!page) throw error
      return { sections: sections.reverse(), partial: true }
    }
    for (const raw of result.items) {
      const item = displayItem(raw, itemLimit)
      if (!item?.text && !item?.images?.length) continue
      if (item.text.length >= itemLimit || item.text.endsWith('[Output truncated]')) partial = true
      const images = item.images?.length ? '\n\nImages referenced: ' + item.images.join(', ') : ''
      const section = '### ' + item.title + '\n\n' + item.text + images
      size += Buffer.byteLength(section)
      if (size > transcriptLimit) return { sections: sections.reverse(), partial: true }
      sections.push(section)
    }
    if (!result.cursor) return { sections: sections.reverse(), partial }
    if (cursors.has(result.cursor)) break
    next = result.cursor
    cursors.add(next)
  }
  return { sections: sections.reverse(), partial: true }
}

export async function exportTranscript(server: AppServerConnection, id: string) {
  try {
    const history = await collect(async (cursor) => {
      const page = itemPage.parse(await server.request('thread/items/list', {
        threadId: id, sortDirection: 'desc', limit: 24, cursor
      }))
      return { items: page.data.map(({ item }) => item), cursor: page.nextCursor }
    })
    if (history.sections.length || history.partial) return history
  } catch {
    // Some local App Server versions only expose item data in the turn pages.
  }
  return collect(async (cursor) => {
    const page = turnPage.parse(await server.request('thread/turns/list', {
      threadId: id, sortDirection: 'desc', itemsView: 'full', limit: 2, cursor
    }))
    return { items: page.data.flatMap(({ items }) => [...items].reverse()), cursor: page.nextCursor }
  })
}
