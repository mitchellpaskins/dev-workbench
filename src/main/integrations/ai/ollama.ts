import { z } from 'zod'
import { maxGeneralReply } from '../../../shared/ai-chat'
import { ChatProviderError, type GeneralChatAdapter } from './session'

const origin = 'http://127.0.0.1:11434'
const tags = z.object({ models: z.array(z.object({
  name: z.string().min(1).max(256), remote_host: z.string().nullish(), remote_model: z.string().nullish()
})) })
const details = z.object({
  remote_host: z.string().nullish(), remote_model: z.string().nullish(),
  capabilities: z.array(z.string()).optional()
})
const delta = z.object({
  done: z.boolean().optional(),
  message: z.object({ role: z.literal('assistant'), content: z.string() }).optional(),
  error: z.string().optional()
})

function isLocalName(name: string) {
  const terminal = name.split('/').at(-1)?.toLowerCase() ?? ''
  return terminal !== 'cloud' && !/(?:-cloud|:cloud)$/.test(terminal)
}

export function ollama(request = fetch): GeneralChatAdapter {
  async function call(path: '/api/tags' | '/api/show' | '/api/chat', signal: AbortSignal, body?: string) {
    let response: Response
    try {
      response = await request(origin + path, {
        method: body ? 'POST' : 'GET', signal, body, redirect: 'error',
        headers: body ? { 'Content-Type': 'application/json' } : undefined
      })
    } catch (error) {
      if (signal.aborted) throw error
      throw new ChatProviderError('Could not reach Ollama on this computer. Start Ollama and try again.')
    }
    if (!response.ok) {
      throw new ChatProviderError(response.status === 404
        ? 'This Ollama model is no longer available. Refresh models and try again.'
        : 'Ollama could not complete the request. Check the model and try again.')
    }
    return response
  }

  async function models(signal = AbortSignal.timeout(5000)) {
    const result = tags.parse(await (await call('/api/tags', signal)).json())
    return [...new Set(result.models.filter((item) => !item.remote_host && !item.remote_model && isLocalName(item.name))
      .map(({ name }) => name))].sort((a, b) => a.localeCompare(b)).slice(0, 256)
  }

  return {
    models,
    async reply({ model, messages, signal, onText }) {
      const discovery = AbortSignal.any([signal, AbortSignal.timeout(12_000)])
      if (!(await models(discovery)).includes(model)) {
        throw new ChatProviderError('Choose an installed local Ollama model and try again.')
      }
      const info = details.parse(await (await call('/api/show', discovery, JSON.stringify({ model }))).json())
      if (info.remote_host || info.remote_model || info.capabilities && !info.capabilities.includes('completion')) {
        throw new ChatProviderError('Choose a local model that supports text chat.')
      }
      const response = await call('/api/chat', signal, JSON.stringify({ model, messages, stream: true, keep_alive: '1m' }))
      if (!response.body) throw new ChatProviderError('Ollama returned an empty response.')
      const decoder = new TextDecoder()
      let buffer = ''
      let done = false
      let size = 0
      function receive(line: string) {
        if (!line.trim() || done) return
        const message = delta.parse(JSON.parse(line))
        if (message.error) throw new ChatProviderError('Ollama stopped before finishing the response.')
        if (message.message?.content) {
          size += message.message.content.length
          if (size > maxGeneralReply) throw new ChatProviderError('The reply reached the Workbench display limit.')
          onText(message.message.content)
        }
        done = message.done === true
      }
      const reader = response.body.getReader()
      try {
        while (!done) {
          const result = await reader.read()
          if (result.done) {
            receive(buffer + decoder.decode())
            break
          }
          const lines = (buffer + decoder.decode(result.value, { stream: true })).split('\n')
          buffer = lines.pop() ?? ''
          if (buffer.length > maxGeneralReply || lines.some((line) => line.length > maxGeneralReply)) {
            throw new ChatProviderError('Ollama returned a response chunk that was too large.')
          }
          lines.forEach(receive)
        }
      } finally {
        void reader.cancel().catch(() => {})
      }
      if (!done || size === 0) throw new ChatProviderError('Ollama ended the stream before returning a complete reply.')
    }
  }
}
