import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import { createCodexFixture, threadId } from '../fixtures/codex'
import { products, type ProductId } from '../../src/shared/product'

function packagedExecutable(id: ProductId) {
  const root = process.env.WORKBENCH_TEST_PACKAGES
  if (!root) return undefined
  const { name } = products[id]
  return process.platform === 'win32' ? join(root, id, 'win-unpacked', name + '.exe')
    : join(root, id, process.arch === 'arm64' ? 'mac-arm64' : 'mac', name + '.app', 'Contents', 'MacOS', name)
}

test('restores Workbench data and keeps both products isolated while running side by side', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'workbench-products-'))
  const workProfile = join(root, 'workbench-profile')
  const studyProfile = join(root, 'The Study')
  const sourceProfile = join(root, 'source-profile')
  const sharedCodexHome = join(root, 'shared-codex')
  const sourceDatabase = join(sourceProfile, 'workbench.sqlite')
  const workDatabase = join(workProfile, 'workbench.sqlite')
  const workItem = { ...demoWorkItems[0], conversations: [{ scope: 'local', id: threadId }] }
  const archived = demoWorkItems[1]
  const owner = { kind: 'asana' as const, ...workItem.asana! }
  const checkout = join(workProfile, 'worktrees', 'example')
  let workbench: ElectronApplication | undefined
  let study: ElectronApplication | undefined
  try {
    await mkdir(sourceProfile)
    await mkdir(checkout, { recursive: true })
    await createCodexFixture(sharedCodexHome)
    const seed = openWorkItems(sourceDatabase)
    try {
      seed.save(workItem)
      seed.save(archived)
      seed.updatePreferences({ theme: 'dark', codexReadLocal: true, sidebarWidth: 220 })
      seed.checklist({ action: 'add', owner, text: 'Verify checkout isolation' })
      seed.organise({ action: 'priority', ref: owner, priority: 'high' })
      seed.organise({ action: 'archive', ref: { kind: 'work-item', scope: 'local', id: archived.id }, title: archived.title })
      seed.codexWatches.watch(threadId, workItem.updatedAt)
      seed.rememberChatWorktree(threadId, {
        path: checkout, cwd: checkout, repository: workProfile, branch: 'fixture', removed: false,
        base: { ref: 'refs/heads/main', commit: 'a'.repeat(40) }
      })
      const reader = new DatabaseSync(sourceDatabase, { readOnly: true })
      try { await backup(reader, workDatabase) } finally { reader.close() }
    } finally { seed.close() }

    const binary = join(root, 'fixture-codex')
    if (process.platform !== 'win32') {
      await writeFile(binary, `#!/usr/bin/env node
const { writeFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const home = process.env.CODEX_HOME
if (process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY || process.env.OPENAI_BASE_URL ||
    process.argv[2] !== 'app-server' || !process.argv.includes('cli_auth_credentials_store="keyring"')) process.exit(1)
writeFileSync(join(home, 'fixture-pid'), String(process.pid))
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'account/read' ? {
    account: existsSync(join(home, 'fixture-signed-in')) ? { type: 'chatgpt' } : null, requiresOpenaiAuth: true
  } : {}
  process.stdout.write(JSON.stringify({ id, result }) + '\\n')
})
`, { mode: 0o700 })
      await mkdir(join(workProfile, 'codex'))
      await writeFile(join(workProfile, 'codex', 'fixture-signed-in'), 'work only')
    }
    const env = { ...process.env, CODEX_HOME: sharedCodexHome, OPENAI_API_KEY: 'fixture-key',
      WORKBENCH_CODEX_APP_SERVER: '', WORKBENCH_CODEX_BIN: binary }
    // Packaged Electron launches skip Playwright's loader, which normally mocks the macOS Keychain.
    const testSwitches = process.platform === 'darwin' ? ['--use-mock-keychain'] : []
    const workExecutable = packagedExecutable('workbench')
    const workArgs = [...(workExecutable ? ['--study'] : ['.']), ...testSwitches, `--user-data-dir=${workProfile}`]
    workbench = await electron.launch({ executablePath: workExecutable, args: workArgs, env })
    const workPage = await workbench.firstWindow()
    await workPage.bringToFront()
    await expect(workPage.getByRole('button', { name: 'My Asana tasks' })).toBeVisible({ timeout: 12_000 })
    const original = await workPage.evaluate(() => window.workbench.overview())
    expect(original.product).toBe('workbench')
    expect(original.workItems).toEqual([workItem, archived])
    expect(original.preferences).toMatchObject({ theme: 'dark', sidebarWidth: 220 })
    expect(original.codex.conversations.map(({ ref }) => ref.id)).toContain(threadId)
    await expect(workPage.getByText('Verify checkout isolation', { exact: true })).toBeVisible()
    const organisation = await workPage.evaluate(() => window.workbench.organisation({ action: 'read' }))
    expect(organisation.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ ...owner, priority: 'high' }),
      expect.objectContaining({ id: archived.id, archive: expect.objectContaining({ title: archived.title }) })
    ]))
    const watched = await workPage.evaluate(() => window.workbench.codexTracking({ action: 'watches' }))
    expect(watched).toMatchObject({ kind: 'watches', value: [{ id: threadId, watchedAt: workItem.updatedAt }] })
    expect(await workPage.evaluate((id) => window.workbench.codexLive({ action: 'worktree-info', id }), threadId))
      .toMatchObject({ status: 'worktree-info', worktree: { cwd: checkout } })
    if (workExecutable) {
      const resources = process.platform === 'win32' ? join(dirname(workExecutable), 'resources')
        : join(dirname(workExecutable), '..', 'Resources')
      const { stdout } = await promisify(execFile)(process.execPath, [join(resources, 'checklist.cjs'), '--db', workDatabase,
        'list', owner.kind, owner.scope, owner.id])
      expect(JSON.parse(stdout).items).toMatchObject([{ text: 'Verify checkout isolation' }])
    }

    const studyExecutable = packagedExecutable('study')
    const studyArgs = [...(studyExecutable ? [] : ['.', '--study']), ...testSwitches, `--user-data-dir=${root}`]
    const studyEnv = {
      ...env, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9', WORKBENCH_CODEX_BIN: '/unused-workbench-binary', STUDY_CODEX_BIN: binary
    }
    study = await electron.launch({ executablePath: studyExecutable, args: studyArgs, env: studyEnv })
    const studyPage = await study.firstWindow()
    await studyPage.bringToFront()
    await expect(studyPage).toHaveTitle('The Study', { timeout: 12_000 })
    await expect(studyPage.getByRole('heading', { name: 'No work items yet' })).toBeVisible()
    await expect(studyPage.getByRole('button', { name: 'My Asana tasks' })).toHaveCount(0)
    const paths = await study.evaluate(({ app }) => [app.getPath('userData'), app.getPath('sessionData')])
    expect(paths).toEqual([studyProfile, studyProfile])
    const isolated = await studyPage.evaluate(async (id) => {
      await window.workbench.savePreferences({ theme: 'light', codexReadLocal: true })
      return {
        snapshot: await window.workbench.overview(),
        asana: await window.workbench.asana({ action: 'connection' }),
        history: await window.workbench.codexHistory(id),
        open: await window.workbench.codexHandoff({ kind: 'existing', id }),
        handoff: await window.workbench.codexTransfer({ action: 'inspect', id }),
        server: await window.workbench.codexServer('status')
      }
    }, threadId)
    expect(isolated.snapshot).toMatchObject({ product: 'study', workItems: [], preferences: { theme: 'light' },
      codex: { conversations: [], capabilities: { openInDesktop: 'unavailable', events: 'unavailable' } } })
    expect(isolated.asana).toMatchObject({ kind: 'connection', value: { canConnect: false, account: null } })
    expect(isolated.history).toBeNull()
    expect(isolated.open).toBe('unavailable')
    expect(isolated.handoff.status).toBe('unavailable')
    expect(isolated.server.state).toBe('stopped')
    await expect(access(join(studyProfile, 'asana.sqlite'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await workPage.evaluate(() => window.workbench.overview())).preferences.theme).toBe('dark')

    const run = promisify(execFile)
    await Promise.all([
      run(workbench.process().spawnfile, workArgs, { env, timeout: 5000 }),
      run(study.process().spawnfile, studyArgs, { env: studyEnv, timeout: 5000 })
    ])
    await expect(workPage).toHaveTitle('Workbench')
    await expect(studyPage).toHaveTitle('The Study')

    if (process.platform !== 'win32') {
      const workServer = await workPage.evaluate(() => window.workbench.codexServer('start'))
      const studyServer = await studyPage.evaluate(() => window.workbench.codexServer('start'))
      expect(workServer).toMatchObject({ state: 'running', account: 'signed-in' })
      expect(studyServer).toMatchObject({ state: 'running', account: 'signed-out' })
      const pid = async (profile: string) => Number(await readFile(join(profile, 'codex', 'fixture-pid'), 'utf8'))
      const workPid = await pid(workProfile)
      const studyPid = await pid(studyProfile)
      expect(studyPid).not.toBe(workPid)
      await workbench.close()
      workbench = undefined
      expect(() => process.kill(studyPid, 0)).not.toThrow()
      await expect.poll(() => studyPage.evaluate(async () => (await window.workbench.codexServer('status')).state)).toBe('running')
    }
  } finally {
    await Promise.all([study?.close(), workbench?.close()])
    await rm(root, { recursive: true, force: true })
  }
})
