import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  chatProviders, maxGeneralPrompt, maxGeneralTurns,
  type AiChatAction, type GeneralChatSummary, type GeneralProvider
} from '../../../shared/ai-chat'
import { useNavigation } from '../../navigation'
import { sendChatOnEnter } from '../../chat-input'

const listKey = ['general-chats'] as const
const chatKey = (id: string) => [...listKey, id] as const
const modelKey = (provider: GeneralProvider) => ['general-chat-models', provider] as const

async function command(action: AiChatAction) {
  const reply = await window.workbench.aiChat(action)
  if (reply.status === 'error') throw new Error(reply.message)
  return reply
}

export function useGeneralChats(enabled: boolean) {
  return useQuery({
    queryKey: listKey, enabled, retry: false,
    queryFn: async () => {
      const reply = await command({ action: 'list' })
      if (reply.status !== 'list') throw new Error('Could not list general chats.')
      return reply.chats
    },
    refetchInterval: (query) => query.state.data?.some(({ running }) => running) ? 1000 : false
  })
}

export function GeneralChatList({ chats, active }: { chats: GeneralChatSummary[]; active?: string }) {
  const open = useNavigation((state) => state.openGeneralChat)
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: async () => {
      const reply = await command({ action: 'create', provider: 'ollama' })
      if (reply.status !== 'chat') throw new Error('Could not open a general chat.')
      return reply.chat
    },
    onSuccess: (chat) => {
      client.setQueryData(chatKey(chat.id), chat)
      void client.invalidateQueries({ queryKey: listKey, exact: true })
      open(chat)
    }
  })
  return <section className="conversation-group" aria-label="General chats">
    <h2>General chats</h2>
    <button className="action" type="button" disabled={create.isPending} onClick={() => create.mutate()}>
      New Ollama chat
    </button>
    {create.error && <p className="error-text" role="alert">{create.error.message}</p>}
    {chats.length > 0 && <ul>{chats.map((chat) => <li key={chat.id}>
      <button className="work-row" type="button" aria-pressed={chat.id === active} onClick={() => open(chat)}>
        <span>{chat.title}</span>
        <small>{chat.running ? 'Replying…' : chat.model ?? chatProviders[chat.provider].label}</small>
      </button>
    </li>)}</ul>}
  </section>
}

export function GeneralChatWorkspace({ id, active }: { id: string; active: boolean }) {
  const client = useQueryClient()
  const close = useNavigation((state) => state.close)
  const [draft, setDraft] = useState('')
  const [selection, setSelection] = useState('')
  const [includeHistory, setIncludeHistory] = useState(true)
  const [confirmRemoval, setConfirmRemoval] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const actions = useMutation({
    mutationFn: command,
    onSuccess: async (reply, action) => {
      await client.cancelQueries({ queryKey: chatKey(id), exact: true })
      if (reply.status === 'chat') client.setQueryData(chatKey(id), reply.chat)
      if (reply.status === 'removed') {
        client.removeQueries({ queryKey: chatKey(id), exact: true })
        close('general:' + id)
      }
      if (action.action === 'send' && reply.status === 'chat') {
        setDraft('')
        follow.current = true
      }
      void client.invalidateQueries({ queryKey: listKey, exact: true })
    }
  })
  const chatQuery = useQuery({
    queryKey: chatKey(id), enabled: active && !actions.isPending, retry: false,
    queryFn: async () => {
      const reply = await command({ action: 'read', id })
      if (reply.status !== 'chat') throw new Error('Could not read the chat.')
      return reply.chat
    },
    refetchInterval: (query) => query.state.data?.running ? 250 : false
  })
  const chat = chatQuery.data
  const provider = chat?.provider
  const models = useQuery({
    queryKey: modelKey(provider ?? 'ollama'), enabled: active && Boolean(provider), retry: false, staleTime: 15_000,
    queryFn: async () => {
      if (!provider) return []
      const reply = await command({ action: 'models', provider })
      if (reply.status !== 'models') throw new Error('Could not read model options.')
      return reply.models
    }
  })
  const available = models.data ?? []
  const chosen = selection || chat?.model || available[0] || ''
  const last = chat?.turns.at(-1)
  const canSend = Boolean(available.includes(chosen) && !models.isError && !actions.isPending && !chat?.running &&
    !confirmRemoval && draft.trim() && (chat?.turns.length ?? 0) < maxGeneralTurns)
  useEffect(() => {
    if (active && follow.current && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }, [last?.id, last?.text, active])

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (canSend) actions.mutate({ action: 'send', id, model: chosen, prompt: draft, includeHistory })
  }
  if (!chat) return <p className="empty" role="status">{chatQuery.error?.message ?? 'Loading general chat…'}</p>
  const capabilities = chatProviders[chat.provider]
  return <section className="general-chat" aria-label="General chat">
    <header><h2>{chat.title}</h2><span className="muted">{capabilities.label}</span></header>
    <div className="general-transcript" ref={transcript} onScroll={(event) => {
      const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
      follow.current = scrollHeight - scrollTop - clientHeight < 60
    }} aria-label="Chat transcript">
      {chat.turns.length === 0 && <p className="empty">Choose a model and send a message to begin.</p>}
      {chat.turns.map((turn) => <article key={turn.id} className="general-turn">
        <div className="general-question"><strong>You</strong><p>{turn.prompt}</p></div>
        <div className="general-answer"><strong>{turn.model}</strong>
          {turn.text && <div className="transcript-markdown"><Markdown skipHtml remarkPlugins={[remarkGfm]}
            components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => <span>{alt || 'Image'}</span> }}>
            {turn.text}
          </Markdown></div>}
          {turn.status === 'running' && <p role="status" className="muted">Replying…</p>}
          {turn.status === 'stopped' && <p className="muted">Reply stopped.</p>}
          {turn.error && <p className="error-text" role="status">{turn.error}</p>}
          {turn.id === last?.id && ['stopped', 'failed'].includes(turn.status) &&
            <button className="action" type="button" onClick={() => { setDraft(turn.prompt); input.current?.focus() }}>Reuse prompt</button>}
        </div>
      </article>)}
    </div>
    {actions.error && <p className="error-text" role="alert">{actions.error.message}</p>}
    {models.error && <p className="error-text" role="status">{models.error.message}</p>}
    {models.isSuccess && !available.length && <p className="muted">Install a local model in Ollama, then refresh models.</p>}
    {chat.turns.length >= maxGeneralTurns && <p className="muted">This chat has reached its session limit. Start another chat to continue.</p>}
    <form className="general-composer" onSubmit={send}>
      <div className="button-group">
        {capabilities.capabilities.modelSelection && <label>Model{' '}
          <select aria-label="Model" value={chosen} onChange={(event) => setSelection(event.target.value)} disabled={chat.running || actions.isPending || !available.length}>
            <option value="" disabled>Choose a model</option>
            {chosen && !available.includes(chosen) && <option value={chosen} disabled>{chosen} (unavailable)</option>}
            {available.map((model) => <option key={model} value={model}>{model}</option>)}
          </select>
        </label>}
        <button className="action" type="button" disabled={models.isFetching || chat.running}
          onClick={() => void models.refetch()}>Refresh models</button>
        <label><input type="checkbox" checked={includeHistory} onChange={(event) => setIncludeHistory(event.target.checked)} />
          {' '}Include recent messages</label>
      </div>
      <label>Message<textarea ref={input} value={draft} maxLength={maxGeneralPrompt} rows={3}
        disabled={actions.isPending || confirmRemoval} onKeyDown={sendChatOnEnter} onChange={(event) => setDraft(event.target.value)} /></label>
      <div className="button-group">
        {chat.running && last && capabilities.capabilities.stop
          ? <button type="button" className="action" disabled={actions.isPending}
              onClick={() => actions.mutate({ action: 'stop', id, turnId: last.id })}>Stop reply</button>
          : <button type="submit" className="action primary" disabled={!canSend} aria-keyshortcuts="Enter">Send message</button>}
        {!chat.running && !confirmRemoval && <button type="button" className="action" disabled={actions.isPending}
          onClick={() => setConfirmRemoval(true)}>Remove chat</button>}
      </div>
    </form>
    {confirmRemoval && <div className="button-group" role="group" aria-label="Confirm removal">
      <p>Remove this chat and its messages from this session?</p>
      <button type="button" className="action" disabled={actions.isPending}
        onClick={() => actions.mutate({ action: 'remove', id })}>Remove chat and messages</button>
      <button type="button" className="action" disabled={actions.isPending} onClick={() => setConfirmRemoval(false)}>Cancel</button>
    </div>}
  </section>
}
