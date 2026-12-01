import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { appendFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { openAsanaStore } from '../../src/main/database/asana'
import { openWorkItems } from '../../src/main/database/work-items'
import { createCodexFixture, threadTitle, timestamp } from '../fixtures/codex'
import type { AsanaConnection, AsanaRequest, AsanaTaskDetail } from '../../src/shared/asana'
import { active, finished, currentSection, nextSection, project, statusField, statusStarting, statusNext, user, workspace } from '../fixtures/asana'

test('offers a native Asana connection without a renderer token input', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-asana-settings-'))
  let application: ElectronApplication | undefined
  try {
    application = await electron.launch({ args: ['.', `--user-data-dir=${profile}`] })
    const page = await application.firstWindow()
    await page.getByRole('button', { name: 'My Asana tasks' }).click()
    await expect(page.getByRole('heading', { name: 'My Asana tasks' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Connect with token' })).toBeVisible()
    await expect(page.locator('input[type=password]')).toHaveCount(0)
    expect(await page.evaluate(() => window.workbench.asana({ action: 'connection' }))).toMatchObject({
      kind: 'connection', value: { mode: 'local', account: null, cachedCount: 0 }
    })
    await application.evaluate(({ shell }) => {
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'asanaFixtureUrl', url) }
    })
    await page.getByRole('button', { name: 'Open Asana token settings' }).click()
    await expect.poll(() => application!.evaluate(() => Reflect.get(globalThis, 'asanaFixtureUrl')))
      .toBe('https://app.asana.com/0/my-apps')
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

test('filters cached Asana work and manages a task with simulated provider replies', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-asana-ui-'))
  let application: ElectronApplication | undefined
  try {
    const summary = {
      ref: active, title: 'Validate retrieval windows', project: project.name, status: currentSection.name,
      dueOn: '2026-12-04', completed: false, projectNames: [project.name],
      statusNames: [currentSection.name, 'Delivery phase · Queued'], url: 'https://app.asana.com/0/300/600'
    }
    const child = { ...summary, ref: { scope: active.scope, id: '722' }, title: 'Fixture subtask',
      parent: { ref: active, title: summary.title } }
    const account = { user, workspaces: [workspace], selected: [workspace.gid], lastSync: new Date().toISOString(), syncError: null }
    const store = openAsanaStore(join(profile, 'asana.sqlite'))
    try {
      store.configure(store.get().revision, account)
      store.refresh(store.get().revision, account, [
        summary, child, { ...summary, ref: finished, title: 'Complete baseline', dueOn: null, completed: true }
      ])
    } finally {
      store.close()
    }
    const codexHome = join(profile, 'codex-fixture')
    const { day } = await createCodexFixture(codexHome)
    const secondId = '0196893b-d991-741e-96bf-a95291bb9d69'
    const secondTitle = 'Test checkout retries'
    await writeFile(join(day, 'rollout-2026-12-01T10-00-00-' + secondId + '.jsonl'),
      JSON.stringify({ type: 'session_meta', payload: { id: secondId, cwd: '/fixture/checkout' } }) + '\n')
    await appendFile(join(codexHome, 'session_index.jsonl'),
      JSON.stringify({ id: secondId, thread_name: secondTitle, updated_at: timestamp }) + '\n')
    const workspaceStore = openWorkItems(join(profile, 'workbench.sqlite'))
    workspaceStore.updatePreferences({ codexReadLocal: true })
    workspaceStore.close()
    application = await electron.launch({
      args: ['.', `--user-data-dir=${profile}`], env: { ...process.env, CODEX_HOME: codexHome }
    })
    const page = await application.firstWindow()
    const initial: AsanaTaskDetail = {
      ...summary, description: 'A fixture description.', acceptanceCriteria: 'Verify both paths.', assignee: user, dueAt: null,
      memberships: [{ project, section: currentSection }],
      fields: [{ ...statusField, display: statusStarting.name, values: [statusStarting], editable: true, kind: 'enum' }]
    }
    const connection: AsanaConnection = { account, syncing: false, mode: 'local', cachedCount: 2, canConnect: true }

    await application.evaluate(({ ipcMain, app, shell }, { initial, child, connection, nextSection, statusNext, statusStarting }) => {
      app.getApplicationNameForProtocol = () => 'Synthetic Codex handler'
      shell.openExternal = async (url) => { Reflect.set(globalThis, 'asanaPromptHandoff', url) }
      const comments = [{
        gid: '700', author: 'Fixture reviewer', text: 'Fixture earlier comment.', createdAt: new Date().toISOString()
      }]
      const task = initial
      ipcMain.removeHandler('workbench:asana')
      ipcMain.handle('workbench:asana', (_event, request: AsanaRequest) => {
        switch (request.action) {
          case 'connection': return { kind: 'connection', value: connection }
          case 'task': return { kind: 'task', value: request.ref.id === child.ref.id ?
            { ...task, ...child } : task }
          case 'subtasks': return { kind: 'subtasks', value: request.ref.id === child.ref.id ? [] :
            [{ gid: child.ref.id, name: child.title }] }
          case 'workflow': return { kind: 'workflow', value: {
            project: task.memberships[0].project, sections: [task.memberships[0].section, nextSection],
            fields: [{ gid: task.fields[0].gid, name: task.fields[0].name, kind: 'enum', options: [statusStarting, statusNext] }],
            unavailable: []
          } }
          case 'comments': return { kind: 'comments', value: comments }
          case 'comment':
            comments.push({ gid: '701', author: connection.account!.user.name, text: request.text, createdAt: new Date().toISOString() })
            return { kind: 'done', value: null }
          case 'update':
            if (request.update.kind === 'due') task.dueOn = request.update.value
            if (request.update.kind === 'completed') task.completed = request.update.value
            if (request.update.kind === 'section') {
              task.memberships[0].section = nextSection
              task.status = nextSection.name
            }
            if (request.update.kind === 'field') task.fields[0].values = [statusNext]
            return { kind: 'task', value: task }
          default: return { kind: 'error', value: 'Unexpected fixture command.' }
        }
      })
    }, { initial, child, connection, nextSection, statusNext, statusStarting })
    await page.getByRole('button', { name: 'My Asana tasks' }).click()
    const list = page.getByRole('region', { name: 'Assigned tasks' })
    const detail = page.getByRole('region', { name: 'Asana task details' })

    await expect(list.getByRole('button', { name: /^Validate retrieval windows/ })).toBeVisible()
    await expect(list.getByRole('button', { name: /Complete baseline/ })).toHaveCount(0)
    const branch = list.locator('details').filter({ hasText: '1 subtask' })
    await expect(branch.getByRole('button', { name: 'Fixture subtask' })).toBeVisible()
    await branch.getByText('1 subtask').click()
    await expect(branch.getByRole('button', { name: 'Fixture subtask' })).toBeHidden()
    await branch.getByText('1 subtask').click()
    await list.getByRole('button', { name: /^Validate retrieval windows/ }).click()
    await detail.getByText('Incomplete subtasks').click()
    await detail.getByRole('button', { name: 'Fixture subtask', exact: true }).click()
    await expect(detail.getByRole('heading', { name: 'Fixture subtask' })).toBeVisible()
    await detail.getByRole('button', { name: 'Validate retrieval windows', exact: true }).click()
    await expect(detail.getByRole('heading', { name: 'Validate retrieval windows' })).toBeVisible()
    await list.getByRole('combobox', { name: /Status/ }).selectOption('Delivery phase · Queued')
    await expect(detail.getByRole('heading', { name: 'Validate retrieval windows' })).toBeVisible()
    await expect(detail.getByText('A fixture description.')).toBeVisible()
    await expect(detail.getByText('Verify both paths.')).toBeVisible()

    const prompts = detail.getByRole('region', { name: 'Codex prompts' })
    for (const [name, instruction] of [
      ['Ingest', /propose a checklist of jobs/],
      ['Review', /actionable findings with evidence/],
      ['Deliberate and update', /Draft a concise Asana progress update/]
    ] as const) {
      await prompts.getByRole('button', { name, exact: true }).click()
      const action = page.getByRole('dialog', { name, exact: true })
      const draft = action.getByLabel('Prompt draft')
      await expect(draft).toHaveValue(instruction)
      await expect(draft).toHaveValue(/Validate retrieval windows[\s\S]*fixture description[\s\S]*Verify both paths/)
      await expect(action.getByLabel('Destination').locator('option')).toHaveCount(1)
      await expect(action.getByLabel('Prompt template')).toHaveCount(0)
      if (name === 'Ingest') {
        await action.getByRole('button', { name: 'Open new draft in Codex' }).click()
        await expect(action.getByText('Draft handed to Codex Desktop for your review.')).toBeVisible()
        const url = await application.evaluate(() => Reflect.get(globalThis, 'asanaPromptHandoff'))
        expect(new URL(url).searchParams.get('prompt')).toBe(await draft.inputValue())
      }
      await action.getByRole('button', { name: 'Close' }).click()
    }

    await prompts.getByRole('button', { name: 'Choose a prompt' }).click()
    const picker = page.getByRole('dialog', { name: 'Prepare a Codex prompt' })
    await picker.getByLabel('Prompt template').selectOption({ label: 'Investigate this ticket' })
    const investigation = page.getByRole('dialog', { name: 'Investigate this ticket' })
    await expect(investigation.getByLabel('Prompt draft')).toHaveValue(/^Investigate Validate retrieval windows/)
    await investigation.getByRole('button', { name: 'Close' }).click()

    await detail.getByRole('button', { name: 'Create work item' }).click()
    await expect(detail.getByRole('button', { name: 'Validate retrieval windows', exact: true })).toBeVisible()
    const checklist = detail.getByRole('region', { name: 'Checklist' })
    await checklist.getByLabel('New checklist item').fill('Verify recovery')
    await checklist.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(checklist.getByRole('checkbox', { name: 'Verify recovery' })).toBeVisible()
    await checklist.getByText('Edit with Codex', { exact: true }).click()
    const command = (await checklist.locator('code').textContent())!
    const run = promisify(execFile)
    const read = JSON.parse((await run('sh', ['-c', command])).stdout)
    const jobId = read.items[0].id
    await run('sh', ['-c', command.replace(" 'list' ", " 'set' ") + " '" + jobId + "' done"])
    await expect(checklist.getByRole('checkbox', { name: 'Verify recovery' })).toBeChecked()
    await checklist.getByRole('button', { name: 'Edit Verify recovery' }).click()
    await checklist.getByLabel('Edit checklist item').fill('Verify fixture recovery')
    await checklist.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(checklist.getByRole('checkbox', { name: 'Verify fixture recovery' })).toBeChecked()

    const chats = detail.getByRole('list', { name: 'Linked Codex chats' })
    for (const [title, role] of [[threadTitle, 'implementation'], [secondTitle, 'testing']]) {
      await detail.getByLabel('Codex chat', { exact: true }).selectOption({ label: title })
      await detail.getByLabel('Conversation role').selectOption(role)
      await detail.getByRole('button', { name: 'Link Codex chat' }).click()
      await expect(chats.getByText(title)).toBeVisible()
    }

    await prompts.getByRole('button', { name: 'Review', exact: true }).click()
    const review = page.getByRole('dialog', { name: 'Review', exact: true })
    await expect(review.getByLabel('Destination').locator('option:checked')).toHaveText(secondTitle + ' · testing')
    await review.getByRole('button', { name: 'Close' }).click()

    await detail.getByRole('button', { name: 'Mark complete' }).click()
    await expect(detail.getByRole('button', { name: 'Mark incomplete' })).toBeVisible()
    await detail.getByLabel('Due date').fill('2026-12-10')
    await detail.getByRole('button', { name: 'Save due date' }).click()
    await expect(detail.getByText('Due 2026-12-10', { exact: false })).toBeVisible()
    await detail.getByText('Project workflow', { exact: true }).click()
    await detail.getByRole('combobox', { name: /Delivery phase/ }).selectOption(statusNext.gid)
    await detail.getByRole('button', { name: 'Save Delivery phase' }).click()
    await expect(detail.getByRole('combobox', { name: /Delivery phase/ })).toHaveValue(statusNext.gid)

    await detail.getByText('Comments', { exact: true }).click()
    await expect(detail.getByText('Fixture earlier comment.')).toBeVisible()
    await detail.getByLabel('Add a comment').fill('A new fixture comment.')
    await detail.getByRole('button', { name: 'Post to Asana' }).click()
    await expect(detail.getByText('A new fixture comment.')).toBeVisible()

    await detail.getByLabel('Priority', { exact: true }).selectOption('low')
    await expect(list.getByRole('button', { name: /Low priority/ })).toBeVisible()
    await detail.getByRole('button', { name: 'Validate retrieval windows', exact: true }).click()
    const work = page.getByRole('complementary', { name: 'Work item details' })
    await expect(work.getByText('View Asana task')).toBeVisible()
    await expect(work.getByRole('checkbox', { name: 'Verify fixture recovery' })).toBeChecked()
    await expect(work.getByText(secondTitle)).toBeVisible()
    await work.getByRole('button', { name: 'Review', exact: true }).click()
    await expect(review.getByLabel('Prompt draft')).toHaveValue(/Asana task[\s\S]*Validate retrieval windows[\s\S]*Verify both paths/)
    await expect(review.getByLabel('Destination').locator('option:checked')).toHaveText(secondTitle + ' · testing')
    await review.getByRole('button', { name: 'Close' }).click()
    await expect(work.getByLabel('Priority', { exact: true })).toHaveValue('low')
    await work.getByLabel('Priority', { exact: true }).selectOption('high')
    await expect(page.getByRole('region', { name: 'Work item list' }).getByRole('button', { name: /High priority/ })).toBeVisible()

    await work.getByRole('button', { name: 'View Asana task' }).click()
    await expect(detail.getByLabel('Priority', { exact: true })).toHaveValue('high')
    await expect(list.getByRole('button', { name: /High priority/ })).toBeVisible()
    await detail.getByRole('button', { name: 'Archive in Workbench' }).click()
    await expect(list.getByRole('button', { name: /^Validate retrieval windows/ })).toHaveCount(0)
    expect((await page.evaluate(() => window.workbench.overview())).asana.tasks).toContainEqual(summary)
    await page.getByRole('navigation').getByRole('button', { name: /^Archive/ }).click()
    await page.getByRole('button', { name: 'Restore Validate retrieval windows' }).click()
    await page.getByRole('navigation').getByRole('button', { name: 'My Asana tasks' }).click()
    await expect(list.getByRole('button', { name: /^Validate retrieval windows/ })).toBeVisible()

    await list.getByText('Open task or subtask by ID').click()
    await list.getByLabel('Asana task ID').fill('722')
    await list.getByRole('button', { name: 'Open task', exact: true }).click()
    await expect(detail.getByRole('heading', { name: 'Fixture subtask' })).toBeVisible()
    await expect(detail.getByRole('checkbox', { name: 'Verify fixture recovery' })).toHaveCount(0)
  } finally {
    await application?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
