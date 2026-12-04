import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'

const loginId = '0196893b-d991-741e-96bf-a95291bb9d78'
const authUrl = 'https://auth.openai.com/oauth/authorize?fixture=workbench'

const threadId = '0196893b-d991-741e-96bf-a95291bb9d79'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')
const assistantTranscript = [
  '## Result',
  '**Need**le appears here, and needle appears again.',
  '```typescript\nconst needle = 42\n```',
  'See [Source line](sample.ts:2), `sample.ts:3`, and [Outside](../private.txt:1).',
  '[Unsafe](javascript:alert%281%29) ![Remote image](https://example.invalid/tracker.png)'
].join('\n\n')

test('manages a private Codex server, restores worktree chats and hands off to Desktop', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-managed-codex-'))
  const binary = join(profile, 'fixture-codex')
  const ownedHome = join(profile, 'codex')
  const desktopHome = join(profile, 'desktop-home')
  const workspace = join(profile, 'codex-workspace')
  const selectedImage = join(profile, 'red.png')
  let application: ElectronApplication | undefined
  try {
    await writeFile(binary, `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const { createInterface } = require('node:readline')
const { join } = require('node:path')
const [command, flag, transport] = process.argv.slice(2)
if (command !== 'app-server' || flag !== '--listen' || transport !== 'stdio://' ||
    process.env.CODEX_HOME !== '${ownedHome}' || process.cwd() !== '${join(profile, 'codex-workspace')}' ||
    process.env.OPENAI_API_KEY) process.exit(1)
const marker = join(process.env.CODEX_HOME, 'fixture-account')
const thread = { id: '${threadId}', cwd: process.cwd(), status: { type: 'idle' } }
const savedThreads = join(process.env.CODEX_HOME, 'fixture-threads')
const threads = existsSync(savedThreads) ? JSON.parse(readFileSync(savedThreads, 'utf8')) : {}
const savedHistory = join(process.env.CODEX_HOME, 'fixture-history')
const history = existsSync(savedHistory) ? JSON.parse(readFileSync(savedHistory, 'utf8')) : {}
let model = 'fixture-text'
let reasoningEffort = 'low'
let turns = 0
const models = [
  { model: 'fixture-text', displayName: 'Fixture Text', isDefault: true, inputModalities: ['text'],
    defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }] },
  { model: 'fixture-vision', displayName: 'Fixture Vision', isDefault: false, inputModalities: ['text', 'image'],
    defaultReasoningEffort: 'low', supportedReasoningEfforts: [
      { reasoningEffort: 'low', description: 'Fast' }, { reasoningEffort: 'high', description: 'Thorough' }
    ] }
]
writeFileSync(join(process.env.CODEX_HOME, 'fixture-pid'), String(process.pid))
const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  if (method === 'initialize') send({ id, result: {} })
  else if (method === 'account/read') send({ id, result: {
    account: existsSync(marker) ? { type: 'chatgpt' } : null, requiresOpenaiAuth: true
  } })
  else if (method === 'thread/start') {
    const created = params.cwd ? { ...thread, id: randomUUID(), cwd: params.cwd } : thread
    threads[created.id] = created
    writeFileSync(savedThreads, JSON.stringify(threads))
    send({ id, result: { thread: created, model, reasoningEffort } })
  }
  else if (method === 'thread/resume' || method === 'thread/read') send({ id, result: { thread: threads[params.threadId], model, reasoningEffort } })
  else if (method === 'thread/turns/list') send({ id, result: { data: history[params.threadId] ?? [] } })
  else if (method === 'thread/items/list') {
    const data = (history[params.threadId] ?? []).flatMap((turn) => turn.items.map((item) => ({ item }))).reverse()
    const index = Number(params.cursor ?? 0)
    send({ id, result: { data: data.slice(index, index + 1), nextCursor: index + 1 < data.length ? String(index + 1) : null } })
  }
  else if (method === 'model/list') send({ id, result: { data: models } })
  else if (method === 'turn/start') {
    model = params.model ?? model
    reasoningEffort = params.effort ?? reasoningEffort
    writeFileSync(join(process.env.CODEX_HOME, 'fixture-turn'), JSON.stringify(params))
    const turn = { id: 'fixture-turn-' + ++turns, status: 'completed', items: [
      { id: 'message', type: 'userMessage', content: params.input },
      { id: 'reply', type: 'agentMessage', text: ${JSON.stringify(assistantTranscript)} }
    ] }
    const threadHistory = history[params.threadId] ??= []
    threadHistory.push(turn)
    writeFileSync(savedHistory, JSON.stringify(history))
    send({ id, result: { turn } })
    send({ method: 'turn/completed', params: { threadId: params.threadId, turn } })
  }
  else if (method === 'account/login/start') {
    send({ id, result: { type: 'chatgpt', loginId: '${loginId}', authUrl: '${authUrl}' } })
    const wait = setInterval(() => {
      if (!existsSync(marker)) return
      clearInterval(wait)
      send({ method: 'account/login/completed', params: { loginId: '${loginId}', success: true } })
    }, 25)
  }
})
`, { mode: 0o700 })

    await mkdir(desktopHome)
    async function launch() {
      const run = await electron.launch({
        args: ['.', `--user-data-dir=${profile}`],
        env: {
          ...process.env, WORKBENCH_CODEX_BIN: binary, WORKBENCH_CODEX_APP_SERVER: '',
          HOME: desktopHome, CODEX_HOME: join(profile, 'separate-codex'), OPENAI_API_KEY: 'fixture-parent-key'
        }
      })
      application = run
      const page = await run.firstWindow()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      return { page, settings: page.getByRole('region', { name: 'Codex App Server' }) }
    }

    const { page, settings } = await launch()
    await application!.evaluate(({ shell }) => {
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'codexFixtureAuthUrl', url) }
    })
    await expect(settings.getByRole('status')).toHaveText('Stopped')
    await settings.getByRole('button', { name: 'Start Codex server' }).click()
    await expect(settings.getByRole('status')).toHaveText('Running · Sign-in required')
    expect(await page.evaluate(async () => (await window.workbench.overview()).codex.capabilities.events)).toBe('unavailable')
    await settings.getByRole('button', { name: 'Sign in with ChatGPT' }).click()
    await expect(settings.getByRole('button', { name: 'Cancel sign-in' })).toBeEnabled()
    expect(await application!.evaluate(() => Reflect.get(globalThis, 'codexFixtureAuthUrl'))).toBe(authUrl)
    await writeFile(join(ownedHome, 'fixture-account'), 'signed-in')
    await expect(settings.getByRole('status')).toHaveText('Running · Signed in')
    await expect.poll(() => page.evaluate(async () => (await window.workbench.overview()).codex.capabilities.events)).toBe('available')

    const source = join(workspace, 'sample.ts')
    await writeFile(source, 'const red = 1\nconst green = 2\nconst blue = 3\n')
    await writeFile(join(profile, 'private.txt'), 'outside sample data')
    await writeFile(selectedImage, png)
    await application!.evaluate(({ clipboard, dialog }, { source, selectedImage, workspace }) => {
      clipboard.writeText = (text) => { Reflect.set(globalThis, 'transcriptCopiedCode', text) }
      dialog.showOpenDialog = async (...args: unknown[]) => {
        const options = args[1] as { filters?: unknown; properties?: string[] }
        return { canceled: false, filePaths: [options?.properties?.includes('openDirectory')
          ? workspace : options?.filters ? selectedImage : source] }
      }
    }, { source, selectedImage, workspace })
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    await page.getByRole('button', { name: 'New Codex chat' }).click()
    const chat = page.getByRole('region', { name: 'Live Codex chat' })
    const modelPicker = chat.getByRole('combobox', { name: 'Model', exact: true })
    const attach = chat.getByRole('button', { name: 'Attach images…' })
    await expect(modelPicker).toBeVisible()
    await expect(attach).toBeDisabled()
    await modelPicker.selectOption('fixture-vision')
    await chat.getByRole('combobox', { name: 'Reasoning effort', exact: true }).selectOption('high')
    await attach.click()
    await expect(chat.getByRole('list', { name: 'Images to send' })).toContainText('red.png')
    await chat.getByRole('button', { name: 'Reference files…' }).click()
    await expect(chat.getByLabel('Message Codex')).toHaveValue('Workspace file: "sample.ts"')
    await chat.getByRole('button', { name: 'Send message' }).click()
    await expect(chat.getByRole('list', { name: 'Images to send' })).toHaveCount(0)
    await expect(chat.getByRole('list', { name: 'Sent images' })).toContainText('red.png')
    const turn = JSON.parse(await readFile(join(ownedHome, 'fixture-turn'), 'utf8'))
    expect(turn).toEqual({
      threadId, model: 'fixture-vision', effort: 'high',
      input: [{ type: 'text', text: 'Workspace file: "sample.ts"' }, { type: 'localImage', path: selectedImage }]
    })

    await expect(chat.getByRole('heading', { name: 'Result' })).toBeVisible()
    await expect(chat.getByRole('link', { name: 'Unsafe' })).toHaveCount(0)
    await expect(chat.getByRole('img', { name: 'Remote image' })).toHaveCount(0)
    await chat.getByRole('button', { name: 'Copy code' }).click()
    expect(await application!.evaluate(() => Reflect.get(globalThis, 'transcriptCopiedCode'))).toBe('const needle = 42')

    await chat.getByRole('button', { name: 'Find in chat' }).click()
    const find = chat.getByRole('searchbox', { name: 'Find in chat' })
    await expect(find).toBeFocused()
    await find.fill('needle')
    await expect(chat.getByText('1 of 3')).toBeVisible()
    expect(await page.evaluate(() => CSS.highlights.get('transcript-matches')?.size)).toBe(3)
    await find.press('Enter')
    await expect(chat.getByText('2 of 3')).toBeVisible()
    await chat.getByRole('button', { name: 'Previous match' }).click()
    await expect(chat.getByText('1 of 3')).toBeVisible()
    await chat.getByRole('button', { name: 'Close find' }).click()
    await expect(find).toHaveCount(0)

    await chat.getByRole('button', { name: 'Source line' }).click()
    const preview = chat.getByRole('region', { name: 'Workspace file preview' })
    await expect(preview.getByText('Line 2 of 3')).toBeVisible()
    await expect(preview.locator('[data-highlighted]')).toContainText('const green = 2')
    await preview.getByRole('button', { name: 'Back to chat' }).click()
    await chat.getByRole('button', { name: 'sample.ts:3' }).click()
    await expect(preview.locator('[data-highlighted]')).toContainText('const blue = 3')
    await preview.getByRole('button', { name: 'Back to chat' }).click()
    await chat.getByRole('button', { name: 'Outside' }).click()
    await expect(preview.getByRole('alert')).toHaveText('This file is outside the chat’s workspace.')
    await expect(preview.getByText('outside sample data')).toHaveCount(0)
    await preview.getByRole('button', { name: 'Back to chat' }).click()

    const git = (...args: string[]) => execFileSync('git', args, { cwd: workspace, stdio: 'ignore' })
    git('init', '-q', '-b', 'main')
    git('add', 'sample.ts')
    git('-c', 'user.name=Workbench Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial fixture')
    git('branch', 'fixture-base')
    await writeFile(source, 'const red = 1\nconst green = 20\nconst blue = 3\n')
    await chat.getByRole('button', { name: 'Changes', exact: true }).click()
    const changes = chat.getByRole('region', { name: 'Workspace changes' })
    await expect(changes.getByRole('combobox', { name: 'Changed file' })).toContainText('sample.ts · Working tree')
    await expect(changes.getByText('+const green = 20', { exact: true })).toBeVisible()
    await expect(changes.getByText('-const green = 2', { exact: true })).toBeVisible()
    await changes.getByRole('button', { name: 'Open working file at line 2' }).click()
    await expect(preview.locator('[data-highlighted]')).toContainText('const green = 20')
    await preview.getByRole('button', { name: 'Back to chat' }).click()
    await changes.getByRole('checkbox', { name: 'Select old line 2' }).check()
    await changes.getByRole('checkbox', { name: 'Select new line 2' }).check()
    await changes.getByRole('textbox', { name: 'Review comment' }).fill('Please explain this change.')
    await writeFile(source, 'const red = 1\nconst green = 21\nconst blue = 3\n')
    await changes.getByRole('button', { name: 'Send feedback' }).click()
    await expect(changes.getByRole('alert')).toHaveText('The workspace diff changed. Refresh and select the lines again.')
    const beforeReview = JSON.parse(await readFile(join(ownedHome, 'fixture-turn'), 'utf8'))
    expect(beforeReview).toEqual(turn)
    await changes.getByRole('button', { name: 'Refresh changes' }).click()
    await expect(changes.getByText('+const green = 21', { exact: true })).toBeVisible()
    await expect(changes.getByRole('textbox', { name: 'Review comment' })).toHaveValue('Please explain this change.')
    await changes.getByRole('checkbox', { name: 'Select old line 2' }).check()
    await changes.getByRole('checkbox', { name: 'Select new line 2' }).check()
    await changes.getByRole('button', { name: 'Send feedback' }).click()
    await expect(changes.getByText('Feedback sent to this chat.')).toBeVisible()
    const reviewed = JSON.parse(await readFile(join(ownedHome, 'fixture-turn'), 'utf8'))
    expect(reviewed.threadId).toBe(threadId)
    expect(reviewed.input[0].text).toContain('Selected: old line 2, new line 2')
    expect(reviewed.input[0].text).toContain('Please explain this change.')
    expect(reviewed.input[0].text).toContain('-const green = 2\n+const green = 21')
    await changes.getByRole('checkbox', { name: 'Select new line 2' }).check()
    await changes.getByRole('textbox', { name: 'Review comment' }).fill('Please add a test.')
    await changes.getByRole('button', { name: 'Add feedback to draft' }).click()
    await expect(chat.getByRole('textbox', { name: 'Message Codex' })).toHaveValue(/Selected: new line 2\s+Please add a test\./)
    expect(JSON.parse(await readFile(join(ownedHome, 'fixture-turn'), 'utf8'))).toEqual(reviewed)
    await chat.getByRole('button', { name: 'Close chat' }).click()
    const work = await page.evaluate(async (repo) => {
      return await window.workbench.saveWorkItem({ draft: {
        title: 'Isolate two Codex chats', notes: '', asana: { scope: 'fixture', id: 'ticket-1' },
        conversations: [], todoist: [], repository: { path: repo, branches: [] },
        pullRequests: [], tags: [], display: {}
      } })
    }, workspace)
    expect(work.status).toBe('saved')
    if (work.status !== 'saved') throw new Error('Could not create fixture work item')
    const workId = work.item.id
    await page.reload()
    await page.getByRole('button', { name: 'Isolate two Codex chats' }).click()
    const inspector = page.getByRole('complementary', { name: 'Work item details' })
    async function createIsolatedChat() {
      await inspector.getByRole('button', { name: 'New Codex chat' }).click()
      const chooser = page.getByRole('dialog', { name: 'Choose chat checkout' })
      await chooser.getByRole('combobox', { name: 'Base branch' }).selectOption('refs/heads/fixture-base')
      await chooser.getByRole('button', { name: 'Create worktree chat' }).click()
      await expect(chat.getByText('Isolated worktree', { exact: true })).toBeVisible()
      await expect(chat.getByLabel('Message Codex')).toHaveValue('Asana task ID: ticket-1\n\n')
      const links = await page.evaluate(async (id) => (await window.workbench.overview()).workItems
        .find((item) => item.id === id)?.conversations ?? [], workId)
      const id = links.at(-1)!.id
      const info = await page.evaluate((id) => window.workbench.codexLive({ action: 'worktree-info', id }), id)
      if (info.status !== 'worktree-info' || !info.worktree) throw new Error('The chat has no recorded worktree')
      expect(info.worktree.base.ref).toBe('refs/heads/fixture-base')
      return { id, worktree: info.worktree }
    }
    const first = await createIsolatedChat()
    await writeFile(join(first.worktree.cwd, 'sample.ts'), 'isolated change\n')
    await chat.getByText('Isolated worktree', { exact: true }).click()
    await chat.getByRole('button', { name: 'Remove clean worktree' }).click()
    await chat.getByRole('button', { name: 'Confirm removal' }).click()
    await expect(chat.getByRole('alert')).toContainText('This worktree contains changes')
    await chat.getByRole('button', { name: 'Close chat' }).click()
    const second = await createIsolatedChat()
    expect(second.worktree.path).not.toBe(first.worktree.path)
    expect(await readFile(join(second.worktree.cwd, 'sample.ts'), 'utf8')).toContain('const green = 2\n')
    expect(await readFile(source, 'utf8')).toContain('const green = 21\n')
    await chat.getByText('Isolated worktree', { exact: true }).click()
    await chat.getByRole('button', { name: 'Remove clean worktree' }).click()
    await chat.getByRole('button', { name: 'Confirm removal' }).click()
    await expect(chat.getByText('Worktree removed', { exact: true })).toBeVisible()
    await expect(access(second.worktree.path)).rejects.toMatchObject({ code: 'ENOENT' })
    await chat.getByRole('button', { name: 'Close chat' }).click()
    await page.getByRole('button', { name: 'Codex conversations', exact: true }).click()
    await page.getByRole('button', { name: 'New worktree chat…' }).click()
    const standalone = page.getByRole('dialog', { name: 'Choose chat checkout' })
    await standalone.getByRole('button', { name: 'Choose Git folder…' }).click()
    await standalone.getByRole('combobox', { name: 'Base branch' }).selectOption('refs/heads/fixture-base')
    await standalone.getByRole('button', { name: 'Create worktree chat' }).click()
    await expect(chat.getByText('Isolated worktree', { exact: true })).toBeVisible()
    await expect(chat.getByLabel('Message Codex')).toHaveValue('')

    const firstPid = Number(await readFile(join(ownedHome, 'fixture-pid'), 'utf8'))
    await application!.close()
    const reopened = await launch()
    await expect(reopened.settings.getByRole('status')).toHaveText('Running · Signed in')
    await reopened.page.getByRole('button', { name: /Work items/ }).click()
    await reopened.page.getByRole('button', { name: 'Isolate two Codex chats' }).click()
    const firstLink = reopened.page.getByRole('listitem').filter({ hasText: first.id })
    await firstLink.getByRole('button', { name: 'Open live chat' }).click()
    const reopenedChat = reopened.page.getByRole('region', { name: 'Live Codex chat' })
    await expect(reopenedChat.locator('.live-chat-meta').getByText(first.worktree.cwd, { exact: true })).toBeVisible()
    await expect(reopenedChat.getByText('Isolated worktree', { exact: true })).toBeVisible()
    await reopenedChat.getByRole('button', { name: 'Close chat' }).click()
    await firstLink.getByRole('button', { name: 'Review', exact: true }).click()
    const review = reopened.page.getByRole('dialog', { name: 'Review' })
    await expect(review.getByLabel('Prompt draft')).toHaveValue(new RegExp(first.worktree.cwd))
    await expect(review.getByLabel('Prompt draft')).toHaveValue(new RegExp(first.worktree.branch))
    await review.getByRole('button', { name: 'Close' }).click()

    await reopened.page.evaluate(() => window.workbench.checklist({
      action: 'add', owner: { kind: 'asana', scope: 'fixture', id: 'ticket-1' }, text: 'Inspect the isolated checkout'
    }))
    const exportPath = join(profile, 'handoff.md')
    await application!.evaluate(({ app, shell, dialog }, path) => {
      app.getApplicationNameForProtocol = () => 'Fixture Desktop'
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'fixtureDesktopLaunch', url) }
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    }, exportPath)
    await firstLink.getByRole('button', { name: 'Open live chat' }).click()
    const checkpoint = 'Continue from this disposable checkpoint.'
    await reopenedChat.getByLabel('Message Codex').fill(checkpoint)
    await reopenedChat.getByRole('button', { name: 'Send message' }).click()
    await expect(reopenedChat.getByText(checkpoint, { exact: true })).toBeVisible()
    await expect(reopenedChat.getByRole('heading', { name: 'Result' })).toBeVisible()
    const beforeHandoff = await readFile(join(ownedHome, 'fixture-turn'), 'utf8')
    await reopenedChat.getByRole('button', { name: 'Continue in Desktop' }).click()
    const handoff = reopened.page.getByRole('dialog', { name: 'Continue in Desktop' })
    const ticketUrl = 'https://app.asana.com/0/0/ticket-1'
    await expect(handoff.getByText(ticketUrl, { exact: false })).toBeVisible()
    await expect(handoff.getByRole('button', { name: 'Open same chat' })).toHaveCount(0)
    const next = 'Review the isolated change.'
    await handoff.getByLabel('Next action for Desktop').fill(next)
    await handoff.getByRole('button', { name: 'Save transcript and open draft' }).click()
    await expect(handoff.getByText('Desktop draft opened.')).toBeVisible()
    const saved = await readFile(exportPath, 'utf8')
    for (const content of [first.id, first.worktree.cwd, first.worktree.branch, ticketUrl,
      '- [ ] Inspect the isolated checkout', checkpoint, assistantTranscript, next]) expect(saved).toContain(content)
    expect(saved.indexOf(checkpoint)).toBeLessThan(saved.indexOf(assistantTranscript))
    expect((await stat(exportPath)).mode & 0o777).toBe(0o600)
    const launchUrl = new URL(await application!.evaluate(() => Reflect.get(globalThis, 'fixtureDesktopLaunch')))
    expect(launchUrl.protocol + '//' + launchUrl.host + launchUrl.pathname).toBe('codex://threads/new')
    expect(launchUrl.searchParams.get('path')).toBe(first.worktree.cwd)
    expect(launchUrl.searchParams.get('prompt')).toContain(exportPath)
    expect(launchUrl.searchParams.get('prompt')).toContain(next)
    expect(await readFile(join(ownedHome, 'fixture-turn'), 'utf8')).toBe(beforeHandoff)
    const destination = '0196893b-d991-741e-96bf-a95291bb9d80'
    await handoff.getByLabel('Desktop chat link or ID').fill('codex://threads/' + destination)
    await handoff.getByRole('button', { name: 'Link Desktop chat', exact: true }).click()
    await expect(handoff.getByText('Desktop chat linked to this work item.')).toBeVisible()
    const links = await reopened.page.evaluate(async (id) => (await window.workbench.overview()).workItems
      .find((item) => item.id === id)?.conversations.map((link) => link.id), workId)
    expect(links).toEqual([first.id, second.id, destination])
    await handoff.getByRole('button', { name: 'Close handoff' }).click()
    await reopenedChat.getByRole('button', { name: 'Close chat' }).click()

    const sessions = join(desktopHome, '.codex', 'sessions', '2026', '12', '01')
    await mkdir(sessions, { recursive: true })
    await writeFile(join(sessions, `rollout-2026-12-01T10-00-00-${first.id}.jsonl`), JSON.stringify({
      type: 'session_meta', payload: { id: first.id, cwd: first.worktree.cwd, git: { branch: first.worktree.branch } }
    }) + '\n')
    await firstLink.getByRole('button', { name: 'Continue in Desktop' }).click()
    await handoff.getByRole('button', { name: 'Open same chat' }).click()
    await expect(handoff.getByText('Opened the saved chat in Codex Desktop.')).toBeVisible()
    expect(await application!.evaluate(() => Reflect.get(globalThis, 'fixtureDesktopLaunch'))).toBe('codex://threads/' + first.id)
    await handoff.getByRole('button', { name: 'Close handoff' }).click()

    await reopened.page.getByRole('button', { name: 'Settings', exact: true }).click()
    const secondPid = Number(await readFile(join(ownedHome, 'fixture-pid'), 'utf8'))
    expect(secondPid).not.toBe(firstPid)
    await reopened.settings.getByRole('button', { name: 'Stop Codex server' }).click()
    await expect(reopened.settings.getByRole('status')).toHaveText('Stopped')
    expect(() => process.kill(secondPid, 0)).toThrow()
    await application!.close()
    const stopped = await launch()
    await expect(stopped.settings.getByRole('status')).toHaveText('Stopped')
    expect(await stopped.page.evaluate(async () => (await window.workbench.overview()).codex.capabilities.events)).toBe('unavailable')
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
