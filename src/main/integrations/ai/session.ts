import { randomUUID } from 'node:crypto'
import {
  chatProviders, maxGeneralChats, maxGeneralTurns,
  type AiChatAction, type AiChatReply, type GeneralChat, type GeneralProvider, type GeneralTurn
} from '../../../shared/ai-chat'

type Message = { role: 'user' | 'assistant'; content: string }
export interface GeneralChatAdapter {
  models(): Promise<string[]>
  reply(input: {
    model: string; messages: Message[]; signal: AbortSignal; onText: (chunk: string) => void
  }): Promise<void>
}
export class ChatProviderError extends Error {}

const error = (message: string): AiChatReply => ({ status: 'error', message })

export async function unavailableAiChat(request: AiChatAction): Promise<AiChatReply> {
  return request.action === 'list' ? { status: 'list', chats: [] } : error('General chats are unavailable in this workspace.')
}

function completedContext(turns: GeneralTurn[]): Message[] {
  const recent: Message[] = []
  let length = 0
  for (const turn of turns.slice().reverse()) {
    if (turn.status !== 'complete') continue
    length += turn.prompt.length + turn.text.length
    if (length > 48_000) break
    recent.unshift({ role: 'user', content: turn.prompt }, { role: 'assistant', content: turn.text })
  }
  return recent
}

export function generalChatSessions(adapters: Record<GeneralProvider, GeneralChatAdapter>) {
  const chats = new Map<string, GeneralChat>()
  const running = new Map<string, AbortController>()
  let closed = false

  function view(chat: GeneralChat): AiChatReply {
    return { status: 'chat', chat: structuredClone(chat) }
  }

  async function execute(chat: GeneralChat, turn: GeneralTurn, messages: Message[], controller: AbortController) {
    const timeout = AbortSignal.timeout(300_000)
    const signal = AbortSignal.any([controller.signal, timeout])
    try {
      await adapters[chat.provider].reply({
        model: turn.model, messages, signal,
        onText: (chunk) => { if (!signal.aborted) turn.text += chunk }
      })
      signal.throwIfAborted()
      turn.status = 'complete'
    } catch (cause) {
      turn.status = controller.signal.aborted ? 'stopped' : 'failed'
      turn.error = controller.signal.aborted ? null : timeout.aborted ? 'Ollama took too long to reply. Try again.'
        : cause instanceof ChatProviderError ? cause.message : 'Ollama returned an unreadable or incomplete response.'
    } finally {
      running.delete(chat.id)
      chat.running = false
    }
  }

  async function command(input: AiChatAction): Promise<AiChatReply> {
    if (closed) return unavailableAiChat(input)
    if (input.action === 'list') {
      return { status: 'list', chats: [...chats.values()].reverse().map(({ id, provider, title, model, running }) =>
        ({ id, provider, title, model, running })) }
    }
    if (input.action === 'models') {
      try {
        return { status: 'models', models: await adapters[input.provider].models() }
      } catch (cause) {
        return error(cause instanceof ChatProviderError ? cause.message : 'Could not read Ollama models. Check that Ollama is running.')
      }
    }
    if (input.action === 'create') {
      if (chats.size >= maxGeneralChats) return error('Remove a general chat before opening another.')
      const chat: GeneralChat = {
        id: randomUUID(), provider: input.provider, title: 'New ' + chatProviders[input.provider].label + ' chat',
        model: null, running: false, turns: []
      }
      chats.set(chat.id, chat)
      return view(chat)
    }

    const chat = chats.get(input.id)
    if (!chat) return error('This general chat is no longer in the current session.')
    if (input.action === 'read') return view(chat)
    if (input.action === 'remove') {
      if (chat.running) return error('Stop the current reply before removing the chat.')
      chats.delete(chat.id)
      return { status: 'removed' }
    }
    if (input.action === 'stop') {
      if (chat.turns.at(-1)?.id === input.turnId) running.get(chat.id)?.abort()
      return view(chat)
    }
    if (chat.running) return error('Wait for the current response or stop it first.')
    if (chat.turns.length >= maxGeneralTurns) return error('This chat has reached its session limit. Start another chat to continue.')
    if (running.size >= 2) return error('Two chats are already generating replies. Wait for one to finish before sending another.')

    const messages = input.includeHistory ? completedContext(chat.turns) : []
    messages.push({ role: 'user', content: input.prompt })
    if (!chat.turns.length) chat.title = input.prompt.replace(/\s+/g, ' ').slice(0, 90)
    const turn: GeneralTurn = {
      id: randomUUID(), prompt: input.prompt, model: input.model, text: '', status: 'running', error: null
    }
    chat.turns.push(turn)
    chat.model = input.model
    chat.running = true
    const controller = new AbortController()
    running.set(chat.id, controller)
    void execute(chat, turn, messages, controller)
    return view(chat)
  }

  return { command, close: () => {
    closed = true
    for (const controller of running.values()) controller.abort()
    chats.clear()
  } }
}
