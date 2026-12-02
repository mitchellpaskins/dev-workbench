import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppServerConnector } from '../src/main/integrations/codex/app-server'
import { codexLive } from '../src/main/integrations/codex/live'

const id = '0196893b-d991-741e-96bf-a95291bb9d68'

function fixture() {
  let notify: Parameters<AppServerConnector>[0]
  let closed: Parameters<AppServerConnector>[1]
  let unknownDelivery = false
  const messages: string[] = []
  const threads = { thread: { id, cwd: '/tmp/workbench-fixture' } }
  const service = codexLive(async (receive, disconnect) => {
    notify = receive
    closed = disconnect
    return {
      async request(method, params) {
        if (method === 'thread/start' || method === 'thread/resume') return threads
        if (method === 'thread/turns/list') return { data: [] }
        if (method === 'turn/interrupt') return {}
        if (method !== 'turn/start') throw new Error('Unexpected method: ' + method)
        const { input } = params as { input: { text: string }[] }
        messages.push(input[0].text)
        if (unknownDelivery) throw new Error('Connection lost after send')
        return { turn: { id: 'turn-' + messages.length, status: 'inProgress' } }
      },
      close: disconnect, terminated: undefined, respond() {}, unsupported() {}
    }
  })
  instances.push(service)
  async function queue() {
    await service.create()
    await service.action({ action: 'send', id, text: 'Current turn' })
    expect(await service.action({ action: 'queue', id, turnId: 'turn-1', text: 'Follow-up' })).toEqual({ status: 'queued' })
    return (await read())!.id
  }
  async function read() {
    const result = await service.action({ action: 'read', id })
    if (result.status !== 'chat') throw new Error('Expected chat state')
    return result.chat.queue
  }
  return {
    service, messages, queue, read,
    finish(turnId: string, status: string) {
      notify({ method: 'turn/completed', params: { threadId: id, turn: { id: turnId, status } } })
    },
    disconnect: () => closed(),
    loseAcknowledgement: () => { unknownDelivery = true }
  }
}

const instances: ReturnType<typeof codexLive>[] = []
afterEach(() => { for (const service of instances.splice(0)) service.close() })

describe('queued Codex follow-ups', () => {
  it('waits for the matching successful turn and dispatches exactly once', async () => {
    const chat = fixture()
    await chat.queue()
    chat.finish('unrelated-turn', 'completed')
    expect(chat.messages).toEqual(['Current turn'])
    chat.finish('turn-1', 'completed')
    chat.finish('turn-1', 'completed')
    await vi.waitFor(async () => expect(await chat.read()).toBeNull())
    expect(chat.messages).toEqual(['Current turn', 'Follow-up'])
  })

  it('holds an edit across completion, then sends the saved text', async () => {
    const chat = fixture()
    const queueId = await chat.queue()
    await chat.service.action({ action: 'edit-queue-start', id, queueId })
    chat.finish('turn-1', 'completed')
    expect((await chat.read())?.editing).toBe(true)
    expect(chat.messages).toEqual(['Current turn'])
    expect(await chat.service.action({ action: 'edit-queued', id, queueId, text: 'Edited follow-up' })).toEqual({ status: 'ok' })
    await vi.waitFor(async () => expect(await chat.read()).toBeNull())
    expect(chat.messages).toEqual(['Current turn', 'Edited follow-up'])
  })

  it('pauses on failure and waits for an explicit send', async () => {
    const chat = fixture()
    const queueId = await chat.queue()
    chat.finish('turn-1', 'failed')
    expect((await chat.read())?.state).toBe('paused')
    expect(chat.messages).toEqual(['Current turn'])
    expect((await chat.service.action({ action: 'send-queued', id, queueId })).status).toBe('sent')
    expect(chat.messages).toEqual(['Current turn', 'Follow-up'])
  })

  it('preserves a stopped queue for review and never sends a removed message', async () => {
    const chat = fixture()
    const queueId = await chat.queue()
    await chat.service.action({ action: 'stop', id, turnId: 'turn-1' })
    chat.finish('turn-1', 'interrupted')
    expect((await chat.read())?.state).toBe('paused')
    await chat.service.action({ action: 'cancel-queued', id, queueId })
    expect(await chat.read()).toBeNull()
    expect(chat.messages).toEqual(['Current turn'])
  })

  it('pauses on disconnect, and refuses to retry an unconfirmed submission', async () => {
    const disconnected = fixture()
    await disconnected.queue()
    disconnected.disconnect()
    expect((await disconnected.read())?.state).toBe('paused')
    expect(disconnected.messages).toEqual(['Current turn'])

    const unknown = fixture()
    const queueId = await unknown.queue()
    unknown.loseAcknowledgement()
    unknown.finish('turn-1', 'completed')
    await vi.waitFor(async () => expect((await unknown.read())?.state).toBe('unconfirmed'))
    expect(await unknown.service.action({ action: 'send-queued', id, queueId })).toEqual({ status: 'conflict' })
    expect(unknown.messages).toEqual(['Current turn', 'Follow-up'])
  })
})
