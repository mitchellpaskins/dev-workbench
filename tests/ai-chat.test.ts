import { expect, it, vi } from 'vitest'
import { aiChatArgs, aiChatReply, type AiChatReply } from '../src/shared/ai-chat'
import { ollama } from '../src/main/integrations/ai/ollama'
import { generalChatSessions, type GeneralChatAdapter } from '../src/main/integrations/ai/session'

const model = 'fixture:local'
const create = { action: 'create', provider: 'ollama' } as const
function chat(reply: AiChatReply) {
  if (reply.status !== 'chat') throw new Error('Expected a general chat')
  return reply.chat
}

it('uses a fixed loopback endpoint, filters cloud models and decodes split NDJSON text', async () => {
  const requests: [string, RequestInit | undefined][] = []
  const encoder = new TextEncoder()
  const request: typeof fetch = async (url, options) => {
    requests.push([String(url), options])
    if (String(url).endsWith('/api/tags')) return Response.json({ models: [
      { name: model }, { name: 'fixture:cloud' }, { name: 'fixture:remote', remote_host: 'https://example.test' }
    ] })
    if (String(url).endsWith('/api/show')) return Response.json({ capabilities: ['completion'] })
    const bytes = encoder.encode('{"message":{"role":"assistant","content":"café"},"done":false}\n{"done":true}')
    const split = bytes.indexOf(195) + 1
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, split))
        controller.enqueue(bytes.slice(split))
        controller.close()
      }
    }))
  }
  const provider = ollama(request)
  expect(await provider.models()).toEqual([model])
  const chunks: string[] = []
  const messages = [{ role: 'user' as const, content: 'hello' }]
  await provider.reply({ model, messages, onText: (text) => chunks.push(text), signal: new AbortController().signal })
  expect(chunks.join('')).toBe('café')
  expect(requests.map(([url]) => url)).toEqual([
    'http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/tags',
    'http://127.0.0.1:11434/api/show', 'http://127.0.0.1:11434/api/chat'
  ])
  expect(requests.every(([, init]) => init?.redirect === 'error')).toBe(true)
  expect(JSON.parse(String(requests.at(-1)?.[1]?.body))).toEqual({ model, messages, stream: true, keep_alive: '1m' })
})

it('checks the model manifest before sending conversation text', async () => {
  const urls: string[] = []
  const provider = ollama(async (input) => {
    urls.push(String(input))
    return String(input).endsWith('/api/tags')
      ? Response.json({ models: [{ name: model }] }) : Response.json({ remote_model: 'cloud-alias' })
  })
  await expect(provider.reply({ model, messages: [{ role: 'user', content: 'private prompt' }],
    onText: () => {}, signal: new AbortController().signal })).rejects.toThrow('local model')
  expect(urls).toHaveLength(2)
})

it('isolates chat sessions, honours selected history, and safely interrupts one reply', async () => {
  const input: Parameters<GeneralChatAdapter['reply']>[0][] = []
  const adapter: GeneralChatAdapter = {
    models: async () => [model],
    reply: async (request) => {
      input.push(request)
      request.onText('Fixture reply')
      if (request.messages.at(-1)?.content === 'stop this') {
        await new Promise<void>((resolve) => request.signal.addEventListener('abort', () => resolve(), { once: true }))
      }
    }
  }
  const sessions = generalChatSessions({ ollama: adapter })
  const first = chat(await sessions.command(create))
  const second = chat(await sessions.command(create))
  const send = (id: string, prompt: string, includeHistory: boolean) => sessions.command({ action: 'send', id, model, prompt, includeHistory })
  const read = async (id: string) => chat(await sessions.command({ action: 'read', id }))
  const started = chat(aiChatReply.parse(await send(first.id, 'first prompt', true)))
  expect(started.running).toBe(true)
  await vi.waitFor(async () => expect((await read(first.id)).turns[0].status).toBe('complete'))
  await send(first.id, 'follow-up', true)
  await read(first.id)
  expect(input[1].messages).toEqual([
    { role: 'user', content: 'first prompt' }, { role: 'assistant', content: 'Fixture reply' }, { role: 'user', content: 'follow-up' }
  ])
  const blocked = chat(await send(first.id, 'stop this', false))
  expect(input[2].messages).toEqual([{ role: 'user', content: 'stop this' }])
  expect((await send(first.id, 'overlap', true)).status).toBe('error')
  await send(second.id, 'other chat prompt', true)
  expect(input[3].messages).toEqual([{ role: 'user', content: 'other chat prompt' }])
  await sessions.command({ action: 'stop', id: first.id, turnId: blocked.turns.at(-1)!.id })
  await vi.waitFor(async () => expect((await read(first.id)).turns.at(-1)?.status).toBe('stopped'))
  await send(first.id, 'continue', true)
  expect(input[4].messages.map(({ content }) => content)).not.toContain('stop this')
  expect(aiChatArgs.safeParse([{ action: 'send', id: second.id, model, prompt: 'test', includeHistory: true, path: '/a' }]).success).toBe(false)
  sessions.close()
  expect(await sessions.command({ action: 'list' })).toEqual({ status: 'list', chats: [] })
})
