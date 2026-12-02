import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { openWorkItems } from '../../src/main/database/work-items'
import { demoWorkItems } from '../../src/main/integrations/demo'
import type { CodexLiveAction } from '../../src/shared/codex-live'
import { threadId } from '../fixtures/codex'

async function newProject(page: Page, name: string, description: string) {
  await page.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click()
  await page.getByRole('button', { name: 'New project', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'New project' })
  await editor.getByLabel('Name').fill(name)
  await editor.getByLabel('Description').fill(description)
  await editor.getByLabel('Tags').fill('reference, local')
  await editor.getByRole('button', { name: 'Save project' }).click()
  await expect(page.getByRole('tab', { name, selected: true })).toBeVisible()
  return page.getByRole('article', { name: 'Project details' })
}

test('keeps a creative project, checklist, notes and attachment copies in the Study profile', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'study-projects-'))
  const pattern = join(root, 'Scarf pattern.txt')
  let app: ElectronApplication | undefined
  const launch = () => electron.launch({ args: ['.', '--study', '--use-mock-keychain', '--user-data-dir=' + root] })
  try {
    await writeFile(pattern, 'Fixture pattern')
    app = await launch()
    const page = await app.firstWindow()
    const project = await newProject(page, 'Winter scarf', 'A place for patterns and materials.')
    await expect(project.getByText('A place for patterns and materials.')).toBeVisible()
    await expect(project.getByRole('region', { name: 'Work items', exact: true })).toHaveCount(0)
    await project.getByRole('button', { name: 'Pin project' }).click()
    await expect(page.getByRole('region', { name: 'Pinned projects' }).getByRole('button', { name: /Winter scarf/ })).toBeVisible()

    await project.getByRole('button', { name: 'New note' }).click()
    const note = page.getByRole('dialog', { name: 'New note' })
    await note.getByLabel('Title').fill('Yarn choices')
    await note.getByLabel('Text').fill('Use the leftover wool.')
    await note.getByRole('button', { name: 'Save entry' }).click()
    await project.getByText('Yarn choices', { exact: true }).click()
    await expect(project.getByText('Use the leftover wool.')).toBeVisible()
    await project.getByLabel('New checklist item').fill('Check the gauge')
    await project.getByRole('region', { name: 'Checklist', exact: true }).getByRole('button', { name: 'Add', exact: true }).click()
    const gauge = project.getByRole('checkbox', { name: 'Check the gauge' })
    await gauge.click()
    await expect(gauge).toBeChecked()
    const projectListReply = await page.evaluate(() => window.workbench.projects({ action: 'list' }))
    if (projectListReply.status !== 'list') throw new Error('Could not load fixture project')
    const { stdout } = await promisify(execFile)(process.execPath, ['tools/checklist.ts', '--db', join(root, 'The Study', 'workbench.sqlite'),
      'list', 'project', 'local', projectListReply.projects[0].id])
    expect(JSON.parse(stdout).items).toMatchObject([{ text: 'Check the gauge', done: true }])

    await app.evaluate(({ dialog, shell }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      shell.showItemInFolder = (selected) => { Reflect.set(globalThis, 'revealedProjectFile', selected) }
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'openedProjectLink', url) }
    }, pattern)
    const files = project.getByRole('region', { name: 'Files and attachments' })
    await files.getByRole('button', { name: 'Copy attachment' }).click()
    await expect(files.getByText('Scarf pattern.txt', { exact: false })).toBeVisible()
    await files.getByRole('button', { name: 'Reveal' }).click()
    await expect.poll(() => app!.evaluate(() => Reflect.get(globalThis, 'revealedProjectFile'))).toContain('project-files')
    const copy = await app.evaluate(() => Reflect.get(globalThis, 'revealedProjectFile')) as string
    expect(copy).toContain(join(root, 'The Study', 'project-files'))
    expect(await readFile(copy, 'utf8')).toBe('Fixture pattern')
    await files.getByRole('button', { name: 'Link file', exact: true }).click()
    await expect(files.getByRole('button', { name: 'Reveal' })).toHaveCount(2)

    await project.getByRole('button', { name: 'Add link' }).click()
    const link = page.getByRole('dialog', { name: 'Add project link' })
    await link.getByLabel('Label').fill('Pattern reference')
    await link.getByLabel('URL').fill('https://example.invalid/pattern')
    await link.getByRole('button', { name: 'Save link' }).click()
    await project.getByRole('button', { name: 'Open link' }).click()
    await expect.poll(() => app!.evaluate(() => Reflect.get(globalThis, 'openedProjectLink'))).toBe('https://example.invalid/pattern')

    await project.getByRole('button', { name: 'Modules' }).click()
    const modules = page.getByRole('dialog', { name: 'Project modules' })
    await modules.getByRole('checkbox', { name: 'Journal', exact: true }).check()
    await modules.getByRole('button', { name: 'Move Journal up' }).click()
    await modules.getByRole('button', { name: 'Move Journal up' }).click()
    await modules.getByRole('button', { name: 'Save modules' }).click()
    await expect(project.getByRole('region', { name: 'Journal' })).toBeVisible()

    await project.getByRole('button', { name: 'Archive project' }).click()
    await expect(project.getByRole('button', { name: 'Restore project' })).toBeVisible()
    await expect(project.getByLabel('New checklist item')).toHaveCount(0)
    await app.close()
    app = await launch()
    const reopened = await app.firstWindow()
    await reopened.getByRole('navigation').getByRole('button', { name: 'Projects', exact: true }).click()
    const projectList = reopened.getByRole('region', { name: 'Project list' })
    await projectList.getByText('Archived (1)').click()
    await projectList.getByRole('button', { name: /Winter scarf/ }).click()
    const restored = reopened.getByRole('article', { name: 'Project details' })
    await expect(restored.getByRole('checkbox', { name: 'Check the gauge' })).toBeChecked()
    await expect(restored.getByRole('region', { name: 'Journal' })).toBeVisible()
    const moduleOrder = await restored.locator('.project-module').evaluateAll((modules) => modules.map((entry) => entry.getAttribute('aria-label')))
    expect(moduleOrder.indexOf('Journal')).toBeLessThan(moduleOrder.indexOf('Links'))
    await restored.getByRole('button', { name: 'Restore project' }).click()
    await expect(restored.getByRole('button', { name: 'Archive project' })).toBeVisible()
    await restored.getByRole('button', { name: 'Archive project' }).click()
    await restored.getByRole('button', { name: 'Delete project' }).click()
    await reopened.getByRole('dialog', { name: 'Delete project' }).getByRole('button', { name: 'Permanently delete project' }).click()
    await expect(reopened.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
    await expect(access(copy)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(pattern, 'utf8')).toBe('Fixture pattern')
  } finally {
    await app?.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('links a Work Item and a Codex chat to a project and reuses their existing destinations', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'workbench-project-links-'))
  let app: ElectronApplication | undefined
  const item = { ...demoWorkItems[1], conversations: [{ scope: 'local', id: threadId }] }
  const newChat = '0196893b-d991-741e-96bf-a95291bb9d82'
  try {
    const db = openWorkItems(join(root, 'workbench.sqlite'))
    try { db.save(item) } finally { db.close() }
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + root],
      env: { ...process.env, CODEX_HOME: root, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await app.evaluate(({ ipcMain }, created) => {
      ipcMain.removeHandler('workbench:codex-live')
      ipcMain.handle('workbench:codex-live', (_event, request: CodexLiveAction) => {
        if (request.action === 'statuses') return { status: 'statuses', chats: [] }
        if (request.action === 'create') return { status: 'created', id: created }
        if (request.action === 'open' || request.action === 'read') return { status: 'chat', chat: {
          id: request.id, revision: 1, connected: true, ready: true, name: null, cwd: null, running: false,
          activeTurnId: null, attention: false, items: [], approvals: [], hasOlder: false, historyUnavailable: false, notice: null
        } }
        return { status: 'unavailable' }
      })
    }, newChat)
    const project = await newProject(page, 'Developer setup', 'Improve onboarding.')
    await project.getByLabel('Work item to link').selectOption(item.id)
    await project.getByRole('button', { name: 'Link work item', exact: true }).click()
    await project.getByRole('button', { name: item.title, exact: true }).click()
    const workItem = page.getByRole('complementary', { name: 'Work item details' })
    await expect(workItem.getByRole('heading', { name: item.title })).toBeVisible()
    await workItem.getByRole('button', { name: 'Developer setup', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Developer setup', exact: true })).toHaveCount(1)
    await project.getByLabel('Codex chat link or ID').fill('codex://threads/' + threadId)
    await project.getByRole('button', { name: 'Link chat', exact: true }).click()
    await project.getByRole('region', { name: 'Chats', exact: true }).getByRole('button', { name: 'Open live chat' }).click()
    await expect(page.getByRole('region', { name: 'Live Codex chat' })).toBeVisible()
    await page.getByRole('region', { name: 'Related projects' }).getByRole('button', { name: 'Developer setup' }).click()
    await expect(project).toBeVisible()
    await project.getByRole('region', { name: 'Chats', exact: true }).getByRole('button', { name: 'New Codex chat', exact: true }).click()
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('id', 'tab-codex:' + newChat)
    const snapshots = await page.evaluate(() => window.workbench.projects({ action: 'list' }))
    expect(snapshots).toMatchObject({ status: 'list', projects: [{ chatIds: [threadId, newChat] }] })
    await page.getByRole('region', { name: 'Related projects' }).getByRole('button', { name: 'Developer setup' }).click()
    await project.getByRole('button', { name: item.title, exact: true }).click()
    await workItem.getByRole('button', { name: 'Open live chat' }).click()
    await expect(page.locator(`[id="tab-codex:${threadId}"]`)).toHaveCount(1)
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('id', 'tab-codex:' + threadId)
  } finally {
    await app?.close()
    await rm(root, { recursive: true, force: true })
  }
})
