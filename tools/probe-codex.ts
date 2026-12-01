import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter, once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { createServer as reservePort } from 'node:net'
import { z } from 'zod'
import { connectAppServer } from '../src/main/integrations/codex/app-server.ts'
import { codexDirectSend } from '../src/main/integrations/codex/send.ts'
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
const prompt = 'Reply with the fixed disposable fixture.'
const reply = 'Disposable Workbench fixture'
const queuedPrompt = 'Use the disposable Workbench queued prompt fixture.'
const intakePrompt = 'Intake the disposable Workbench ticket.'
const submittedPrompt = 'Read the disposable fixture from the Workbench direct send test.'
const failedPrompt = 'Exercise the fixture error.'
const waitingPrompt = 'Hold this disposable turn for interruption.'
const followupPrompt = 'Use the next explicit fixture turn.'

function fixtureProvider() {
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) {
      if (body.length < 1024 * 1024) body += String(chunk)
    }
    const sawQueueMarker = body.includes(queuedPrompt)
    if (request.method !== 'POST' || request.url !== '/v1/responses') {
      response.writeHead(404).end()
      return
    }
    if (sawQueueMarker) server.emit('fixture-queued-prompt')
    const parsed = z.object({ input: z.array(z.object({ role: z.string().optional() }).loose()) }).safeParse(JSON.parse(body))
    const input = parsed.success ? JSON.stringify(parsed.data.input.findLast(({ role }) => role === 'user')) ?? '' : ''
    if (input.includes(waitingPrompt)) {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.flushHeaders()
      server.emit('fixture-waiting')
      return
    }
    if (input.includes(failedPrompt) || input.includes(followupPrompt)) {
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
  let owner: Awaited<ReturnType<typeof connectAppServer>> | undefined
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

    const socket = reservePort().listen(0, '127.0.0.1')
    await once(socket, 'listening')
    const bound = socket.address()
    assert.ok(bound && typeof bound !== 'string')
    const endpoint = 'ws://127.0.0.1:' + bound.port
    await new Promise<void>((resolve) => socket.close(() => resolve()))
    const codex = process.env.WORKBENCH_CODEX_BIN || 'codex'
    child = spawn(codex, ['app-server', '--listen', endpoint, '-c', 'analytics.enabled=false'], { cwd, env })
    child.stdout.resume()
    child.stderr.resume()
    child.stdin.on('error', () => {})
    closed = new Promise((resolve) => child!.once('close', resolve))
    await Promise.race([once(child, 'spawn'), closed])
    for (let attempt = 0; ; attempt++) {
      const ready = await fetch('http://127.0.0.1:' + bound.port + '/readyz', {
        signal: AbortSignal.timeout(300)
      }).then((response) => response.ok, () => false)
      if (ready) break
      if (child.exitCode !== null || attempt === 80) throw new Error('Disposable Codex App Server did not start')
      await delay(50)
    }

    const events = new Set<string>()
    const notifications = new EventEmitter()
    const waitFor = (method: string) => once(notifications, 'rpc:' + method, { signal: AbortSignal.timeout(10_000) })
    owner = await connectAppServer(endpoint, ({ method, params }) => {
      events.add(method)
      notifications.emit('rpc:' + method, params)
    })
    const { request } = owner
    const sender = codexDirectSend(endpoint)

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
    const submitted = waitFor('turn/completed')
    const delivery = await sender.send({ id: started.id, text: submittedPrompt })
    assert.equal(delivery.status, 'sent')
    const [delivered] = await submitted
    assert.deepEqual(terminalEvent.parse(delivered), {
      threadId: started.id, turn: { id: delivery.turnId, status: 'completed' }
    })
    assert.equal((await sender.send({ id: '0196893b-d991-741e-96bf-a95291bb9d68', text: submittedPrompt })).status, 'not-loaded')
    assert.equal(await runTurn(failedPrompt), 'failed')
    assert.equal(await savedOutcome(), 'failed', 'Failed turn was not visible in the saved rollout')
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
    assert.ok(second.nextCursor)
    const third = turnPage.parse(await request('thread/turns/list', { ...turnQuery, cursor: second.nextCursor }))
    assert.equal(third.data.length, 1)
    const content = JSON.stringify([...first.data, ...second.data, ...third.data])
    assert.ok(content.includes(prompt) && content.includes(reply) && content.includes(submittedPrompt))
    assert.ok(events.has('turn/started') && events.has('error'))
    assert.equal(stored.gitInfo?.branch, 'probe')
    assert.ok(stored.gitInfo?.sha)
    assert.equal(stored.gitInfo?.originUrl, 'https://example.invalid/workbench/probe.git')
    const waiting = once(provider, 'fixture-waiting', { signal: AbortSignal.timeout(10_000) })
    const completion = waitFor('turn/completed')
    const interruptible = z.object({ turn: z.object({ id: z.string() }) }).parse(await request('turn/start', {
      threadId: stored.id, input: [{ type: 'text', text: waitingPrompt }]
    })).turn
    await waiting
    assert.equal((await sender.send({ id: stored.id, text: submittedPrompt })).status, 'busy')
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
    assert.equal(localHistory?.messages.filter(({ role, text }) => role === 'user' && text === submittedPrompt).length, 1)

    let ownerReceivedQueue = false
    provider.once('fixture-queued-prompt', () => { ownerReceivedQueue = true })
    const queue = await promisify(execFile)(codex, [
      'queue', '--thread', stored.id, '--message', queuedPrompt
    ], { cwd, env, timeout: 5000 }).then(() => 'accepted', () => 'rejected')
    if (queue === 'accepted') await delay(750)
    const ownerReceivedWithoutAnotherTurn = ownerReceivedQueue
    if (queue === 'accepted' && !ownerReceivedWithoutAnotherTurn) await runTurn(followupPrompt)
    await request('thread/archive', { threadId: stored.id })
    assert.equal((await observer.list()).some((thread) => thread.ref.id === stored.id), false)
    assert.ok(await savedOutcome(), 'No recorded outcome found in the archived rollout')
    assert.ok((await observer.history(stored.id))?.messages.length)

    const stamp = new Date().toISOString()
    const intake = await sender.startLinked(intakePrompt, cwd, (id) => ({
      id: randomUUID(), title: 'Disposable intake', asana: { scope: 'test', id: 'test' },
      conversations: [{ scope: 'local', id, role: 'investigation' }],
      notes: '', todoist: [], repository: null, pullRequests: [], tags: [], display: {}, createdAt: stamp, updatedAt: stamp
    }))
    assert.equal(intake.status, 'linked')
    assert.equal(intake.delivery, 'sent')
    const intakeId = intake.item.conversations[0].id
    for (let attempt = 0; ; attempt++) {
      const history = await observer.history(intakeId)
      if (history?.messages.some(({ role, text }) => role === 'user' && text === intakePrompt) &&
        history.messages.some(({ role, text }) => role === 'assistant' && text === reply)) break
      if (attempt === 50) throw new Error('Intake prompt and reply were not recorded on the newly linked chat')
      await delay(40)
    }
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
      directSendObservedByOwningClient: true,
      createdChatIdLinkedAndIntakeRecorded: true,
      busyAndUnknownDestinationsRejected: true,
      separateQueueCommand: queue,
      ownerReceivedWithoutAnotherTurn,
      ownerReceivedAfterExplicitTurn: ownerReceivedQueue,
      titleReturned: true,
      cwdReturned: true,
      gitBranchReturned: stored.gitInfo?.branch === 'probe',
      gitShaReturned: Boolean(stored.gitInfo?.sha),
      gitOriginReturned: stored.gitInfo?.originUrl === 'https://example.invalid/workbench/probe.git',
      runtimeStatus: stored.status.type,
      notifications: [...events].sort()
    }, null, 2))
  } finally {
    owner?.close()
    if (child) {
      child.kill()
      await closed
    }
    provider.closeAllConnections()
    if (provider.listening) await new Promise<void>((resolve) => provider.close(() => resolve()))
    await rm(root, { force: true, recursive: true, maxRetries: 4, retryDelay: 100 })
  }
}

try {
  await probe()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Codex probe failed')
  process.exitCode = 1
}
