import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { z } from 'zod'
import { localCodexFiles } from '../src/main/integrations/codex/local.ts'

const threadSchema = z.object({
  id: z.string().min(1),
  cwd: z.string(),
  name: z.string().nullable().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  status: z.object({ type: z.string() }),
  source: z.unknown(),
  gitInfo: z.object({
    branch: z.string().nullable(),
    originUrl: z.string().nullable(),
    sha: z.string().nullable()
  }).nullish()
})
const responseSchema = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional()
})

function client(child: ChildProcessWithoutNullStreams) {
  const lines = createInterface({ input: child.stdout })
  const pending = new Map<number, (data: unknown) => void>()
  const events = new Set<string>()
  const notifications = new EventEmitter()
  let nextId = 0
  lines.on('line', (line) => {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      return
    }
    const response = responseSchema.safeParse(raw)
    if (response.success) pending.get(response.data.id)?.(response.data)
    const notification = z.object({ method: z.string(), params: z.unknown() }).safeParse(raw)
    if (notification.success) {
      const { method, params } = notification.data
      events.add(method)
      notifications.emit(`rpc:${method}`, params)
    }
  })

  const notify = (method: string, params?: object) =>
    child.stdin.write(JSON.stringify({ method, params }) + '\n')

  async function request(method: string, params?: object): Promise<unknown> {
    const id = ++nextId
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error(`Timed out calling ${method}`)), 10_000)
    try {
      const response = await new Promise<z.infer<typeof responseSchema>>((resolve, reject) => {
        pending.set(id, (data) => resolve(responseSchema.parse(data)))
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n', (error) => {
          if (error) reject(new Error(`Could not send ${method}`))
        })
      })
      if (response.error) throw new Error(`${method} returned RPC error ${response.error.code}`)
      return response.result
    } finally {
      clearTimeout(timeout)
      pending.delete(id)
    }
  }
  return {
    request, notify, events,
    waitFor: (method: string) => once(notifications, `rpc:${method}`, { signal: AbortSignal.timeout(10_000) })
  }
}

const prompt = 'Reply with the fixed disposable fixture.'
const reply = 'Disposable Workbench fixture'

function fixtureProvider() {
  let requests = 0
  const server = createServer(async (request, response) => {
    for await (const chunk of request) void chunk
    if (request.method !== 'POST' || request.url !== '/v1/responses') {
      response.writeHead(404).end()
      return
    }
    requests++
    if (requests === 3) {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.flushHeaders()
      server.emit('fixture-waiting')
      return
    }
    if (requests > 1) {
      response.writeHead(400, { 'content-type': 'application/json' }).end(
        JSON.stringify({ error: { message: 'Intentional fixture failure' } })
      )
      return
    }
    const result = { id: 'resp_workbench', status: 'completed' }
    const events = [
      { type: 'response.created', response: { id: result.id } },
      {
        type: 'response.output_item.done',
        item: { type: 'message', id: 'msg_workbench', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text: reply, annotations: [] }] }
      },
      { type: 'response.completed', response: result }
    ]
    response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
      events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
    )
  })
  return server
}

async function probe() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'workbench-codex-'))
  const provider = fixtureProvider()
  let child: ChildProcessWithoutNullStreams | undefined
  let closed: Promise<unknown> | undefined
  try {
    const home = join(root, 'home')
    const cwd = join(root, 'repo')
    await Promise.all([mkdir(home), mkdir(cwd)])
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const address = provider.address()
    assert.ok(address && typeof address !== 'string')
    await writeFile(join(home, 'config.toml'), `
model = "gpt-5.4"
model_provider = "fixture"
web_search = "disabled"
[model_providers.fixture]
name = "Workbench disposable fixture"
base_url = "http://127.0.0.1:${address.port}/v1"
request_max_retries = 0
stream_max_retries = 0
stream_idle_timeout_ms = 3000
`)
    const env = {
      HOME: home,
      CODEX_HOME: home,
      PATH: process.env.PATH,
      TMPDIR: root,
      GIT_CONFIG_NOSYSTEM: '1'
    }
    execFileSync('git', ['init', '--quiet', '--initial-branch=probe'], { cwd, env })
    execFileSync('git', [
      '-c', 'user.name=Workbench Probe', '-c', 'user.email=probe@example.invalid',
      'commit', '--quiet', '--allow-empty', '-m', 'Disposable fixture'
    ], { cwd, env })
    execFileSync('git', ['remote', 'add', 'origin', 'https://example.invalid/workbench/probe.git'], { cwd, env })

    child = spawn(process.env.WORKBENCH_CODEX_BIN || 'codex', [
      'app-server', '-c', 'analytics.enabled=false'
    ], { cwd, env })
    // Drain stderr without logging local paths or raw server data.
    child.stderr.resume()
    child.stdin.on('error', () => {})
    closed = new Promise((resolve) => child!.once('close', resolve))
    const { request, notify, events, waitFor } = client(child)
    await Promise.race([once(child, 'spawn'), closed])
    await request('initialize', { clientInfo: { name: 'workbench_probe', version: '0.1.0' } })
    notify('initialized')

    const listing = z.object({ data: z.array(threadSchema), nextCursor: z.string().nullable() })
    const listParams = { limit: 1, modelProviders: [] }
    assert.equal(listing.parse(await request('thread/list', listParams)).data.length, 0)
    const response = z.object({ thread: threadSchema })
    const started = response.parse(await request('thread/start', {
      cwd, approvalPolicy: 'never', sandbox: 'read-only'
    })).thread
    const listedBeforeContent = listing.parse(await request('thread/list', listParams)).data
      .some(({ id }) => id === started.id)
    const terminalEvent = z.object({ threadId: z.string(), turn: z.object({
      id: z.string(), status: z.string()
    }) })
    async function runTurn(text: string) {
      const [result, [event]] = await Promise.all([
        request('turn/start', { threadId: started.id, input: [{ type: 'text', text }] }),
        waitFor('turn/completed')
      ])
      const turn = z.object({ turn: z.object({ id: z.string() }) }).parse(result).turn
      const terminal = terminalEvent.parse(event)
      assert.equal(terminal.threadId, started.id)
      assert.equal(terminal.turn.id, turn.id)
      return terminal.turn.status
    }
    const observer = localCodexFiles(home)
    const savedOutcome = async () => (await observer.results([started.id])).get(started.id)?.outcome
    assert.equal(await runTurn(prompt), 'completed')
    assert.equal(await savedOutcome(), 'finished')
    assert.equal(await runTurn('Exercise the fixture error.'), 'failed')
    assert.equal(await savedOutcome(), 'failed')
    await request('thread/name/set', { threadId: started.id, name: 'Workbench disposable probe' })
    const stored = response.parse(await request('thread/read', { threadId: started.id })).thread
    const page = listing.parse(await request('thread/list', listParams))
    assert.equal(stored.id, started.id)
    assert.equal(stored.name, 'Workbench disposable probe')
    assert.equal(stored.cwd, cwd)
    assert.equal(page.data[0]?.id, stored.id, `Fixture missing from thread/list (source ${JSON.stringify(stored.source)})`)
    const turnPage = z.object({ data: z.array(z.unknown()), nextCursor: z.string().nullable() })
    const turnQuery = { threadId: stored.id, limit: 1, itemsView: 'full' }
    const first = turnPage.parse(await request('thread/turns/list', turnQuery))
    assert.equal(first.data.length, 1)
    assert.ok(first.nextCursor)
    const second = turnPage.parse(await request('thread/turns/list', { ...turnQuery, cursor: first.nextCursor }))
    assert.equal(second.data.length, 1)
    const content = JSON.stringify([...first.data, ...second.data])
    assert.ok(content.includes(prompt) && content.includes(reply))
    assert.ok(events.has('turn/started') && events.has('error'))
    assert.equal(stored.gitInfo?.branch, 'probe')
    assert.ok(stored.gitInfo?.sha)
    assert.equal(stored.gitInfo?.originUrl, 'https://example.invalid/workbench/probe.git')
    const waiting = once(provider, 'fixture-waiting', { signal: AbortSignal.timeout(10_000) })
    const completion = waitFor('turn/completed')
    const interruptible = z.object({ turn: z.object({ id: z.string() }) }).parse(await request('turn/start', {
      threadId: stored.id, input: [{ type: 'text', text: 'Hold this disposable turn for interruption.' }]
    })).turn
    await waiting
    await request('turn/interrupt', { threadId: stored.id, turnId: interruptible.id })
    const [interrupted] = await completion
    assert.equal(terminalEvent.parse(interrupted).turn.status, 'interrupted')
    assert.equal(await savedOutcome(), 'interrupted')
    const observed = (await observer.list()).find((thread) => thread.ref.id === stored.id)
    assert.equal(observed?.title, stored.name)
    assert.equal(observed?.cwd, cwd)
    assert.equal(observed?.git?.branch, 'probe')
    assert.equal(observed?.execution.status, 'unknown')
    const localHistory = await observer.history(stored.id)
    assert.ok(localHistory?.messages.some(({ role, text }) => role === 'user' && text === prompt))
    assert.ok(localHistory?.messages.some(({ role, text }) => role === 'assistant' && text === reply))
    await request('thread/archive', { threadId: stored.id })
    assert.equal((await observer.list()).some((thread) => thread.ref.id === stored.id), false)
    assert.equal(await savedOutcome(), 'interrupted')
    assert.ok((await observer.history(stored.id))?.messages.length)
    console.log(JSON.stringify({
      initialized: true,
      emptyBeforeStart: true,
      discoveredAndRead: true,
      listedBeforeContent,
      pagedPersistedHistory: true,
      readOnlyCatalogueAndHistory: true,
      syntheticTurnCompleted: true,
      syntheticFailureDetected: true,
      syntheticInterruptionDetected: true,
      recordedOutcomesVerified: true,
      archivedActivityVerified: true,
      titleReturned: true,
      cwdReturned: true,
      gitBranchReturned: stored.gitInfo?.branch === 'probe',
      gitShaReturned: Boolean(stored.gitInfo?.sha),
      gitOriginReturned: stored.gitInfo?.originUrl === 'https://example.invalid/workbench/probe.git',
      runtimeStatus: stored.status.type,
      notifications: [...events].sort()
    }, null, 2))
  } finally {
    if (child) {
      child.kill()
      await closed
    }
    provider.closeAllConnections()
    if (provider.listening) await new Promise<void>((resolve) => provider.close(() => resolve()))
    await rm(root, { force: true, recursive: true })
  }
}

try {
  await probe()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Codex probe failed')
  process.exitCode = 1
}
